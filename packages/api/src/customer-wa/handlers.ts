import {
  buildParticipantTicketUrl,
  formatEventDateId,
  formatEventTimeWib,
  isCustomerWaAttendanceFilter,
  isCustomerWaJobStatus,
  isCustomerWaProvider,
  isCustomerWaTriggerType,
  normalizeCode,
  normalizeCustomerWaPhone,
  renderCustomerWaTemplate,
  validateCustomerWaTemplate,
  type CustomerWaAttendanceFilter,
  type CustomerWaProvider,
  type CustomerWaTriggerType,
  type EventKind,
} from '@dvflow/shared'
import { resolveCsWaDeviceForProduct } from '../fonnte/devices'
import { ApiFailure } from '../http/errors'
import { ok, readJsonObject, readString } from '../http/response'
import { assertOrderAccess, assertProductAccess, productAccess, requirePermission } from '../permissions'
import type { RouteContext } from '../router'
import { sendWhatsAppMessage } from '../wa-bot/fonnte'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/
const HTTPS_URL_PATTERN = /^https:\/\/\S+$/

type ProductRow = { id: string; code: string; name: string; active: boolean }

type RuleRow = {
  id: string
  product_id: string
  event_type_code: string
  name: string
  is_active: boolean
  priority: number
  trigger_type: CustomerWaTriggerType
  offset_minutes: number
  offset_days: number
  send_time_wib: string | null
  respect_quiet_hours: boolean
  allowed_providers: CustomerWaProvider[]
  attendance_filter: CustomerWaAttendanceFilter
  message_template: string
  media_url: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

type JobRow = {
  id: string
  order_id: string
  rule_id: string | null
  product_id: string
  trigger_type: string
  sequence_key: string
  target_phone: string
  fonnte_device_id: string | null
  event_calendar_id: string | null
  scheduled_at: string
  status: string
  cancel_reason: string | null
  fonnte_message_id: string | null
  attempts: number
  max_attempts: number
  last_error: string | null
  rendered_preview: string | null
  sent_at: string | null
  delivered_at: string | null
  read_at: string | null
  created_at: string
  updated_at: string
}

type DeviceSummaryRow = {
  id: string
  name: string
  purpose: string
  phone_number: string | null
  token_encrypted: string | null
  is_active: boolean
  last_status: string
}

type OrderRow = {
  order_id: string
  source: string | null
  provider: string | null
  app_status: string
  name: string | null
  phone: string | null
  product_code: string | null
  product_name: string | null
  advertiser_code: string | null
  event_type: string | null
  effective_batch: string | null
  effective_session: string | null
  effective_city: string | null
  payment_link_url: string | null
}

const RULE_FIELDS =
  'id,product_id,event_type_code,name,is_active,priority,trigger_type,offset_minutes,offset_days,send_time_wib,respect_quiet_hours,allowed_providers,attendance_filter,message_template,media_url,updated_by,created_at,updated_at'

const JOB_FIELDS =
  'id,order_id,rule_id,product_id,trigger_type,sequence_key,target_phone,fonnte_device_id,event_calendar_id,scheduled_at,status,cancel_reason,fonnte_message_id,attempts,max_attempts,last_error,rendered_preview,sent_at,delivered_at,read_at,created_at,updated_at'

export async function listCustomerWaRules(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)
  const productCode = (context.url.searchParams.get('product') ?? '').trim()
  if (productCode === '') throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Produk wajib dipilih.')

  const products = await context.db.selectRows<ProductRow>('products', {}, 'id,code,name,active')
  const product = products.find((p) => normalizeCode(p.code) === normalizeCode(productCode))
  if (!product) throw new ApiFailure('RESOURCE_NOT_FOUND', `product=${productCode}`)
  assertProductAccess(access, product.code)

  const eventTypeFilter = normalizeCode(context.url.searchParams.get('event_type') ?? '')
  const ruleFilters: Record<string, string> = {
    product_id: `eq.${product.id}`,
    order: 'priority.asc,created_at.asc',
    limit: '200',
  }
  if (eventTypeFilter) ruleFilters['event_type_code'] = `eq.${eventTypeFilter}`

  const [eventTypes, rules, assignments] = await Promise.all([
    context.db.selectRows<{ id: string; code: string; name: string; kind: EventKind; active: boolean }>(
      'event_types',
      { order: 'code.asc' },
      'id,code,name,kind,active',
    ),
    context.db.selectRows<RuleRow>('customer_wa_rules', ruleFilters, RULE_FIELDS),
    context.db.selectRows<{ product_id: string; fonnte_device_id: string }>(
      'product_fonnte_devices',
      { product_id: `eq.${product.id}` },
      'product_id,fonnte_device_id',
    ),
  ])

  let assignedDevice: {
    id: string
    name: string
    phone_number: string | null
    is_active: boolean
    last_status: string
    has_token: boolean
  } | null = null

  const assignedId = assignments[0]?.fonnte_device_id
  if (assignedId) {
    const [dev] = await context.db.selectRows<DeviceSummaryRow>(
      'fonnte_devices',
      { id: `eq.${assignedId}` },
      'id,name,purpose,phone_number,token_encrypted,is_active,last_status',
    )
    if (dev && dev.purpose === 'cs') {
      assignedDevice = {
        id: dev.id,
        name: dev.name,
        phone_number: dev.phone_number,
        is_active: dev.is_active,
        last_status: dev.last_status,
        has_token: !!dev.token_encrypted,
      }
    }
  }

  return ok({
    product: { id: product.id, code: product.code, name: product.name },
    event_types: eventTypes,
    assigned_device: assignedDevice,
    rules,
  })
}

