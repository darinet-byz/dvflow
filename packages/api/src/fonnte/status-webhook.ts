import { ApiFailure } from '../http/errors'
import { ok } from '../http/response'
import { decrypt, hash } from '../integrations/crypto'
import type { RouteContext } from '../router'
import { sendWhatsAppMessage } from '../wa-bot/fonnte'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type FonnteDeviceAuthRow = {
  id: string
  name: string
  purpose: 'admin_bot' | 'cs'
  phone_number: string | null
  webhook_secret_hash: string | null
  last_status: string
}

type JobStatusRow = {
  id: string
  status: string
  fonnte_device_id: string | null
  sent_at: string | null
  delivered_at: string | null
  read_at: string | null
}

const DELIVERY_RANK: Record<string, number> = {
  queued: 0,
  sending: 1,
  sent: 2,
  delivered: 3,
  read: 4,
}

/**
 * Webhook status pesan Fonnte (`webhookstatus`):
 * `POST /api/webhooks/fonnte/status/:deviceId/:secret`
 *
 * Mengupdate status `sent` -> `delivered` -> `read` secara monotonik
 * berdasarkan `fonnte_message_id` lalu segera membalas `200 OK` (<500ms).
 */
export async function fonnteStatusWebhook(context: RouteContext): Promise<Response> {
  const device = await authenticateDeviceWebhook(context)
  const payload = await readWebhookBody(context.request)

  const messageId = readText(payload, ['id', 'message_id', 'stateid'])
  const rawStatus = (readText(payload, ['status', 'state']) ?? '').toLowerCase()
  const mappedStatus = mapDeliveryStatus(rawStatus)

  if (!messageId || !mappedStatus) {
    return ok({ acknowledged: true, updated: 0 })
  }

  const jobs = await context.db.selectRows<JobStatusRow>(
    'customer_wa_jobs',
    { fonnte_message_id: `eq.${messageId}`, limit: '5' },
    'id,status,fonnte_device_id,sent_at,delivered_at,read_at',
  )

  const nowIso = context.now.toISOString()
  let updated = 0

  for (const job of jobs) {
    if (job.fonnte_device_id && job.fonnte_device_id !== device.id) continue
    const currentRank = DELIVERY_RANK[job.status] ?? -1
    const nextRank = DELIVERY_RANK[mappedStatus] ?? -1
    if (currentRank < 0 || nextRank <= currentRank) continue

    const patch: Record<string, unknown> = { status: mappedStatus }
    if (mappedStatus === 'sent' && !job.sent_at) patch['sent_at'] = nowIso
    if (mappedStatus === 'delivered') {
      if (!job.sent_at) patch['sent_at'] = nowIso
      if (!job.delivered_at) patch['delivered_at'] = nowIso
    }
    if (mappedStatus === 'read') {
      if (!job.sent_at) patch['sent_at'] = nowIso
      if (!job.delivered_at) patch['delivered_at'] = nowIso
      if (!job.read_at) patch['read_at'] = nowIso
    }

    await context.db.updateRows('customer_wa_jobs', { id: `eq.${job.id}` }, patch)
    updated += 1
  }

  return ok({ acknowledged: true, updated, status: mappedStatus })
}

/**
 * Webhook status koneksi perangkat Fonnte (`webhookconnect`):
 * `POST /api/webhooks/fonnte/connect/:deviceId/:secret`
 *
 * Memperbarui `fonnte_devices.last_status` (`connect`/`disconnect`).
 * Bila nomor terputus (`disconnect`), mengirim notifikasi peringatan ke grup
 * admin WA agar admin melakukan scan QR ulang langsung di dashboard Fonnte.
 */
export async function fonnteConnectWebhook(context: RouteContext): Promise<Response> {
  const device = await authenticateDeviceWebhook(context)
  const payload = await readWebhookBody(context.request)

  const rawStatus = (readText(payload, ['status', 'device_status']) ?? '').toLowerCase()
  const reason = readText(payload, ['reason', 'detail'])
  const nextStatus = rawStatus === 'connect' || rawStatus === 'connected'
    ? 'connect'
    : rawStatus === 'disconnect' || rawStatus === 'disconnected'
      ? 'disconnect'
      : null

  if (!nextStatus) {
    return ok({ acknowledged: true, status: device.last_status })
  }

  const previousStatus = device.last_status
  const nowIso = context.now.toISOString()
  await context.db.updateRows(
    'fonnte_devices',
    { id: `eq.${device.id}` },
    { last_status: nextStatus, last_checked_at: nowIso },
  )

  let alertedGroups = 0
  if (nextStatus === 'disconnect' && previousStatus !== 'disconnect') {
    alertedGroups = await notifyAdminDisconnectBestEffort(context, device, reason)
  }

  return ok({ acknowledged: true, status: nextStatus, alerted_groups: alertedGroups })
}

