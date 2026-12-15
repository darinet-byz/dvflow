import type { Db } from '../db/types'
import { ApiFailure } from '../http/errors'
import { ok, readJsonObject, readString } from '../http/response'
import { decrypt, encrypt, hash } from '../integrations/crypto'
import { requireAnyPermission, requirePermission } from '../permissions'
import type { RouteContext } from '../router'
import { checkFonnteDevice } from '../wa-bot/fonnte'

export type FonnteDevicePurpose = 'admin_bot' | 'cs'
export type FonnteDeviceStatus = 'connect' | 'disconnect' | 'unknown'

type FonnteDeviceRow = {
  id: string
  name: string
  purpose: FonnteDevicePurpose
  phone_number: string | null
  token_encrypted: string | null
  webhook_secret_encrypted: string | null
  webhook_secret_hash: string | null
  is_active: boolean
  last_status: FonnteDeviceStatus
  last_device_name: string | null
  last_checked_at: string | null
  created_at: string
}

type ProductAssignmentRow = {
  product_id: string
  fonnte_device_id: string
}

type ProductRow = {
  id: string
  code: string
  name: string
  active: boolean
}

const DEVICE_FIELDS =
  'id,name,purpose,phone_number,token_encrypted,webhook_secret_encrypted,webhook_secret_hash,is_active,last_status,last_device_name,last_checked_at,created_at'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function requireFonnteAccess(context: RouteContext) {
  return requireAnyPermission(context, ['config.integrasi', 'config.wa_bot'])
}

async function getDevice(context: RouteContext): Promise<FonnteDeviceRow> {
  const id = context.params['id'] ?? ''
  if (!UUID_PATTERN.test(id)) throw new ApiFailure('NOT_FOUND')
  const [row] = await context.db.selectRows<FonnteDeviceRow>('fonnte_devices', { id: `eq.${id}` }, DEVICE_FIELDS)
  if (!row) throw new ApiFailure('NOT_FOUND')
  return row
}

function normalizePhone(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new ApiFailure('INVALID_ARGUMENT')
  const digits = raw.replace(/\D/g, '')
  if (digits === '') return null
  const normalized = digits.startsWith('0') ? `62${digits.slice(1)}` : digits
  if (!/^62[0-9]{7,15}$/.test(normalized)) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Format nomor WhatsApp tidak valid. Gunakan awalan 62 atau 08 (9-17 digit).')
  }
  return normalized
}