export async function createCustomerWaRule(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)
  const body = await readJsonObject(context.request)

  const productCode = (readString(body, 'product_code') ?? '').trim()
  if (!productCode) throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Produk wajib dipilih.')

  const products = await context.db.selectRows<ProductRow>('products', {}, 'id,code,name,active')
  const product = products.find((p) => normalizeCode(p.code) === normalizeCode(productCode))
  if (!product) throw new ApiFailure('RESOURCE_NOT_FOUND', `product=${productCode}`)
  assertProductAccess(access, product.code)

  const validated = validateRulePayload(body, false)
  const inserted = await context.db.insertRow<RuleRow>(
    'customer_wa_rules',
    {
      ...validated,
      product_id: product.id,
      updated_by: actor.id,
    },
    RULE_FIELDS,
  )

  return ok({ rule: inserted }, { status: 201 })
}

export async function updateCustomerWaRule(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)
  const ruleId = requireUuidParam(context, 'id')

  const [existing] = await context.db.selectRows<RuleRow>(
    'customer_wa_rules',
    { id: `eq.${ruleId}` },
    RULE_FIELDS,
  )
  if (!existing) throw new ApiFailure('RESOURCE_NOT_FOUND')

  const [product] = await context.db.selectRows<ProductRow>(
    'products',
    { id: `eq.${existing.product_id}` },
    'id,code,name,active',
  )
  if (!product) throw new ApiFailure('RESOURCE_NOT_FOUND')
  assertProductAccess(access, product.code)

  const body = await readJsonObject(context.request)
  const patch = validateRulePayload(body, true)
  patch['updated_by'] = actor.id

  await context.db.updateRows('customer_wa_rules', { id: `eq.${ruleId}` }, patch)
  const [updated] = await context.db.selectRows<RuleRow>(
    'customer_wa_rules',
    { id: `eq.${ruleId}` },
    RULE_FIELDS,
  )
  return ok({ rule: updated ?? existing })
}

export async function deleteCustomerWaRule(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)
  const ruleId = requireUuidParam(context, 'id')

  const [existing] = await context.db.selectRows<RuleRow>(
    'customer_wa_rules',
    { id: `eq.${ruleId}` },
    RULE_FIELDS,
  )
  if (!existing) throw new ApiFailure('RESOURCE_NOT_FOUND')

  const [product] = await context.db.selectRows<ProductRow>(
    'products',
    { id: `eq.${existing.product_id}` },
    'id,code,name,active',
  )
  if (product) assertProductAccess(access, product.code)

  await context.db.deleteRows('customer_wa_rules', { id: `eq.${ruleId}` })
  return ok({ deleted: ruleId })
}

