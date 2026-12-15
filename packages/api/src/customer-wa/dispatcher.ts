import {
  buildParticipantTicketUrl,
  formatEventDateId,
  formatEventTimeWib,
  normalizeCustomerWaPhone,
  renderCustomerWaTemplate,
} from '@dvflow/shared'
import type { Db } from '../db/types'
import { resolveCsWaDeviceForProduct } from '../fonnte/devices'
import { ApiFailure } from '../http/errors'
import { ok } from '../http/response'
import type { RouteContext } from '../router'
import { sendWhatsAppMessage } from '../wa-bot/fonnte'

export type CustomerWaOrderEvent =
  | 'order_created'
  | 'payment_confirmed'
  | 'order_rescheduled'
  | 'order_cancelled'
  | 'order_refunded'

type PlanResult = { planned?: number }

type ClaimedJob = {
  job_id: string
  order_id: string
  rule_id: string | null
  rule_name: string | null
  product_id: string
  product_code: string | null
  product_name: string | null
  trigger_type: string
  target_phone: string
  attempts: number
  max_attempts: number
  message_template: string | null
  preset_message: string | null
  media_url: string | null
  customer_name: string | null
  event_type: string | null
  effective_batch: string | null
  effective_session: string | null
  effective_city: string | null
  payment_link_url: string | null
  order_source: string | null
  event_date: string | null
  start_time: string | null
  event_location: string | null
}

type ClaimResult = {
  jobs?: ClaimedJob[]
  auto_cancelled?: number
  in_quiet_hours?: boolean
}

const DEFAULT_BATCH_LIMIT = 12

/**
 * Helper aman (best-effort) untuk memicu enqueue otomasi WA dari webhook order
 * (Scalev / OrderOnline) maupun aksi lifecycle (Reschedule / Refund).
 *
 * Kegagalan antrean WA TIDAK BOLEH membatalkan penerimaan webhook order atau
 * transaksi reschedule/refund.
 */
export async function enqueueCustomerWaBestEffort(
  db: Db,
  orderId: string | null | undefined,
  event: CustomerWaOrderEvent,
  now: Date,
  options: { sequenceKey?: string; eventTypeCode?: string | null } = {},
): Promise<void> {
  if (!orderId || orderId.trim() === '') return
  try {
    await db.rpc('customer_wa_enqueue_for_order', {
      p_order_id: orderId.trim(),
      p_event: event,
      p_now: now.toISOString(),
      p_sequence_key: options.sequenceKey ?? '0',
      p_event_type_code: options.eventTypeCode ?? null,
    })
  } catch {
    // Best-effort: jangan pernah menggagalkan alur utama order/webhook.
  }
}

/**
 * Endpoint internal cron (`POST /api/internal/customer-wa/run`, auth: `X-WA-Cron-Secret`).
 *
 * 1. Menjalankan planner H-x reminder & H+x post-event;
 * 2. Mengambil batch <= 12 pesan/menit dengan re-check status order + quiet hours WIB;
 * 3. Mengirim lewat Fonnte memakai strict 1 Produk = 1 CS Device (fail-closed, tanpa fallback).
 */