function generateSecretHex(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function listFonnteDevices(context: RouteContext): Promise<Response> {
  await requireFonnteAccess(context)
  const [devices, assignments, products] = await Promise.all([
    context.db.selectRows<FonnteDeviceRow>('fonnte_devices', { order: 'purpose.asc,created_at.asc,id.asc', limit: '500' }, DEVICE_FIELDS),
    context.db.selectRows<ProductAssignmentRow>('product_fonnte_devices', { limit: '500' }, 'product_id,fonnte_device_id'),
    context.db.selectRows<ProductRow>('products', { order: 'code.asc', limit: '500' }, 'id,code,name,active'),
  ])

  const productsByDevice = new Map<string, string[]>()
  for (const row of assignments) {
    const list = productsByDevice.get(row.fonnte_device_id) ?? []
    list.push(row.product_id)
    productsByDevice.set(row.fonnte_device_id, list)
  }

  return ok({
    devices: devices.map((d) => ({
      id: d.id,
      name: d.name,
      purpose: d.purpose,
      phone_number: d.phone_number,
      has_token: !!d.token_encrypted,
      is_active: d.is_active,
      last_status: d.last_status,
      last_device_name: d.last_device_name,
      last_checked_at: d.last_checked_at,
      assigned_product_ids: productsByDevice.get(d.id) ?? [],
    })),
    product_assignments: assignments,
    products,
  })
}

export async function saveFonnteDevice(context: RouteContext): Promise<Response> {
  const actor = await requireFonnteAccess(context)
  const body = await readJsonObject(context.request)
  const name = readString(body, 'name')?.trim() ?? ''
  const purpose = readString(body, 'purpose')?.trim() as FonnteDevicePurpose | undefined
  const isActive = body['is_active']
  const token = readString(body, 'token')?.trim() ?? ''
  const isEditing = !!context.params['id']

  if (!name || name.length > 100 || (purpose !== 'admin_bot' && purpose !== 'cs') || typeof isActive !== 'boolean') {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Nama label, peran device (Bot Internal / CS Customer), dan status aktif wajib diisi.')
  }
  if (token.length > 2048) throw new ApiFailure('INVALID_ARGUMENT')
  const phoneNumber = normalizePhone(body['phone_number'])

  const existing = isEditing ? await getDevice(context) : null

  if (existing && existing.purpose === 'cs' && purpose === 'admin_bot') {
    const assigned = await context.db.selectRows<ProductAssignmentRow>(
      'product_fonnte_devices',
      { fonnte_device_id: `eq.${existing.id}` },
      'product_id,fonnte_device_id',
    )
    if (assigned.length > 0) {
      throw new ApiFailure(
        'MASTER_IN_USE',
        undefined,
        'Lepaskan penugasan produk terlebih dahulu sebelum mengubah peran device menjadi Bot Internal.',
      )
    }
  }

  // Maksimal 1 device `admin_bot` aktif agar Citta AI & WA Admin Bot tidak ambigu.
  if (purpose === 'admin_bot' && isActive) {
    const activeBots = await context.db.selectRows<{ id: string }>(
      'fonnte_devices',
      { purpose: 'eq.admin_bot', is_active: 'is.true' },
      'id',
    )
    const conflict = activeBots.find((b) => b.id !== context.params['id'])
    if (conflict) {
      throw new ApiFailure(
        'CODE_TAKEN',
        undefined,
        'Sudah ada device Bot Internal (Citta & Reminder) yang aktif. Edit device tersebut atau nonaktifkan terlebih dahulu.',
      )
    }
  }

  const encryptedToken = token !== '' ? await encrypt(token, context.env.INTEGRATION_ENCRYPTION_KEY) : undefined

  if (existing) {
    const patch: Record<string, unknown> = {
      name,
      purpose,
      phone_number: phoneNumber,
      is_active: isActive,
      updated_by: actor.id,
    }
    if (encryptedToken !== undefined) {
      patch['token_encrypted'] = encryptedToken
      patch['last_status'] = 'unknown'
    }

    await context.db.updateRows('fonnte_devices', { id: `eq.${existing.id}` }, patch)

    // Sinkronisasi zero-downtime dengan `wa_bot_settings` untuk WA Admin Bot & Citta AI eksisting.
    if (purpose === 'admin_bot' && isActive && encryptedToken !== undefined) {
      await context.db.updateRows('wa_bot_settings', { id: 'eq.1' }, {
        fonnte_token_encrypted: encryptedToken,
        updated_by: actor.id,
      })
    }

    return ok({ id: existing.id })
  }

  const secret = generateSecretHex()
  const inserted = await context.db.insertRow<{ id: string }>(
    'fonnte_devices',
    {
      name,
      purpose,
      phone_number: phoneNumber,
      token_encrypted: encryptedToken ?? null,
      webhook_secret_encrypted: await encrypt(secret, context.env.INTEGRATION_ENCRYPTION_KEY),
      webhook_secret_hash: await hash(secret),
      is_active: isActive,
      updated_by: actor.id,
    },
    'id',
  )

  if (purpose === 'admin_bot' && isActive && encryptedToken !== undefined) {
    await context.db.updateRows('wa_bot_settings', { id: 'eq.1' }, {
      fonnte_token_encrypted: encryptedToken,
      updated_by: actor.id,
    })
  }

  return ok({ id: inserted.id }, { status: 201 })
}

export async function deleteFonnteDevice(context: RouteContext): Promise<Response> {
  await requireFonnteAccess(context)
  await requirePermission(context, 'action.delete_master')
  const row = await getDevice(context)
  await context.db.deleteRows('fonnte_devices', { id: `eq.${row.id}` })
  return ok({ deleted: row.id })
}

/**
 * Cek status koneksi nomor WA di Fonnte secara read-only (`POST /device`).
 * Scan QR tetap dilakukan langsung di dashboard Fonnte.
 */
export async function checkFonnteDeviceStatus(context: RouteContext): Promise<Response> {
  await requireFonnteAccess(context)
  const row = await getDevice(context)
  if (!row.token_encrypted) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Simpan Device Token dari dashboard Fonnte terlebih dahulu.')
  }
  const token = await decrypt(row.token_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY)
  const check = await checkFonnteDevice(context.env, token)

  const nowIso = context.now.toISOString()
  let nextStatus: FonnteDeviceStatus = 'unknown'
  const patch: Record<string, unknown> = { last_checked_at: nowIso }

  if (check.reachable && check.device) {
    const raw = (check.device.status ?? '').toLowerCase()
    nextStatus = raw === 'connect' ? 'connect' : raw === 'disconnect' ? 'disconnect' : 'unknown'
    patch['last_status'] = nextStatus
    if (check.device.name) patch['last_device_name'] = check.device.name
    if (!row.phone_number && check.device.number) {
      const digits = check.device.number.replace(/\D/g, '')
      const normalized = digits.startsWith('0') ? `62${digits.slice(1)}` : digits
      if (/^62[0-9]{7,15}$/.test(normalized)) patch['phone_number'] = normalized
    }
    await context.db.updateRows('fonnte_devices', { id: `eq.${row.id}` }, patch)
  } else if (check.reachable && check.error) {
    patch['last_status'] = 'disconnect'
    await context.db.updateRows('fonnte_devices', { id: `eq.${row.id}` }, patch)
  }

  return ok({
    reachable: check.reachable,
    status: nextStatus,
    error: check.error,
    detail: check.detail,
    device: check.device,
    checked_at: nowIso,
  })
}