export async function testSendCustomerWaRule(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)
  const ruleId = requireUuidParam(context, 'id')
  const body = await readJsonObject(context.request)

  const targetPhone = normalizeCustomerWaPhone(readString(body, 'target_phone'))
  if (!targetPhone) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Nomor WA tujuan tes tidak valid. Gunakan format 08... atau 62...')
  }

  const [rule] = await context.db.selectRows<RuleRow>(
    'customer_wa_rules',
    { id: `eq.${ruleId}` },
    RULE_FIELDS,
  )
  if (!rule) throw new ApiFailure('RESOURCE_NOT_FOUND')

  const [product] = await context.db.selectRows<ProductRow>(
    'products',
    { id: `eq.${rule.product_id}` },
    'id,code,name,active',
  )
  if (!product) throw new ApiFailure('RESOURCE_NOT_FOUND')
  assertProductAccess(access, product.code)

  // Aturan keras: fail-closed, 1 Produk = 1 nomor CS aktif.
  const device = await resolveCsWaDeviceForProduct(
    context.db,
    context.env.INTEGRATION_ENCRYPTION_KEY,
    product.id,
  )

  const origin = context.url.origin
  const preview = renderCustomerWaTemplate(rule.message_template, {
    nama: 'Peserta Tes',
    order_id: 'TEST-10001',
    produk: product.name,
    jenis: rule.event_type_code,
    batch: '60',
    sesi: 'S1',
    kota: 'Jakarta',
    tanggal_acara: '20 Des 2026',
    jam_acara: '09:00 WIB',
    lokasi: 'Hotel Santika Jakarta',
    link_bayar: 'https://pay.scalev.id/contoh-invoice',
    link_tiket: buildParticipantTicketUrl('TEST-10001', origin),
  })

  const sent = await sendWhatsAppMessage(context.env, device.token, targetPhone, preview, {
    typing: true,
    duration: 2,
    connectOnly: true,
    url: rule.media_url ?? undefined,
  })

  return ok({
    sent: sent.sent,
    message_id: sent.sent ? sent.messageId : null,
    error: sent.sent ? null : sent.error,
    preview,
    device_name: device.name,
    device_phone: device.phoneNumber,
  })
}

export async function listCustomerWaJobs(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)

  const productParam = (context.url.searchParams.get('product') ?? '').trim()
  const statusParam = (context.url.searchParams.get('status') ?? '').trim()
  const orderIdParam = (context.url.searchParams.get('order_id') ?? '').trim()
  const ruleIdParam = (context.url.searchParams.get('rule_id') ?? '').trim()
  const rawPage = Number(context.url.searchParams.get('page') ?? '1')
  const rawPageSize = Number(context.url.searchParams.get('page_size') ?? '50')

  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1
  const pageSize = rawPageSize === 100 ? 100 : 50
  const offset = (page - 1) * pageSize

  const products = await context.db.selectRows<ProductRow>('products', {}, 'id,code,name,active')
  const productById = new Map(products.map((p) => [p.id, p]))

  const filters: Record<string, string> = {}
  if (productParam !== '') {
    const prod = products.find((p) => normalizeCode(p.code) === normalizeCode(productParam))
    if (!prod) throw new ApiFailure('RESOURCE_NOT_FOUND', `product=${productParam}`)
    assertProductAccess(access, prod.code)
    filters['product_id'] = `eq.${prod.id}`
  } else if (!access.all) {
    const allowedIds = products
      .filter((p) => access.codes.includes(normalizeCode(p.code) ?? ''))
      .map((p) => p.id)
    if (allowedIds.length === 0) {
      return ok({ items: [], total: 0, page, page_size: pageSize })
    }
    filters['product_id'] = inFilter(allowedIds)
  }

  if (statusParam !== '') {
    if (!isCustomerWaJobStatus(statusParam)) throw new ApiFailure('INVALID_ARGUMENT', 'status=invalid')
    filters['status'] = `eq.${statusParam}`
  }
  if (orderIdParam !== '') {
    const escaped = orderIdParam.replace(/[\\%_]/g, '\\$&')
    filters['order_id'] = `ilike.*${escaped}*`
  }
  if (ruleIdParam !== '') {
    if (!UUID_PATTERN.test(ruleIdParam)) throw new ApiFailure('INVALID_ARGUMENT', 'rule_id=invalid')
    filters['rule_id'] = `eq.${ruleIdParam}`
  }

  const [total, rows] = await Promise.all([
    context.db.countRows('customer_wa_jobs', filters),
    context.db.selectRows<JobRow>(
      'customer_wa_jobs',
      { ...filters, order: 'created_at.desc', limit: String(pageSize), offset: String(offset) },
      JOB_FIELDS,
    ),
  ])

  const ruleIds = [...new Set(rows.map((r) => r.rule_id).filter((id): id is string => id !== null))]
  const deviceIds = [...new Set(rows.map((r) => r.fonnte_device_id).filter((id): id is string => id !== null))]

  const [ruleRows, deviceRows] = await Promise.all([
    ruleIds.length === 0
      ? Promise.resolve([])
      : context.db.selectRows<{ id: string; name: string }>(
          'customer_wa_rules',
          { id: inFilter(ruleIds) },
          'id,name',
        ),
    deviceIds.length === 0
      ? Promise.resolve([])
      : context.db.selectRows<{ id: string; name: string; phone_number: string | null }>(
          'fonnte_devices',
          { id: inFilter(deviceIds) },
          'id,name,phone_number',
        ),
  ])

  const ruleNameById = new Map(ruleRows.map((r) => [r.id, r.name]))
  const deviceById = new Map(deviceRows.map((d) => [d.id, d]))

  return ok({
    items: rows.map((row) => {
      const prod = productById.get(row.product_id)
      const dev = row.fonnte_device_id ? deviceById.get(row.fonnte_device_id) : undefined
      return {
        ...row,
        product_code: prod?.code ?? null,
        product_name: prod?.name ?? null,
        rule_name: row.rule_id ? (ruleNameById.get(row.rule_id) ?? null) : null,
        device_name: dev?.name ?? null,
        device_phone: dev?.phone_number ?? null,
      }
    }),
    total,
    page,
    page_size: pageSize,
  })
}