export async function runCustomerWaDispatcher(context: RouteContext): Promise<Response> {
  assertCronSecret(context)
  const nowIso = context.now.toISOString()

  let planned = 0
  try {
    const planRes = await context.db.rpc<PlanResult>('customer_wa_plan_event_jobs', { p_now: nowIso })
    planned = Number(planRes?.planned ?? 0)
  } catch {
    // Lanjutkan ke claim agar pesan transaksional yang sudah di-enqueue tetap terkirim.
  }

  const claimedRes = await context.db.rpc<ClaimResult>('customer_wa_claim', {
    p_now: nowIso,
    p_limit: DEFAULT_BATCH_LIMIT,
  })
  const jobs = Array.isArray(claimedRes?.jobs) ? claimedRes.jobs : []
  const autoCancelled = Number(claimedRes?.auto_cancelled ?? 0)
  const inQuietHours = Boolean(claimedRes?.in_quiet_hours)

  const origin = context.url.origin
  let sentCount = 0
  let failedCount = 0
  let retriedCount = 0
  let cancelledCount = autoCancelled

  for (const job of jobs) {
    const phone = normalizeCustomerWaPhone(job.target_phone)
    if (!phone) {
      await context.db.rpc('customer_wa_mark', {
        p_job_id: job.job_id,
        p_status: 'cancelled',
        p_cancel_reason: 'INVALID_PHONE',
      })
      cancelledCount += 1
      continue
    }

    const template = job.trigger_type === 'manual_gateway'
      ? (job.preset_message ?? '')
      : (job.message_template ?? '')

    if (template.trim() === '') {
      await context.db.rpc('customer_wa_mark', {
        p_job_id: job.job_id,
        p_status: 'cancelled',
        p_cancel_reason: 'EMPTY_TEMPLATE',
      })
      cancelledCount += 1
      continue
    }

    const rendered = job.trigger_type === 'manual_gateway'
      ? template
      : renderCustomerWaTemplate(template, {
          nama: job.customer_name ?? '',
          order_id: job.order_id,
          produk: job.product_name ?? job.product_code ?? '',
          jenis: job.event_type ?? '',
          batch: job.effective_batch ?? '',
          sesi: job.effective_session ?? '',
          kota: job.effective_city ?? '',
          tanggal_acara: formatEventDateId(job.event_date),
          jam_acara: formatEventTimeWib(job.start_time),
          lokasi: job.event_location ?? job.effective_city ?? '',
          link_bayar: job.payment_link_url ?? '',
          link_tiket: buildParticipantTicketUrl(job.order_id, origin, job.order_source),
        })

    // Fail-closed resolver: wajib nomor CS produk tersebut; nol fallback lintas produk / admin_bot.
    let device: { deviceId: string; name: string; phoneNumber: string | null; token: string }
    try {
      device = await resolveCsWaDeviceForProduct(
        context.db,
        context.env.INTEGRATION_ENCRYPTION_KEY,
        job.product_id,
      )
    } catch (err) {
      const code = err instanceof ApiFailure ? err.code : 'WA_DEVICE_NOT_CONFIGURED_FOR_PRODUCT'
      const message = code === 'WA_DEVICE_PRODUCT_MISMATCH'
        ? 'Nomor WA CS tidak sesuai dengan produk order.'
        : 'Produk belum memiliki nomor WA CS aktif di Integrasi & API.'
      await context.db.rpc('customer_wa_mark', {
        p_job_id: job.job_id,
        p_status: 'failed',
        p_error: message,
        p_rendered_preview: rendered.slice(0, 1000),
        p_next_retry_at: null,
      })
      failedCount += 1
      continue
    }

    const res = await sendWhatsAppMessage(context.env, device.token, phone, rendered, {
      typing: true,
      duration: 2,
      delay: '5-15',
      connectOnly: false,
      url: job.media_url ?? undefined,
    })

    if (res.sent) {
      await context.db.rpc('customer_wa_mark', {
        p_job_id: job.job_id,
        p_status: 'sent',
        p_fonnte_message_id: res.messageId,
        p_fonnte_device_id: device.deviceId,
        p_rendered_preview: rendered.slice(0, 1000),
      })
      sentCount += 1
    } else {
      const canRetry = job.attempts < job.max_attempts
      const backoffMs = job.attempts <= 1 ? 5 * 60_000 : 15 * 60_000
      const nextRetryAt = canRetry ? new Date(context.now.getTime() + backoffMs).toISOString() : null
      await context.db.rpc('customer_wa_mark', {
        p_job_id: job.job_id,
        p_status: 'failed',
        p_fonnte_device_id: device.deviceId,
        p_error: res.error,
        p_rendered_preview: rendered.slice(0, 1000),
        p_next_retry_at: nextRetryAt,
      })
      if (canRetry) retriedCount += 1
      else failedCount += 1
    }
  }

  // Retensi log 90 hari: jalankan oportunistik sekali sehari sekitar 10:00 WIB (03:00 UTC).
  if (context.now.getUTCHours() === 3 && context.now.getUTCMinutes() < 5) {
    await context.db.rpc('purge_expired_customer_wa_jobs', { p_retention_days: 90 }).catch(() => undefined)
  }

  return ok({
    planned,
    claimed: jobs.length,
    sent: sentCount,
    retried: retriedCount,
    failed: failedCount,
    cancelled: cancelledCount,
    in_quiet_hours: inQuietHours,
  })
}

function assertCronSecret(context: RouteContext): void {
  const expected = context.env.WA_CRON_SECRET
  if (expected === undefined || expected === '') throw new ApiFailure('NOT_FOUND')
  const provided = context.request.headers.get('x-wa-cron-secret') ?? ''
  if (!constantTimeEqual(provided, expected)) throw new ApiFailure('NOT_FOUND')
}

function constantTimeEqual(left: string, right: string): boolean {
  const length = Math.max(left.length, right.length)
  let diff = left.length ^ right.length
  for (let index = 0; index < length; index += 1) {
    diff |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0)
  }
  return diff === 0
}