async function notifyAdminDisconnectBestEffort(
  context: RouteContext,
  device: FonnteDeviceAuthRow,
  reason: string | null,
): Promise<number> {
  try {
    const [settings] = await context.db.selectRows<{ fonnte_token_encrypted: string | null }>(
      'wa_bot_settings',
      { id: 'eq.1' },
      'id,fonnte_token_encrypted',
    )
    if (!settings?.fonnte_token_encrypted) return 0

    const token = await decrypt(settings.fonnte_token_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY)
    const groups = await context.db.selectRows<{ fonnte_group_id: string }>(
      'wa_product_groups',
      { is_active: 'is.true', limit: '50' },
      'fonnte_group_id',
    )
    const uniqueGroupIds = [...new Set(groups.map((g) => g.fonnte_group_id).filter(Boolean))]
    if (uniqueGroupIds.length === 0) return 0

    const roleLabel = device.purpose === 'admin_bot' ? 'Bot Internal' : 'CS Customer'
    const phonePart = device.phone_number ? ` (${device.phone_number})` : ''
    const reasonPart = reason ? `\nAlasan: ${reason}` : ''
    const message = [
      `⚠️ *Peringatan Koneksi WhatsApp Fonnte Terputus*`,
      `Device: *${device.name}*${phonePart} [${roleLabel}]${reasonPart}`,
      `Silakan login ke *Dashboard Fonnte* dan lakukan *Scan QR ulang* agar pengiriman pesan berjalan kembali.`,
    ].join('\n')

    let sentCount = 0
    for (const groupId of uniqueGroupIds.slice(0, 5)) {
      const res = await sendWhatsAppMessage(context.env, token, groupId, message, { connectOnly: true })
      if (res.sent) sentCount += 1
    }
    return sentCount
  } catch {
    return 0
  }
}

async function authenticateDeviceWebhook(context: RouteContext): Promise<FonnteDeviceAuthRow> {
  const deviceId = (context.params['deviceId'] ?? '').trim()
  const secret = (context.params['secret'] ?? '').trim()
  if (!UUID_PATTERN.test(deviceId) || secret === '') {
    throw new ApiFailure('NOT_FOUND')
  }

  const [device] = await context.db.selectRows<FonnteDeviceAuthRow>(
    'fonnte_devices',
    { id: `eq.${deviceId}` },
    'id,name,purpose,phone_number,webhook_secret_hash,last_status',
  )
  if (!device || !device.webhook_secret_hash) {
    throw new ApiFailure('NOT_FOUND')
  }

  const providedHash = await hash(secret)
  if (!constantTimeEqual(providedHash, device.webhook_secret_hash)) {
    throw new ApiFailure('NOT_FOUND')
  }
  return device
}

async function readWebhookBody(request: Request): Promise<Record<string, unknown>> {
  const contentType = (request.headers.get('content-type') ?? '').toLowerCase()
  try {
    if (contentType.includes('application/x-www-form-urlencoded')) {
      const params = new URLSearchParams(await request.text())
      const out: Record<string, unknown> = {}
      params.forEach((v, k) => {
        out[k] = v
      })
      return out
    }
    const text = await request.text()
    if (text.trim() === '') return {}
    const parsed = JSON.parse(text) as unknown
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return {}
  } catch {
    return {}
  }
}

function readText(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim() !== '') return val.trim()
    if (typeof val === 'number' && Number.isFinite(val)) return String(val)
  }
  return null
}

function mapDeliveryStatus(raw: string): 'sent' | 'delivered' | 'read' | null {
  if (raw === 'sent' || raw === 'terkirim') return 'sent'
  if (raw === 'delivered' || raw === 'diterima') return 'delivered'
  if (raw === 'read' || raw === 'played' || raw === 'dibaca') return 'read'
  return null
}

function constantTimeEqual(left: string, right: string): boolean {
  const length = Math.max(left.length, right.length)
  let diff = left.length ^ right.length
  for (let index = 0; index < length; index += 1) {
    diff |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0)
  }
  return diff === 0
}