export async function cancelCustomerWaJob(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)
  const jobId = requireUuidParam(context, 'id')

  const [job] = await context.db.selectRows<JobRow>('customer_wa_jobs', { id: `eq.${jobId}` }, JOB_FIELDS)
  if (!job) throw new ApiFailure('RESOURCE_NOT_FOUND')

  const [product] = await context.db.selectRows<ProductRow>('products', { id: `eq.${job.product_id}` }, 'id,code,name,active')
  if (product) assertProductAccess(access, product.code)

  if (job.status !== 'queued') {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Hanya pesan berstatus Antrean yang dapat dibatalkan.')
  }

  await context.db.updateRows(
    'customer_wa_jobs',
    { id: `eq.${job.id}`, status: 'eq.queued' },
    { status: 'cancelled', cancel_reason: 'MANUAL_CANCEL' },
  )
  return ok({ id: job.id, status: 'cancelled' })
}

export async function retryCustomerWaJob(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)
  const jobId = requireUuidParam(context, 'id')

  const [job] = await context.db.selectRows<JobRow>('customer_wa_jobs', { id: `eq.${jobId}` }, JOB_FIELDS)
  if (!job) throw new ApiFailure('RESOURCE_NOT_FOUND')

  const [product] = await context.db.selectRows<ProductRow>('products', { id: `eq.${job.product_id}` }, 'id,code,name,active')
  if (product) assertProductAccess(access, product.code)

  if (job.status !== 'failed' && job.status !== 'cancelled') {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Hanya pesan Gagal atau Dibatalkan yang dapat dijadwalkan ulang.')
  }

  await context.db.updateRows(
    'customer_wa_jobs',
    { id: `eq.${job.id}` },
    {
      status: 'queued',
      scheduled_at: context.now.toISOString(),
      attempts: 0,
      last_error: null,
      cancel_reason: null,
    },
  )
  return ok({ id: job.id, status: 'queued' })
}