export async function fonnteDeviceWebhook(context: RouteContext): Promise<Response> {
  await requireFonnteAccess(context)
  const row = await getDevice(context)
  let secret: string
  if (row.webhook_secret_encrypted) {
    secret = await decrypt(row.webhook_secret_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY)
  } else {
    secret = generateSecretHex()
    await context.db.updateRows('fonnte_devices', { id: `eq.${row.id}` }, {
      webhook_secret_encrypted: await encrypt(secret, context.env.INTEGRATION_ENCRYPTION_KEY),
      webhook_secret_hash: await hash(secret),
    })
  }

  return ok(
    {
      statusUrl: `${context.url.origin}/api/webhooks/fonnte/status/${row.id}/${secret}`,
      connectUrl: `${context.url.origin}/api/webhooks/fonnte/connect/${row.id}/${secret}`,
      purpose: row.purpose,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

/**
 * Pemetaan 1 Produk = 1 Device CS (tanpa rotator, fail-closed lintas produk).
 * Mengirim `{ fonnte_device_id: null }` melepaskan penugasan produk tersebut.
 */
export async function saveProductFonnteDevice(context: RouteContext): Promise<Response> {
  const actor = await requireFonnteAccess(context)
  const productId = context.params['productId'] ?? ''
  if (!UUID_PATTERN.test(productId)) throw new ApiFailure('NOT_FOUND')

  const body = await readJsonObject(context.request)
  const rawDeviceId = body['fonnte_device_id']

  if (rawDeviceId === null || rawDeviceId === '') {
    await context.db.deleteRows('product_fonnte_devices', { product_id: `eq.${productId}` })
    return ok({ product_id: productId, fonnte_device_id: null })
  }

  if (typeof rawDeviceId !== 'string' || !UUID_PATTERN.test(rawDeviceId)) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Device WhatsApp CS tidak valid.')
  }

  const [device] = await context.db.selectRows<Pick<FonnteDeviceRow, 'id' | 'purpose' | 'is_active'>>(
    'fonnte_devices',
    { id: `eq.${rawDeviceId}` },
    'id,purpose,is_active',
  )
  if (!device) throw new ApiFailure('RESOURCE_NOT_FOUND')
  if (device.purpose !== 'cs') {
    throw new ApiFailure(
      'INVALID_ARGUMENT',
      undefined,
      'Nomor Bot Internal (Citta/Reminder) tidak boleh dipakai untuk Follow Up Customer. Pilih nomor dengan peran CS Customer.',
    )
  }

  const existing = await context.db.selectRows<ProductAssignmentRow>(
    'product_fonnte_devices',
    { product_id: `eq.${productId}` },
    'product_id,fonnte_device_id',
  )

  if (existing.length > 0) {
    await context.db.updateRows(
      'product_fonnte_devices',
      { product_id: `eq.${productId}` },
      { fonnte_device_id: rawDeviceId, updated_by: actor.id },
    )
  } else {
    await context.db.insertRow(
      'product_fonnte_devices',
      { product_id: productId, fonnte_device_id: rawDeviceId, updated_by: actor.id },
      'product_id',
    )
  }

  return ok({ product_id: productId, fonnte_device_id: rawDeviceId })
}

/**
 * Resolver fail-closed untuk pengiriman WA Customer per produk (dipakai Fase 4).
 *
 * Aturan keras:
 *   - 1 Produk = 1 nomor `cs` yang ditugaskan eksplisit;
 *   - Nol fallback ke nomor produk lain maupun nomor `admin_bot`;
 *   - Bila produk belum memiliki nomor `cs` aktif ber-token -> `WA_DEVICE_NOT_CONFIGURED_FOR_PRODUCT`;
 *   - Bila `requestedDeviceId` tidak cocok dengan mapping produk -> `WA_DEVICE_PRODUCT_MISMATCH`.
 */
export async function resolveCsWaDeviceForProduct(
  db: Db,
  encryptionKey: string | undefined,
  productId: string,
  requestedDeviceId?: string,
): Promise<{ deviceId: string; name: string; phoneNumber: string | null; token: string }> {
  const [assignment] = await db.selectRows<ProductAssignmentRow>(
    'product_fonnte_devices',
    { product_id: `eq.${productId}` },
    'product_id,fonnte_device_id',
  )
  if (!assignment) {
    throw new ApiFailure('WA_DEVICE_NOT_CONFIGURED_FOR_PRODUCT')
  }
  if (requestedDeviceId !== undefined && requestedDeviceId !== assignment.fonnte_device_id) {
    throw new ApiFailure('WA_DEVICE_PRODUCT_MISMATCH')
  }

  const [device] = await db.selectRows<FonnteDeviceRow>(
    'fonnte_devices',
    { id: `eq.${assignment.fonnte_device_id}` },
    DEVICE_FIELDS,
  )
  if (!device || device.purpose !== 'cs' || !device.is_active || !device.token_encrypted) {
    throw new ApiFailure('WA_DEVICE_NOT_CONFIGURED_FOR_PRODUCT')
  }

  const token = await decrypt(device.token_encrypted, encryptionKey)
  return {
    deviceId: device.id,
    name: device.name,
    phoneNumber: device.phone_number,
    token,
  }
}
