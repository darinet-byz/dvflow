import {
  WEBHOOK_MAX_BODY_BYTES,
  parseProductRaw,
  type ProductConfigSet,
  type ProductParseResult,
} from '@dvflow/shared'
import type { Db } from '../db/types'
import { DbError } from '../db/types'
import { fail, ok } from '../http/response'
import { decrypt } from '../integrations/crypto'
import type { RouteContext } from '../router'
import { loadProductConfig, resolveProductAlias } from '../webhooks/handlers'
import { enqueueCustomerWaBestEffort } from '../customer-wa/dispatcher'
import { adaptScalevWebhook, type AdaptedScalevOrderEvent } from './webhook-adapter'

/**
 * POST /api/webhooks/scalev/:connectionId (A111).
 *
 * Urutan pemrosesan:
 *   1. Validasi connectionId aktif di `scalev_connections` (404 bila tidak ada/nonaktif).
 *   2. Baca **raw body bytes** dengan batas ukuran (HMAC wajib dihitung atas raw bytes).
 *   3. Verifikasi header `X-Scalev-Hmac-Sha256` secara constant-time via Web Crypto API (401 bila gagal).
 *   4. Parse JSON & adaptasi event Scalev (`business.test_event`, `order.created`,
 *      `payment.received`, `order.status_changed`, atau abaikan event non-inti).
 *   5. Resolusi produk (hanya saat membawa line item):
 *      - Prioritas 1: lookup `variant_unique_id` di `scalev_variant_mappings` (siap Fase 3);
 *      - Prioritas 2: fallback `resolveProductAlias` + `parseProductRaw` pada `[sku, variant_name, product_name]`.
 *   6. Panggil RPC `upsert_scalev_order` (atomic idempotensi via `scalev_webhook_events`).
 *   7. Tulis log sanitasi (tanpa PII / secret) ke `webhook_logs` (`provider = 'scalev'`).
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type ScalevConnectionWebhookRow = {
  id: string
  name: string
  slug: string
  active: boolean
  webhook_secret_encrypted: string
}

type VariantMappingRow = {
  variant_code: string | null
  product_code: string | null
  advertiser_code: string | null
  event_type_code: string | null
  batch: string | null
  session_code: string | null
  city: string | null
}

type UpsertScalevResult = {
  order_id: string | null
  action: string
  duplicate?: boolean
  mapping_kept?: boolean
  app_status?: string
  previous_app_status?: string | null
}

export async function verifyScalevHmacSha256(
  rawBytes: Uint8Array,
  signatureHeader: string | null,
  signingSecret: string,
): Promise<boolean> {
  if (!signingSecret || !signatureHeader) return false
  const received = decodeBase64(signatureHeader.trim())
  if (received === null || received.byteLength === 0) return false

  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(signingSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const payload = new Uint8Array(rawBytes.byteLength)
  payload.set(rawBytes)
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, payload))

  if (expected.byteLength !== received.byteLength) return false
  let diff = 0
  for (let i = 0; i < expected.byteLength; i += 1) {
    diff |= (expected[i] as number) ^ (received[i] as number)
  }
  return diff === 0
}

export async function scalevWebhook(context: RouteContext): Promise<Response> {
  const connectionId = context.params['connectionId'] ?? ''
  if (!UUID_PATTERN.test(connectionId)) return fail('NOT_FOUND')

  const [conn] = await context.db.selectRows<ScalevConnectionWebhookRow>(
    'scalev_connections',
    { id: `eq.${connectionId}` },
    'id,name,slug,active,webhook_secret_encrypted',
  )
  if (!conn || !conn.active || !conn.webhook_secret_encrypted) {
    return fail('NOT_FOUND')
  }

  const rawBody = await readRawBytesWithinLimit(context.request, WEBHOOK_MAX_BODY_BYTES)
  if (!rawBody.ok) {
    await logScalevWebhook(context, {
      connectionId: conn.id,
      outcome: 'rejected',
      errorCode: 'INVALID_PAYLOAD',
      orderId: null,
      summary: { reason: rawBody.reason },
    })
    return fail('INVALID_PAYLOAD')
  }

  const signingSecret = await decrypt(conn.webhook_secret_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY)
  const signature = context.request.headers.get('X-Scalev-Hmac-Sha256')
  const validSignature = await verifyScalevHmacSha256(rawBody.bytes, signature, signingSecret)
  if (!validSignature) {
    await logScalevWebhook(context, {
      connectionId: conn.id,
      outcome: 'rejected',
      errorCode: 'INVALID_SIGNATURE',
      orderId: null,
      summary: { reason: 'HMAC_VERIFICATION_FAILED' },
    })
    return fail('INVALID_SIGNATURE')
  }

  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(new TextDecoder().decode(rawBody.bytes))
  } catch {
    await logScalevWebhook(context, {
      connectionId: conn.id,
      outcome: 'rejected',
      errorCode: 'INVALID_PAYLOAD',
      orderId: null,
      summary: { reason: 'INVALID_JSON' },
    })
    return fail('INVALID_PAYLOAD')
  }

  const adapted = adaptScalevWebhook(parsedBody)
  if (!adapted.ok) {
    if (adapted.kind === 'unsupported_status') {
      await logScalevWebhook(context, {
        connectionId: conn.id,
        outcome: 'rejected',
        errorCode: 'UNSUPPORTED_ORDER_STATUS',
        orderId: adapted.rawOrderId,
        summary: {
          event: adapted.eventName,
          unique_id: adapted.uniqueId,
          scalev_order_uuid: adapted.scalevOrderUuid,
          raw_status: adapted.rawStatus,
        },
      })
      return fail('UNSUPPORTED_ORDER_STATUS')
    }
    await logScalevWebhook(context, {
      connectionId: conn.id,
      outcome: 'rejected',
      errorCode: 'INVALID_PAYLOAD',
      orderId: null,
      summary: { reason: adapted.reason, detail: adapted.detail },
    })
    return fail('INVALID_PAYLOAD')
  }

  if (adapted.kind === 'test_event') {
    await context.db.updateRows('scalev_connections', { id: `eq.${conn.id}` }, { last_received_at: new Date().toISOString() }).catch(() => undefined)
    await logScalevWebhook(context, {
      connectionId: conn.id,
      outcome: 'accepted',
      errorCode: null,
      orderId: null,
      summary: { event: adapted.eventName, unique_id: adapted.uniqueId },
    })
    return ok({ event: adapted.eventName, acknowledged: true })
  }

  if (adapted.kind === 'ignored') {
    await logScalevWebhook(context, {
      connectionId: conn.id,
      outcome: 'ignored',
      errorCode: null,
      orderId: adapted.rawOrderId,
      summary: {
        event: adapted.eventName,
        unique_id: adapted.uniqueId,
        scalev_order_uuid: adapted.scalevOrderUuid,
      },
    })
    return ok({ ignored: true, event: adapted.eventName })
  }

  const event = adapted.value
  const fieldError = validateScalevEventLengths(event)
  if (fieldError !== null) {
    await logScalevWebhook(context, {
      connectionId: conn.id,
      outcome: 'rejected',
      errorCode: 'INVALID_PAYLOAD',
      orderId: event.rawOrderId,
      summary: {
        event: event.eventName,
        unique_id: event.eventUniqueId,
        reason: 'FIELD_VALIDATION_FAILED',
        detail: fieldError,
      },
    })
    return fail('INVALID_PAYLOAD')
  }

  // Resolusi dimensi produk hanya dilakukan pada event yang membawa line item (`order.created`).
  // Pada `payment.received` & `order.status_changed`, biarkan `productRaw = null` dan `parse = null`
  // agar hasil parsing Tahap 1 tidak pernah terhapus.
  let resolvedProductRaw: string | null = null
  let resolvedParse: ProductParseResult | null = null
  let resolutionSource: 'variant_mapping' | 'parser_fallback' | 'none' = 'none'

  if (event.eventName === 'order.created' || event.variantUniqueId !== null || event.productRawCandidates.length > 0) {
    const config = await loadProductConfig(context.db)
    const resolution = await resolveScalevProduct(context.db, conn.id, event, config)
    resolvedProductRaw = resolution.productRaw
    resolvedParse = resolution.parse
    resolutionSource = resolution.source
  }

  const rpcPayload = buildScalevRpcPayload(event, resolvedProductRaw, resolvedParse)

  let result: UpsertScalevResult
  try {
    result = await context.db.rpc<UpsertScalevResult>('upsert_scalev_order', {
      p_connection_id: conn.id,
      p_payload: rpcPayload,
    })
  } catch (error) {
    await logScalevWebhook(context, {
      connectionId: conn.id,
      outcome: 'failed',
      errorCode: error instanceof DbError ? error.sqlState : 'INTERNAL_ERROR',
      orderId: event.rawOrderId,
      summary: {
        event: event.eventName,
        unique_id: event.eventUniqueId,
        scalev_order_uuid: event.scalevOrderUuid,
        raw_status: event.rawStatus,
      },
    })
    throw error
  }

  const isDuplicate = result.duplicate === true
  const finalAppStatus = result.app_status ?? event.appStatus
  if (!isDuplicate && result.order_id) {
    const waEvent = finalAppStatus === 'Paid'
      ? 'payment_confirmed'
      : finalAppStatus === 'Cancelled'
        ? 'order_cancelled'
        : finalAppStatus === 'Pending'
          ? 'order_created'
          : null
    if (waEvent) {
      await enqueueCustomerWaBestEffort(context.db, result.order_id, waEvent, context.now, {
        eventTypeCode: resolvedParse?.product_parse_status === 'valid' ? resolvedParse.event_type_code : null,
      })
    }
  }

  await logScalevWebhook(context, {
    connectionId: conn.id,
    outcome: isDuplicate ? 'duplicate' : 'accepted',
    errorCode: null,
    orderId: result.order_id ?? event.rawOrderId,
    summary: {
      event: event.eventName,
      unique_id: event.eventUniqueId,
      scalev_order_uuid: event.scalevOrderUuid,
      action: result.action,
      duplicate: isDuplicate,
      mapping_kept: result.mapping_kept === true,
      raw_status: event.rawStatus,
      app_status: result.app_status ?? event.appStatus,
      resolution_source: resolutionSource,
      variant_unique_id: event.variantUniqueId,
      product_raw: resolvedProductRaw,
      product_parse_status: resolvedParse?.product_parse_status ?? null,
      parse_failure_reason: resolvedParse?.failure_reason ?? null,
      payment_method: event.paymentMethod,
      payment_provider: event.paymentProvider,
      gross_amount: event.grossAmount,
      quantity: event.quantity,
      warnings: adapted.warnings,
    },
  })

  return ok({
    order_id: result.order_id,
    action: result.action,
    duplicate: isDuplicate,
  })
}

async function resolveScalevProduct(
  db: Db,
  connectionId: string,
  event: AdaptedScalevOrderEvent,
  config: ProductConfigSet,
): Promise<{
  productRaw: string | null
  parse: ProductParseResult | null
  source: 'variant_mapping' | 'parser_fallback' | 'none'
}> {
  // Prioritas 1: lookup variant_unique_id pada scalev_variant_mappings (tabel dibuat di Fase 3;
  // di Fase 2 akan fallback mulus bila tabel belum ada atau belum ada baris cocok).
  if (event.variantUniqueId) {
    const mapping = await lookupScalevVariantMapping(db, connectionId, event.variantUniqueId)
    if (mapping?.variant_code) {
      const parsedFromMapping = parseProductRaw(mapping.variant_code, config)
      if (parsedFromMapping.product_parse_status === 'valid') {
        return {
          productRaw: mapping.variant_code,
          parse: parsedFromMapping,
          source: 'variant_mapping',
        }
      }
    }
  }

  // Prioritas 2: fallback parser 3 format resmi DVFlow (+ product_aliases) pada kandidat
  // berurutan `[variant_sku, variant_name, product_name]`.
  let firstCandidate: string | null = null
  let firstInvalidParse: ProductParseResult | null = null

  for (const candidate of event.productRawCandidates) {
    if (candidate.length > 200) continue
    if (firstCandidate === null) firstCandidate = candidate
    const aliasTarget = await resolveProductAlias(db, candidate)
    const parsed = parseProductRaw(aliasTarget ?? candidate, config)
    if (parsed.product_parse_status === 'valid') {
      return {
        productRaw: candidate,
        parse: parsed,
        source: 'parser_fallback',
      }
    }
    if (firstInvalidParse === null) firstInvalidParse = parsed
  }

  if (firstCandidate !== null) {
    return {
      productRaw: firstCandidate,
      parse: firstInvalidParse,
      source: 'parser_fallback',
    }
  }

  return { productRaw: null, parse: null, source: 'none' }
}

async function lookupScalevVariantMapping(
  db: Db,
  connectionId: string,
  variantUniqueId: string,
): Promise<VariantMappingRow | null> {
  try {
    const rows = await db.selectRows<VariantMappingRow>(
      'scalev_variant_mappings',
      {
        scalev_connection_id: `eq.${connectionId}`,
        variant_unique_id: `eq.${variantUniqueId}`,
        active: 'is.true',
        limit: '1',
      },
      'variant_code,product_code,advertiser_code,event_type_code,batch,session_code,city',
    )
    return rows[0] ?? null
  } catch {
    // Aman sebelum migrasi Fase 3 (tabel `scalev_variant_mappings` belum dibuat) atau error transient.
    return null
  }
}

function buildScalevRpcPayload(
  event: AdaptedScalevOrderEvent,
  productRaw: string | null,
  parse: ProductParseResult | null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    eventName: event.eventName,
    eventUniqueId: event.eventUniqueId,
    scalevOrderUuid: event.scalevOrderUuid,
    rawOrderId: event.rawOrderId,
    secretSlug: event.secretSlug,
    variantUniqueId: event.variantUniqueId,
    customerName: event.customerName,
    phone: event.phone,
    email: event.email,
    productRaw,
    rawStatus: event.rawStatus,
    appStatus: event.appStatus,
    paymentMethod: event.paymentMethod,
    paymentProvider: event.paymentProvider,
    paymentIdentifier: event.paymentIdentifier,
    paymentLinkUrl: event.paymentLinkUrl,
    grossAmount: event.grossAmount,
    productPrice: event.productPrice,
    serviceFee: event.serviceFee,
    paymentFee: event.paymentFee,
    otherIncome: event.otherIncome,
    quantity: event.quantity,
    sourceCreatedAt: event.sourceCreatedAt,
    sourceUpdatedAt: event.sourceUpdatedAt,
    paidAt: event.paidAt,
  }

  if (productRaw !== null && parse !== null) {
    payload['parse'] =
      parse.product_parse_status === 'valid'
        ? {
            status: 'valid',
            productCode: parse.product_code,
            productName: parse.product_name,
            advertiserCode: parse.advertiser_code,
            advertiserName: parse.advertiser_name,
            eventType: parse.event_type,
            batch: parse.batch,
            session: parse.session,
            city: parse.city,
          }
        : { status: 'invalid' }
  }

  return payload
}

function validateScalevEventLengths(event: AdaptedScalevOrderEvent): string | null {
  if (event.rawOrderId && event.rawOrderId.length > 58) return 'Order ID terlalu panjang.'
  if (event.scalevOrderUuid && event.scalevOrderUuid.length > 100) return 'Order UUID terlalu panjang.'
  if (event.customerName && event.customerName.length > 200) return 'Nama pelanggan terlalu panjang.'
  if (event.phone && event.phone.length > 32) return 'Nomor WA terlalu panjang.'
  if (event.email && event.email.length > 200) return 'Email terlalu panjang.'
  if (event.secretSlug && event.secretSlug.length > 200) return 'Secret slug terlalu panjang.'
  if (event.variantUniqueId && event.variantUniqueId.length > 120) return 'Variant unique ID terlalu panjang.'
  return null
}

type RawBytesResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'EMPTY_BODY' | 'TOO_LARGE' | 'READ_FAILED' }

async function readRawBytesWithinLimit(request: Request, maxBytes: number): Promise<RawBytesResult> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null) {
    const declared = Number(declaredLength)
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, reason: 'TOO_LARGE' }
    }
  }

  let buffer: ArrayBuffer
  try {
    buffer = await request.arrayBuffer()
  } catch {
    return { ok: false, reason: 'READ_FAILED' }
  }

  if (buffer.byteLength === 0) return { ok: false, reason: 'EMPTY_BODY' }
  if (buffer.byteLength > maxBytes) return { ok: false, reason: 'TOO_LARGE' }

  return { ok: true, bytes: new Uint8Array(buffer) }
}

function decodeBase64(input: string): Uint8Array | null {
  try {
    const bin = atob(input)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i)
    }
    return out
  } catch {
    return null
  }
}

async function logScalevWebhook(
  context: RouteContext,
  input: {
    connectionId: string
    outcome: string
    errorCode: string | null
    orderId: string | null
    summary: Record<string, unknown>
  },
): Promise<void> {
  try {
    await context.db.insertRow('webhook_logs', {
      provider: 'scalev',
      order_id: input.orderId,
      outcome: input.outcome,
      error_code: input.errorCode,
      payload_sanitized: { ...input.summary, connection_id: input.connectionId },
    })
  } catch {
    // Best-effort: log tidak boleh membatalkan pemrosesan webhook.
  }
}
