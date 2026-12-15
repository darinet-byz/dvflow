import { isKnownScalevPaymentMethod, type AppStatus } from '@dvflow/shared'
import { toIsoTimestamp } from '../webhooks/adapter'

/**
 * Batas adapter Webhook Scalev (A111) — SATU-SATUNYA berkas yang menyentuh
 * nama key mentah payload webhook Scalev.
 *
 * Prinsip non-negotiable:
 *   * Tidak pernah menebak status order yang tak dikenal (`unsupported_status` → 422).
 *   * Mendukung alur dua tahap Scalev:
 *     1. `order.created` membawa `orderlines` + data customer + nominal;
 *     2. `payment.received` tidak membawa `orderlines`, hanya `id` (UUID), `order_id`,
 *        `payment_status`, `payment_method`, `paid_time`, dan `financial_entity`;
 *     3. `order.status_changed` membawa transisi status (mis. `canceled`/`cancelled`).
 *   * `business.test_event` diakui langsung (200 OK).
 *   * Multi-line (`orderlines.length > 1`) tidak ditebak: `productRawCandidates` dikosongkan
 *     agar order tetap tersimpan dengan `product_parse_status = invalid` (mengikuti pola VA-1).
 */

export type ScalevOrderEventName = 'order.created' | 'payment.received' | 'order.status_changed'

export type AdaptedScalevOrderEvent = {
  eventName: ScalevOrderEventName
  eventUniqueId: string | null
  scalevOrderUuid: string | null
  rawOrderId: string | null
  secretSlug: string | null
  customerName: string | null
  phone: string | null
  email: string | null
  variantUniqueId: string | null
  /** Kandidat string produk berurutan `[variant_sku, variant_name, product_name]` untuk fallback parser. */
  productRawCandidates: string[]
  rawStatus: string
  appStatus: AppStatus
  paymentMethod: string | null
  paymentProvider: string | null
  paymentIdentifier: string | null
  paymentLinkUrl: string | null
  grossAmount: number | null
  productPrice: number | null
  serviceFee: number | null
  paymentFee: number | null
  otherIncome: number | null
  quantity: number | null
  sourceCreatedAt: string | null
  sourceUpdatedAt: string | null
  paidAt: string | null
}

export type ScalevAdapterFailureReason =
  | 'NOT_AN_OBJECT'
  | 'MISSING_EVENT'
  | 'MISSING_DATA'
  | 'MISSING_ORDER_IDENTIFIER'
  | 'MISSING_STATUS'
  | 'MISSING_GROSS_AMOUNT'

export type ScalevAdapterOutcome =
  | { ok: true; kind: 'test_event'; eventName: 'business.test_event'; uniqueId: string | null }
  | {
      ok: true
      kind: 'ignored'
      eventName: string
      uniqueId: string | null
      scalevOrderUuid: string | null
      rawOrderId: string | null
    }
  | {
      ok: true
      kind: 'order_event'
      value: AdaptedScalevOrderEvent
      warnings: string[]
    }
  | {
      ok: false
      kind: 'unsupported_status'
      eventName: ScalevOrderEventName
      uniqueId: string | null
      rawOrderId: string | null
      scalevOrderUuid: string | null
      rawStatus: string
    }
  | {
      ok: false
      kind: 'invalid'
      reason: ScalevAdapterFailureReason
      detail: string | null
    }

const PENDING_STATUSES = new Set(['pending', 'draft', 'confirmed'])
const PAID_STATUSES = new Set(['processing', 'in_process', 'ready', 'shipped', 'complete', 'completed'])
const CANCELLED_STATUSES = new Set(['canceled', 'cancelled'])
const PAID_PAYMENT_STATUSES = new Set(['paid', 'settled'])