export async function sendManualOrderWa(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)
  const orderId = (context.params['orderId'] ?? '').trim()
  if (!orderId || orderId.length > 64) throw new ApiFailure('ORDER_NOT_FOUND')

  const [order] = await context.db.selectRows<OrderRow>(
    'orders',
    { order_id: `eq.${orderId}` },
    'order_id,source,provider,app_status,name,phone,product_code,product_name,advertiser_code,event_type,effective_batch,effective_session,effective_city,payment_link_url',
  )
  if (!order) throw new ApiFailure('ORDER_NOT_FOUND')
  assertOrderAccess(access, order)

  const targetPhone = normalizeCustomerWaPhone(order.phone)
  if (!targetPhone) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Order tidak memiliki nomor WhatsApp valid.')
  }
  const orderProductCode = order.product_code
  if (!orderProductCode) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Order belum terpetakan ke produk.')
  }

  const products = await context.db.selectRows<ProductRow>('products', {}, 'id,code,name,active')
  const product = products.find((p) => normalizeCode(p.code) === normalizeCode(orderProductCode))
  if (!product) throw new ApiFailure('RESOURCE_NOT_FOUND')

  const body = await readJsonObject(context.request)
  const rawMessage = (readString(body, 'message') ?? '').trim()
  const mediaUrl = readOptionalMediaUrl(body['media_url'])
  if (!rawMessage || rawMessage.length > 4000) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Isi pesan wajib diisi (maksimal 4000 karakter).')
  }

  // Fail-closed: wajib nomor CS produk tersebut.
  const device = await resolveCsWaDeviceForProduct(
    context.db,
    context.env.INTEGRATION_ENCRYPTION_KEY,
    product.id,
  )

  const rendered = renderCustomerWaTemplate(rawMessage, {
    nama: order.name ?? '',
    order_id: order.order_id,
    produk: order.product_name ?? product.name,
    jenis: order.event_type ?? '',
    batch: order.effective_batch ?? '',
    sesi: order.effective_session ?? '',
    kota: order.effective_city ?? '',
    tanggal_acara: '',
    jam_acara: '',
    lokasi: order.effective_city ?? '',
    link_bayar: order.payment_link_url ?? '',
    link_tiket: buildParticipantTicketUrl(order.order_id, context.url.origin, order.source),
  })

  const sent = await sendWhatsAppMessage(context.env, device.token, targetPhone, rendered, {
    typing: true,
    duration: 2,
    connectOnly: false,
    url: mediaUrl ?? undefined,
  })

  const inserted = await context.db.insertRow<JobRow>(
    'customer_wa_jobs',
    {
      order_id: order.order_id,
      rule_id: null,
      product_id: product.id,
      trigger_type: 'manual_gateway',
      sequence_key: `manual:${context.now.getTime()}`,
      target_phone: targetPhone,
      fonnte_device_id: device.deviceId,
      scheduled_at: context.now.toISOString(),
      status: sent.sent ? 'sent' : 'failed',
      fonnte_message_id: sent.sent ? sent.messageId : null,
      attempts: 1,
      max_attempts: 1,
      last_error: sent.sent ? null : sent.error,
      rendered_preview: rendered.slice(0, 1000),
      sent_at: sent.sent ? context.now.toISOString() : null,
      created_by: actor.id,
    },
    JOB_FIELDS,
  )

  return ok({
    job: inserted,
    sent: sent.sent,
    error: sent.sent ? null : sent.error,
    device_name: device.name,
  })
}