export function adaptScalevWebhook(body: unknown): ScalevAdapterOutcome {
  if (!isPlainObject(body)) return invalid('NOT_AN_OBJECT', null)

  const eventName = readText(body['event'])
  if (eventName === null) return invalid('MISSING_EVENT', null)
  const uniqueId = readText(body['unique_id'])

  if (eventName === 'business.test_event') {
    return { ok: true, kind: 'test_event', eventName: 'business.test_event', uniqueId }
  }

  const dataRaw = body['data']
  if (!isPlainObject(dataRaw)) {
    if (eventName !== 'order.created' && eventName !== 'payment.received' && eventName !== 'order.status_changed') {
      return { ok: true, kind: 'ignored', eventName, uniqueId, scalevOrderUuid: null, rawOrderId: null }
    }
    return invalid('MISSING_DATA', eventName)
  }

  const scalevOrderUuid = readIdentifier(dataRaw['id'])
  const rawOrderId = readIdentifier(dataRaw['order_id'])

  if (eventName !== 'order.created' && eventName !== 'payment.received' && eventName !== 'order.status_changed') {
    return { ok: true, kind: 'ignored', eventName, uniqueId, scalevOrderUuid, rawOrderId }
  }

  if (scalevOrderUuid === null && rawOrderId === null) {
    return invalid('MISSING_ORDER_IDENTIFIER', eventName)
  }

  const warnings: string[] = []
  const statusResult = resolveScalevStatus(eventName, dataRaw)
  if (!statusResult.ok) {
    if (statusResult.missing) return invalid('MISSING_STATUS', eventName)
    return {
      ok: false,
      kind: 'unsupported_status',
      eventName,
      uniqueId,
      rawOrderId,
      scalevOrderUuid,
      rawStatus: statusResult.rawStatus,
    }
  }

  const grossAmount = readAmount(dataRaw['gross_revenue']) ?? readAmount(dataRaw['product_price'])
  if (eventName === 'order.created' && grossAmount === null) {
    return invalid('MISSING_GROSS_AMOUNT', eventName)
  }
  if (grossAmount === 0) warnings.push('gross_amount_zero')

  const productPrice = readAmount(dataRaw['product_price'])
  const serviceFee = readAmount(dataRaw['service_fee'])
  const paymentFee = readAmount(dataRaw['payment_fee'])
  const otherIncome = readAmount(dataRaw['other_income'])

  const address = isPlainObject(dataRaw['destination_address'])
    ? (dataRaw['destination_address'] as Record<string, unknown>)
    : isPlainObject(dataRaw['customer'])
      ? (dataRaw['customer'] as Record<string, unknown>)
      : {}

  const lineExtraction = extractOrderLines(dataRaw['orderlines'], warnings)

  const paymentMethodRaw = readText(dataRaw['payment_method'])
  const paymentMethod = paymentMethodRaw ? paymentMethodRaw.toLowerCase() : null
  if (paymentMethod && !isKnownScalevPaymentMethod(paymentMethod)) {
    warnings.push('unknown_scalev_payment_method')
  }

  const financialEntity = isPlainObject(dataRaw['financial_entity'])
    ? (dataRaw['financial_entity'] as Record<string, unknown>)
    : null
  const paymentProvider = financialEntity
    ? (readText(financialEntity['name']) ?? readText(financialEntity['code']))
    : null

  const paymentLinkUrl =
    readSafeHttpsUrl(dataRaw['payment_link']) ??
    readSafeHttpsUrl(dataRaw['invoice_url']) ??
    readSafeHttpsUrl(dataRaw['payment_url'])

  const sourceCreatedAt = toIsoTimestamp(dataRaw['created_at'])
  const paidAt = toIsoTimestamp(dataRaw['paid_time'])
  const sourceUpdatedAt = toIsoTimestamp(dataRaw['updated_at'] ?? dataRaw['paid_time'] ?? body['timestamp'] ?? dataRaw['created_at'])

  return {
    ok: true,
    kind: 'order_event',
    warnings,
    value: {
      eventName,
      eventUniqueId: uniqueId,
      scalevOrderUuid,
      rawOrderId,
      secretSlug: readText(dataRaw['secret_slug']),
      customerName: readText(address['name']),
      phone: readText(address['phone']),
      email: readText(address['email']),
      variantUniqueId: lineExtraction.variantUniqueId,
      productRawCandidates: lineExtraction.productRawCandidates,
      rawStatus: statusResult.rawStatus,
      appStatus: statusResult.appStatus,
      paymentMethod,
      paymentProvider,
      paymentIdentifier: paymentMethod,
      paymentLinkUrl,
      grossAmount,
      productPrice,
      serviceFee,
      paymentFee,
      otherIncome,
      quantity: lineExtraction.quantity,
      sourceCreatedAt,
      sourceUpdatedAt,
      paidAt,
    },
  }
}

function resolveScalevStatus(
  eventName: ScalevOrderEventName,
  data: Record<string, unknown>,
): { ok: true; rawStatus: string; appStatus: AppStatus } | { ok: false; missing: true } | { ok: false; missing: false; rawStatus: string } {
  const orderStatus = readText(data['status'])?.toLowerCase() ?? null
  const paymentStatus = readText(data['payment_status'])?.toLowerCase() ?? null

  if (eventName === 'payment.received') {
    if (paymentStatus !== null && !PAID_PAYMENT_STATUSES.has(paymentStatus)) {
      return { ok: false, missing: false, rawStatus: paymentStatus }
    }
    return { ok: true, rawStatus: paymentStatus ?? 'paid', appStatus: 'Paid' }
  }

  if (orderStatus === null) {
    return { ok: false, missing: true }
  }

  if (CANCELLED_STATUSES.has(orderStatus)) {
    return { ok: true, rawStatus: orderStatus, appStatus: 'Cancelled' }
  }
  if (PAID_STATUSES.has(orderStatus)) {
    return { ok: true, rawStatus: orderStatus, appStatus: 'Paid' }
  }
  if (eventName === 'order.created' && paymentStatus !== null && PAID_PAYMENT_STATUSES.has(paymentStatus) && PENDING_STATUSES.has(orderStatus)) {
    return { ok: true, rawStatus: paymentStatus, appStatus: 'Paid' }
  }
  if (PENDING_STATUSES.has(orderStatus)) {
    return { ok: true, rawStatus: orderStatus, appStatus: 'Pending' }
  }

  return { ok: false, missing: false, rawStatus: orderStatus }
}

function extractOrderLines(
  rawLines: unknown,
  warnings: string[],
): { variantUniqueId: string | null; productRawCandidates: string[]; quantity: number | null } {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    return { variantUniqueId: null, productRawCandidates: [], quantity: null }
  }

  if (rawLines.length > 1) {
    warnings.push('multi_orderline_undetermined')
    let totalQty = 0
    let allValidQty = true
    for (const item of rawLines) {
      const qty = isPlainObject(item) ? readQuantity(item['quantity']) : null
      if (qty === null) {
        allValidQty = false
        break
      }
      totalQty += qty
    }
    return {
      variantUniqueId: null,
      productRawCandidates: [],
      quantity: allValidQty && totalQty >= 1 && totalQty <= 10000 ? totalQty : null,
    }
  }

  const first = rawLines[0]
  if (!isPlainObject(first)) {
    return { variantUniqueId: null, productRawCandidates: [], quantity: null }
  }

  const variantUniqueId = readText(first['variant_unique_id'])
  const candidates = dedupeStrings([
    readText(first['variant_sku']),
    readText(first['variant_name']),
    readText(first['variant_fullname']),
    readText(first['fullname']),
    readText(first['product_name']),
  ])

  return {
    variantUniqueId,
    productRawCandidates: candidates,
    quantity: readQuantity(first['quantity']),
  }
}

function dedupeStrings(values: Array<string | null>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const val of values) {
    if (!val) continue
    const key = val.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(val)
  }
  return out
}

function invalid(reason: ScalevAdapterFailureReason, detail: string | null): ScalevAdapterOutcome {
  return { ok: false, kind: 'invalid', reason, detail }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function readIdentifier(value: unknown): string | null {
  const text = readText(value)
  if (text === null) return null
  return /\s/.test(text) ? null : text
}

function readAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return null
}

function readQuantity(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 10000 ? n : null
}

function readSafeHttpsUrl(value: unknown): string | null {
  const text = readText(value)
  if (text === null || text.length > 500) return null
  try {
    const parsed = new URL(text)
    if (parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    return null
  }
}