export async function getOrderCustomerWaHistory(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.order')
  const access = await productAccess(context, actor)
  const orderId = (context.params['orderId'] ?? '').trim()
  if (!orderId || orderId.length > 64) throw new ApiFailure('ORDER_NOT_FOUND')

  const [order] = await context.db.selectRows<Pick<OrderRow, 'order_id' | 'product_code' | 'advertiser_code'>>(
    'orders',
    { order_id: `eq.${orderId}` },
    'order_id,product_code,advertiser_code',
  )
  if (!order) throw new ApiFailure('ORDER_NOT_FOUND')
  assertOrderAccess(access, order)

  const jobs = await context.db.selectRows<JobRow>(
    'customer_wa_jobs',
    { order_id: `eq.${order.order_id}`, order: 'created_at.desc', limit: '30' },
    JOB_FIELDS,
  )

  const ruleIds = [...new Set(jobs.map((j) => j.rule_id).filter((id): id is string => id !== null))]
  const deviceIds = [...new Set(jobs.map((j) => j.fonnte_device_id).filter((id): id is string => id !== null))]

  const [ruleRows, deviceRows] = await Promise.all([
    ruleIds.length === 0
      ? Promise.resolve([])
      : context.db.selectRows<{ id: string; name: string }>('customer_wa_rules', { id: inFilter(ruleIds) }, 'id,name'),
    deviceIds.length === 0
      ? Promise.resolve([])
      : context.db.selectRows<{ id: string; name: string; phone_number: string | null }>(
          'fonnte_devices',
          { id: inFilter(deviceIds) },
          'id,name,phone_number',
        ),
  ])

  const ruleNameById = new Map(ruleRows.map((r) => [r.id, r.name]))
  const deviceById = new Map(deviceRows.map((d) => [d.id, d]))

  return ok({
    items: jobs.map((row) => ({
      ...row,
      rule_name: row.rule_id ? (ruleNameById.get(row.rule_id) ?? null) : null,
      device_name: row.fonnte_device_id ? (deviceById.get(row.fonnte_device_id)?.name ?? null) : null,
      device_phone: row.fonnte_device_id ? (deviceById.get(row.fonnte_device_id)?.phone_number ?? null) : null,
    })),
  })
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function requireUuidParam(context: RouteContext, key: string): string {
  const id = (context.params[key] ?? '').trim()
  if (!UUID_PATTERN.test(id)) throw new ApiFailure('NOT_FOUND')
  return id
}

function validateRulePayload(body: Record<string, unknown>, partial: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {}

  if (!partial || body['event_type_code'] !== undefined) {
    const code = normalizeCode(readString(body, 'event_type_code') ?? '') ?? ''
    if (!/^[A-Z0-9]{1,10}$/.test(code)) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Kode jenis acara tidak valid.')
    }
    out['event_type_code'] = code
  }

  if (!partial || body['name'] !== undefined) {
    const name = (readString(body, 'name') ?? '').trim()
    if (!name || name.length > 120) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Nama aturan wajib diisi (maks 120 karakter).')
    }
    out['name'] = name
  }

  if (!partial || body['trigger_type'] !== undefined) {
    const trigger = readString(body, 'trigger_type')
    if (!isCustomerWaTriggerType(trigger)) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Jenis pemicu (trigger) tidak valid.')
    }
    out['trigger_type'] = trigger
  }

  if (body['is_active'] !== undefined) {
    if (typeof body['is_active'] !== 'boolean') throw new ApiFailure('INVALID_ARGUMENT')
    out['is_active'] = body['is_active']
  } else if (!partial) {
    out['is_active'] = true
  }

  if (body['priority'] !== undefined) {
    const priority = Number(body['priority'])
    if (!Number.isInteger(priority) || priority < 0 || priority > 10000) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Prioritas harus bilangan bulat 0-10000.')
    }
    out['priority'] = priority
  }

  if (body['offset_minutes'] !== undefined) {
    const mins = Number(body['offset_minutes'])
    if (!Number.isInteger(mins) || mins < 0 || mins > 10080) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Jeda menit harus antara 0 sampai 10080.')
    }
    out['offset_minutes'] = mins
  }

  if (body['offset_days'] !== undefined) {
    const days = Number(body['offset_days'])
    if (!Number.isInteger(days) || days < -30 || days > 30) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Offset hari harus antara -30 sampai +30.')
    }
    out['offset_days'] = days
  }

  if (body['send_time_wib'] !== undefined) {
    const raw = body['send_time_wib']
    if (raw === null || raw === '') {
      out['send_time_wib'] = null
    } else if (typeof raw === 'string' && TIME_PATTERN.test(raw.trim())) {
      const m = TIME_PATTERN.exec(raw.trim())!
      out['send_time_wib'] = `${m[1]!.padStart(2, '0')}:${m[2]}:00`
    } else {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Jam kirim WIB harus berformat HH:MM (contoh 09:00).')
    }
  }

  if (body['respect_quiet_hours'] !== undefined) {
    if (typeof body['respect_quiet_hours'] !== 'boolean') throw new ApiFailure('INVALID_ARGUMENT')
    out['respect_quiet_hours'] = body['respect_quiet_hours']
  }

  if (body['allowed_providers'] !== undefined) {
    if (!Array.isArray(body['allowed_providers']) || body['allowed_providers'].length === 0) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Pilih minimal 1 sumber platform order.')
    }
    const providers = [...new Set(body['allowed_providers'])]
    if (!providers.every((p) => isCustomerWaProvider(p))) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Sumber platform tidak valid.')
    }
    out['allowed_providers'] = providers
  }

  if (body['attendance_filter'] !== undefined) {
    if (!isCustomerWaAttendanceFilter(body['attendance_filter'])) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Filter presensi tidak valid.')
    }
    out['attendance_filter'] = body['attendance_filter']
  }

  if (!partial || body['message_template'] !== undefined) {
    const template = (readString(body, 'message_template') ?? '').trim()
    const check = validateCustomerWaTemplate(template)
    if (!check.ok) throw new ApiFailure('INVALID_ARGUMENT', undefined, check.message)
    out['message_template'] = template
  }

  if (body['media_url'] !== undefined) {
    out['media_url'] = readOptionalMediaUrl(body['media_url'])
  }

  return out
}

function readOptionalMediaUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new ApiFailure('INVALID_ARGUMENT')
  const trimmed = raw.trim()
  if (trimmed === '') return null
  if (trimmed.length > 2048 || !HTTPS_URL_PATTERN.test(trimmed)) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'URL lampiran media harus diawali https:// tanpa spasi.')
  }
  return trimmed
}

function inFilter(values: string[]): string {
  const quoted = values.map((v) => `"${v.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`)
  return `in.(${quoted.join(',')})`
}

export { formatEventDateId, formatEventTimeWib }
