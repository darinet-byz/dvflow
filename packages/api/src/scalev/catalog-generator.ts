import {
  CATEGORY_DEFAULT_EVENT_TYPE_CODE,
  buildCanonicalVariantCode,
  normalizeBatch,
  normalizeCode,
  type ProductConfigSet,
  type ScalevSourceOrigin,
  type ScalevTopology,
} from '@dvflow/shared'
import { ApiFailure } from '../http/errors'
import { DbError } from '../db/types'
import { ok, readJsonObject, readString } from '../http/response'
import { decrypt } from '../integrations/crypto'
import {
  assertProductAccess,
  productAccess,
  requireAnyPermission,
  type ProductAccess,
} from '../permissions'
import type { RouteContext } from '../router'
import { sendWhatsAppMessage } from '../wa-bot/fonnte'
import { loadProductConfig } from '../webhooks/handlers'
import {
  createScalevPage,
  createScalevProduct,
  type ScalevProductSummary,
} from './client'

/**
 * Pipeline Auto-Create Katalog Scalev & Manajemen 2 Output (A112).
 *
 * Mendukung dua topologi sekaligus:
 *   - `multi_variant`: 1 Produk Scalev x N Varian (default multi-advertiser)
 *   - `single_variant`: 1 Produk Scalev x 1 Varian (produk mandiri advertiser)
 *
 * Penamaan kode DVFlow Format 1 (`[PRODUCT][ADV][TYPE][BATCH] - [SESSION] - [CITY]`)
 * diterapkan pada level VARIAN dan wajib lolos Hard Guard round-trip `parseProductRaw()`.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100
const MAX_GENERATE_SLOTS = 20

type ConnectionRow = {
  id: string
  name: string
  slug: string
  active: boolean
  api_key_encrypted: string | null
  storefront_key_encrypted: string | null
  store_id: string | null
  store_unique_id: string | null
  store_domain: string | null
  co_base_domain: string | null
  last_synced_at: string | null
}

type CoTemplateRow = {
  id: string
  product_id: string
  event_type_code: string
  scalev_connection_id: string
  name: string
  default_price: number | string
  html_template: string
  active: boolean
}

type MappingRow = {
  id: string
  scalev_connection_id: string
  event_calendar_id: string | null
  product_code: string
  advertiser_code: string
  event_type_code: string
  batch: string
  session_code: string
  city: string
  variant_code: string
  scalev_product_id: string | null
  scalev_product_name: string
  scalev_variant_id: string | null
  variant_unique_id: string
  price: number | string
  scalev_page_id: string | null
  co_page_url: string | null
  source_origin: ScalevSourceOrigin
  active: boolean
  last_synced_at: string | null
  created_at: string
  updated_at: string
}

type CalendarEventRow = {
  id: string
  product_code: string
  category: 'Seminar' | 'Webinar' | 'Workshop'
  event_date: string
  start_time: string
  location: string
  city: string | null
  batch: string | null
  session_code: string | null
  event_type_code: string | null
  price: number | string | null
  quota: number | null
  publish_status: string
  limited_label: string | null
}

type CatalogBatchRow = {
  id: string
  source: string
  ai_draft_id: string | null
  wa_group_id: string | null
  scalev_connection_id: string
  product_code: string
  topology: ScalevTopology
  total_jobs: number
  completed_jobs: number
  failed_jobs: number
  status: string
  notified_at: string | null
  created_at: string
}

export type CatalogJobPayload = {
  product_code: string
  product_name: string
  scalev_product_name: string
  event_type_code: string
  batch: string
  session_code: string
  city: string
  price: number
  create_co_page: boolean
  co_template_html: string | null
  variants: Array<{
    advertiser_code: string
    advertiser_name: string
    variant_code: string
    price: number
  }>
}

type CatalogJobRow = {
  id: string
  batch_id: string
  scalev_connection_id: string
  event_calendar_id: string | null
  topology: ScalevTopology
  idempotency_key: string
  payload: CatalogJobPayload
  status: string
  attempts: number
  max_attempts: number
  next_retry_at: string
  last_error: string | null
  result: unknown
  created_at: string
}

type MarkJobResult = {
  found: boolean
  batch_id?: string
  batch_status?: string
  batch_finished?: boolean
  total_jobs?: number
  completed_jobs?: number
  failed_jobs?: number
  wa_group_id?: string | null
  notified_at?: string | null
}

const MAPPING_COLUMNS =
  'id,scalev_connection_id,event_calendar_id,product_code,advertiser_code,event_type_code,batch,session_code,city,variant_code,scalev_product_id,scalev_product_name,scalev_variant_id,variant_unique_id,price,scalev_page_id,co_page_url,source_origin,active,last_synced_at,created_at,updated_at'

const CONNECTION_COLUMNS =
  'id,name,slug,active,api_key_encrypted,storefront_key_encrypted,store_id,store_unique_id,store_domain,co_base_domain,last_synced_at'

const CALENDAR_COLUMNS =
  'id,product_code,category,event_date,start_time,location,city,batch,session_code,event_type_code,price,quota,publish_status,limited_label'

// ---------------------------------------------------------------------------
// 1. GET /api/scalev/catalog — daftar varian (6 variabel + 2 Output + opsi)
// ---------------------------------------------------------------------------

export async function listScalevCatalog(context: RouteContext): Promise<Response> {
  const actor = await requireAnyPermission(context, [
    'operasional.generator',
    'config.integrasi',
    'operasional.event_calendar',
  ])
  const access = await productAccess(context, actor)

  const params = context.url.searchParams
  const productFilterParam = normalizeCode(params.get('product_code') ?? '') ?? ''
  const batchFilterParam = (params.get('batch') ?? '').trim()
  const sessionFilterParam = normalizeCode(params.get('session_code') ?? '') ?? ''
  const cityFilterParam = (params.get('city') ?? '').trim().toLowerCase()
  const eventTypeFilterParam = normalizeCode(params.get('event_type_code') ?? '') ?? ''
  const advertiserFilterParam = normalizeCode(params.get('advertiser_code') ?? '') ?? ''
  const originFilterParam = (params.get('source_origin') ?? '').trim()
  const activeParam = (params.get('active') ?? 'true').trim()
  const searchParam = (params.get('search') ?? '').trim().toLowerCase()

  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)
  const rawPageSize = Number.parseInt(params.get('page_size') ?? String(DEFAULT_PAGE_SIZE), 10)
  const pageSize = rawPageSize === 100 ? 100 : Math.min(MAX_PAGE_SIZE, Math.max(10, rawPageSize || DEFAULT_PAGE_SIZE))

  if (productFilterParam !== '' && !access.all && !access.codes.includes(productFilterParam)) {
    throw new ApiFailure('FORBIDDEN_PRODUCT_ACCESS')
  }

  const [allMappings, connections, config, calendarRows, batches, jobs] = await Promise.all([
    context.db.selectRows<MappingRow>(
      'scalev_variant_mappings',
      { order: 'updated_at.desc,created_at.desc', limit: '2000' },
      MAPPING_COLUMNS,
    ),
    context.db.selectRows<ConnectionRow>(
      'scalev_connections',
      { order: 'created_at.asc,id.asc', limit: '200' },
      CONNECTION_COLUMNS,
    ),
    loadProductConfig(context.db),
    context.db.selectRows<CalendarEventRow>(
      'event_calendar',
      { order: 'event_date.desc,start_time.asc', limit: '500' },
      CALENDAR_COLUMNS,
    ),
    context.db.selectRows<CatalogBatchRow>(
      'scalev_catalog_batches',
      { order: 'created_at.desc', limit: '20' },
      'id,source,ai_draft_id,wa_group_id,scalev_connection_id,product_code,topology,total_jobs,completed_jobs,failed_jobs,status,notified_at,created_at',
    ),
    context.db.selectRows<CatalogJobRow>(
      'scalev_catalog_jobs',
      { status: 'in.(queued,processing,failed)', order: 'created_at.desc', limit: '30' },
      'id,batch_id,scalev_connection_id,event_calendar_id,topology,idempotency_key,payload,status,attempts,max_attempts,next_retry_at,last_error,result,created_at',
    ),
  ])

  // Dekripsi hanya Storefront Publishable Key (`sfpk_...`) untuk Output 2 Embed Code;
  // `api_key_encrypted` (`sk_...`) dan `webhook_secret` TIDAK PERNAH dikirim ke browser.
  const storefrontKeyByConn = new Map<string, string | null>()
  for (const conn of connections) {
    if (conn.storefront_key_encrypted && context.env.INTEGRATION_ENCRYPTION_KEY) {
      try {
        storefrontKeyByConn.set(conn.id, await decrypt(conn.storefront_key_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY))
      } catch {
        storefrontKeyByConn.set(conn.id, null)
      }
    } else {
      storefrontKeyByConn.set(conn.id, null)
    }
  }

  const connMap = new Map(connections.map((c) => [c.id, c]))
  const eventMap = new Map(calendarRows.map((e) => [e.id, e]))
  const productNameMap = new Map(config.products.map((p) => [normalizeCode(p.code) ?? p.code, p.name]))
  const advertiserNameMap = new Map(config.advertisers.map((a) => [normalizeCode(a.code) ?? a.code, a.name]))

  // Scope wajib: produk + advertiser (Advertiser hanya melihat varian miliknya sendiri).
  const scopedMappings = allMappings.filter((row) => isRowInScope(row, access))

  const batchesSet = new Set<string>()
  const citiesSet = new Set<string>()
  for (const row of scopedMappings) {
    if (row.batch) batchesSet.add(row.batch)
    if (row.city) citiesSet.add(row.city)
  }

  const filtered = scopedMappings.filter((row) => {
    if (activeParam === 'true' && !row.active) return false
    if (activeParam === 'false' && row.active) return false
    if (productFilterParam !== '' && normalizeCode(row.product_code) !== productFilterParam) return false
    if (batchFilterParam !== '' && normalizeBatch(row.batch) !== normalizeBatch(batchFilterParam)) return false
    if (sessionFilterParam !== '' && normalizeCode(row.session_code) !== sessionFilterParam) return false
    if (cityFilterParam !== '' && row.city.toLowerCase() !== cityFilterParam) return false
    if (eventTypeFilterParam !== '' && normalizeCode(row.event_type_code) !== eventTypeFilterParam) return false
    if (advertiserFilterParam !== '' && normalizeCode(row.advertiser_code) !== advertiserFilterParam) return false
    if (originFilterParam !== '' && row.source_origin !== originFilterParam) return false
    if (searchParam !== '') {
      const hay = [
        row.variant_code,
        row.scalev_product_name,
        row.variant_unique_id,
        row.city,
        row.batch,
        row.advertiser_code,
        advertiserNameMap.get(normalizeCode(row.advertiser_code) ?? '') ?? '',
      ].join(' ').toLowerCase()
      if (!hay.includes(searchParam)) return false
    }
    return true
  })

  const total = filtered.length
  const start = (page - 1) * pageSize
  const paged = filtered.slice(start, start + pageSize).map((row) => {
    const conn = connMap.get(row.scalev_connection_id)
    const ev = row.event_calendar_id ? eventMap.get(row.event_calendar_id) : undefined
    return {
      ...row,
      price: Number(row.price ?? 0),
      product_name: productNameMap.get(normalizeCode(row.product_code) ?? '') ?? row.product_code,
      advertiser_name: advertiserNameMap.get(normalizeCode(row.advertiser_code) ?? '') ?? row.advertiser_code,
      connection_name: conn?.name ?? 'Scalev',
      connection_slug: conn?.slug ?? '',
      store_id: conn?.store_id ?? null,
      storefront_key: storefrontKeyByConn.get(row.scalev_connection_id) ?? null,
      event_date: ev?.event_date ?? null,
      start_time: ev?.start_time ? ev.start_time.slice(0, 5) : null,
      location: ev?.location ?? null,
      publish_status: ev?.publish_status ?? null,
      limited_label: ev?.limited_label ?? null,
    }
  })

  const scopedProducts = config.products.filter((p) => {
    const code = normalizeCode(p.code) ?? ''
    return p.active && (access.all || access.codes.includes(code))
  })
  const scopedAdvertisers = config.advertisers.filter((a) => {
    if (!a.active) return false
    if (access.advertiserCode !== null) return normalizeCode(a.code) === access.advertiserCode
    return true
  })
  const scopedCalendar = calendarRows.filter((ev) => {
    const code = normalizeCode(ev.product_code) ?? ''
    if (!access.all && !access.codes.includes(code)) return false
    if (productFilterParam !== '' && code !== productFilterParam) return false
    return true
  })
  const scopedBatches = batches.filter((b) => access.all || access.codes.includes(normalizeCode(b.product_code) ?? ''))
  const scopedBatchIds = new Set(scopedBatches.map((b) => b.id))
  const scopedJobs = jobs
    .filter((j) => scopedBatchIds.has(j.batch_id) || access.all)
    .map((j) => ({
      id: j.id,
      batch_id: j.batch_id,
      topology: j.topology,
      status: j.status,
      attempts: j.attempts,
      max_attempts: j.max_attempts,
      last_error: j.last_error,
      product_code: j.payload?.product_code ?? '',
      scalev_product_name: j.payload?.scalev_product_name ?? '',
      variant_count: Array.isArray(j.payload?.variants) ? j.payload.variants.length : 0,
      created_at: j.created_at,
    }))

  return ok({
    rows: paged,
    total,
    page,
    page_size: pageSize,
    is_advertiser_scoped: access.advertiserCode !== null,
    scoped_advertiser_code: access.advertiserCode,
    batches: scopedBatches,
    pending_jobs: scopedJobs,
    options: {
      connections: connections.map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        active: c.active,
        store_id: c.store_id,
        has_api_key: Boolean(c.api_key_encrypted),
        has_storefront_key: Boolean(c.storefront_key_encrypted),
        co_base_domain: c.co_base_domain,
        last_synced_at: c.last_synced_at,
      })),
      products: scopedProducts.map((p) => ({ code: p.code, name: p.name })),
      advertisers: scopedAdvertisers.map((a) => ({ code: a.code, name: a.name })),
      sessions: config.sessions.filter((s) => s.active).map((s) => ({ code: s.code, name: s.name })),
      event_types: config.eventTypes.filter((e) => e.active).map((e) => ({ code: e.code, name: e.name })),
      batches: Array.from(batchesSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true })),
      cities: Array.from(citiesSet).sort((a, b) => a.localeCompare(b, 'id')),
      calendar_events: scopedCalendar.slice(0, 150).map((ev) => ({
        ...ev,
        price: ev.price === null ? null : Number(ev.price),
      })),
    },
  })
}

// ---------------------------------------------------------------------------
// 2. POST /api/scalev/catalog/generate — Generate dari Kalender / Manual
// ---------------------------------------------------------------------------

export async function generateScalevCatalog(context: RouteContext): Promise<Response> {
  const actor = await requireAnyPermission(context, [
    'config.integrasi',
    'action.manage_event_calendar',
    'operasional.generator',
  ])
  const access = await productAccess(context, actor)
  const body = await readJsonObject(context.request)

  const connectionId = (readString(body, 'scalev_connection_id') ?? '').trim()
  if (!UUID_PATTERN.test(connectionId)) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Pilih koneksi toko Scalev terlebih dahulu.')
  }
  const topologyRaw = (readString(body, 'topology') ?? 'multi_variant').trim()
  if (topologyRaw !== 'multi_variant' && topologyRaw !== 'single_variant') {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Mode pembuatan produk harus multi_variant atau single_variant.')
  }
  const topology: ScalevTopology = topologyRaw

  const [conn] = await context.db.selectRows<ConnectionRow>(
    'scalev_connections',
    { id: `eq.${connectionId}` },
    CONNECTION_COLUMNS,
  )
  if (!conn || !conn.active) {
    throw new ApiFailure('NOT_FOUND', undefined, 'Koneksi toko Scalev tidak ditemukan atau nonaktif.')
  }

  const runNow = body['run_now'] !== false
  if (runNow && (!conn.api_key_encrypted || !conn.store_id)) {
    throw new ApiFailure(
      'INVALID_ARGUMENT',
      undefined,
      'API Key (sk_...) dan Store ID toko Scalev belum diisi. Lengkapi dulu di menu Integrasi & API.',
    )
  }

  const rawAdvCodes = Array.isArray(body['advertiser_codes'])
    ? body['advertiser_codes'].map((v) => normalizeCode(String(v ?? ''))).filter((v): v is string => v !== null)
    : []
  let advertiserCodes = Array.from(new Set(rawAdvCodes))
  if (access.advertiserCode !== null) {
    // Akun Advertiser hanya boleh membuat varian untuk kode pengiklannya sendiri.
    advertiserCodes = [access.advertiserCode]
  }
  if (advertiserCodes.length === 0) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Pilih minimal 1 pengiklan (advertiser).')
  }

  const config = await loadProductConfig(context.db)
  const advertiserMap = new Map(config.advertisers.map((a) => [normalizeCode(a.code) ?? a.code, a]))
  const productMap = new Map(config.products.map((p) => [normalizeCode(p.code) ?? p.code, p]))

  const resolvedAdvs = advertiserCodes.map((code) => {
    const found = advertiserMap.get(code)
    if (!found) throw new ApiFailure('INVALID_ARGUMENT', undefined, `Kode pengiklan "${code}" tidak dikenal.`)
    return { code: found.code, name: found.name }
  })

  const createCoPage = body['create_co_page'] !== false
  const defaultPrice = parseOptionalNonNegNumber(body['price']) ?? 0
  const defaultBatch = (readString(body, 'batch') ?? '').trim()
  const defaultSession = (readString(body, 'session_code') ?? '').trim().toUpperCase()
  const defaultEventType = (readString(body, 'event_type_code') ?? '').trim().toUpperCase()
  const defaultCity = (readString(body, 'city') ?? '').trim()

  type SlotInput = {
    eventCalendarId: string | null
    productCode: string
    eventTypeCode: string
    batch: string
    sessionCode: string
    city: string
    price: number
    title: string
  }

  const slots: SlotInput[] = []
  const calendarIds = Array.isArray(body['event_calendar_ids'])
    ? body['event_calendar_ids'].map((v) => String(v ?? '').trim()).filter((v) => UUID_PATTERN.test(v))
    : []

  if (calendarIds.length > 0) {
    if (calendarIds.length > MAX_GENERATE_SLOTS) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, `Maksimal ${MAX_GENERATE_SLOTS} jadwal per batch pembuatan.`)
    }
    const events = await context.db.selectRows<CalendarEventRow>(
      'event_calendar',
      { id: inFilter(calendarIds) },
      CALENDAR_COLUMNS,
    )
    if (events.length === 0) {
      throw new ApiFailure('NOT_FOUND', undefined, 'Jadwal kalender tidak ditemukan.')
    }
    for (const ev of events) {
      assertProductAccess(access, ev.product_code)
      const eventTypeCode = ((ev.event_type_code ?? defaultEventType) || CATEGORY_DEFAULT_EVENT_TYPE_CODE[ev.category]).toUpperCase()
      const batch = (ev.batch ?? defaultBatch).trim()
      const sessionCode = (ev.session_code ?? defaultSession).trim().toUpperCase()
      const city = (ev.city ?? (ev.category === 'Webinar' ? 'Zoom' : defaultCity) ?? '').trim()
      const price = ev.price !== null && ev.price !== undefined ? Number(ev.price) : defaultPrice
      if (!batch || !sessionCode || !city) {
        throw new ApiFailure(
          'INVALID_ARGUMENT',
          undefined,
          `Jadwal ${ev.product_code} (${ev.event_date}) belum lengkap: Batch, Sesi, dan Kota/Zoom wajib terisi.`,
        )
      }
      const productName = productMap.get(normalizeCode(ev.product_code) ?? '')?.name ?? ev.product_code
      slots.push({
        eventCalendarId: ev.id,
        productCode: ev.product_code,
        eventTypeCode,
        batch: normalizeBatch(batch),
        sessionCode,
        city,
        price,
        title: `${productName} - ${sessionCode} - ${city} (Batch ${normalizeBatch(batch)})`,
      })
    }
  } else {
    const productCode = normalizeCode(readString(body, 'product_code') ?? '') ?? ''
    if (!productCode) throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Produk wajib dipilih.')
    assertProductAccess(access, productCode)
    const product = productMap.get(productCode)
    if (!product) throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Produk tidak ditemukan di konfigurasi.')
    if (!defaultEventType || !defaultBatch || !defaultSession || !defaultCity) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Produk, Jenis Acara, Batch, Sesi, dan Kota/Zoom wajib diisi.')
    }
    const customTitle = (readString(body, 'title') ?? '').trim()
    slots.push({
      eventCalendarId: null,
      productCode: product.code,
      eventTypeCode: defaultEventType,
      batch: normalizeBatch(defaultBatch),
      sessionCode: defaultSession,
      city: defaultCity,
      price: defaultPrice,
      title: customTitle || `${product.name} - ${defaultSession} - ${defaultCity} (Batch ${normalizeBatch(defaultBatch)})`,
    })
  }

  const coTemplates = await context.db.selectRows<CoTemplateRow>(
    'scalev_co_templates',
    { scalev_connection_id: `eq.${conn.id}`, active: 'is.true' },
    'id,product_id,event_type_code,scalev_connection_id,name,default_price,html_template,active',
  )
  const productIdByCode = new Map(
    (await context.db.selectRows<{ id: string; code: string }>('products', {}, 'id,code'))
      .map((p) => [normalizeCode(p.code) ?? p.code, p.id]),
  )

  const jobPayloads: Array<{
    eventCalendarId: string | null
    idempotencyKey: string
    payload: CatalogJobPayload
  }> = []

  for (const slot of slots) {
    const product = productMap.get(normalizeCode(slot.productCode) ?? '')
    const productName = product?.name ?? slot.productCode
    const productId = productIdByCode.get(normalizeCode(slot.productCode) ?? '')
    const template = coTemplates.find(
      (t) => t.product_id === productId && normalizeCode(t.event_type_code) === normalizeCode(slot.eventTypeCode),
    )
    const effectivePrice = slot.price > 0 ? slot.price : Number(template?.default_price ?? 0)

    const validatedVariants = resolvedAdvs.map((adv) => {
      const check = buildCanonicalVariantCode(
        {
          productCode: slot.productCode,
          advertiserCode: adv.code,
          typeCode: slot.eventTypeCode,
          batch: slot.batch,
          sessionCode: slot.sessionCode,
          city: slot.city,
        },
        config,
      )
      if (!check.ok) {
        throw new ApiFailure('INVALID_ARGUMENT', undefined, check.detail)
      }
      return {
        advertiser_code: adv.code,
        advertiser_name: adv.name,
        variant_code: check.variantCode,
        price: effectivePrice,
      }
    })

    if (topology === 'multi_variant') {
      const advKey = validatedVariants.map((v) => v.advertiser_code).sort().join(',')
      jobPayloads.push({
        eventCalendarId: slot.eventCalendarId,
        idempotencyKey: buildIdempotencyKey(conn.id, topology, slot, advKey),
        payload: {
          product_code: slot.productCode,
          product_name: productName,
          scalev_product_name: slot.title.slice(0, 200),
          event_type_code: slot.eventTypeCode,
          batch: slot.batch,
          session_code: slot.sessionCode,
          city: slot.city,
          price: effectivePrice,
          create_co_page: createCoPage && Boolean(template || conn.co_base_domain),
          co_template_html: template?.html_template ?? null,
          variants: validatedVariants,
        },
      })
    } else {
      // single_variant: 1 Produk Scalev x 1 Varian per Advertiser
      for (const variant of validatedVariants) {
        jobPayloads.push({
          eventCalendarId: slot.eventCalendarId,
          idempotencyKey: buildIdempotencyKey(conn.id, topology, slot, variant.advertiser_code),
          payload: {
            product_code: slot.productCode,
            product_name: productName,
            scalev_product_name: `${slot.title} [${variant.advertiser_code}]`.slice(0, 200),
            event_type_code: slot.eventTypeCode,
            batch: slot.batch,
            session_code: slot.sessionCode,
            city: slot.city,
            price: effectivePrice,
            create_co_page: createCoPage && Boolean(template || conn.co_base_domain),
            co_template_html: template?.html_template ?? null,
            variants: [variant],
          },
        })
      }
    }
  }

  const primaryProductCode = slots[0]?.productCode ?? ''
  const batch = await context.db.insertRow<CatalogBatchRow>(
    'scalev_catalog_batches',
    {
      source: 'manual',
      scalev_connection_id: conn.id,
      product_code: primaryProductCode,
      topology,
      total_jobs: jobPayloads.length,
      status: 'queued',
      created_by: actor.id,
    },
    'id,source,ai_draft_id,wa_group_id,scalev_connection_id,product_code,topology,total_jobs,completed_jobs,failed_jobs,status,notified_at,created_at',
  )

  let queuedJobs = 0
  let skippedExisting = 0
  for (const job of jobPayloads) {
    const existing = await context.db.selectRows<{ id: string }>(
      'scalev_catalog_jobs',
      { idempotency_key: `eq.${job.idempotencyKey}` },
      'id',
    )
    if (existing.length > 0) {
      skippedExisting += 1
      continue
    }
    await context.db.insertRow(
      'scalev_catalog_jobs',
      {
        batch_id: batch.id,
        scalev_connection_id: conn.id,
        event_calendar_id: job.eventCalendarId,
        topology,
        idempotency_key: job.idempotencyKey,
        payload: job.payload,
        status: 'queued',
      },
      'id',
    )
    queuedJobs += 1
  }

  if (queuedJobs === 0) {
    await context.db.updateRows('scalev_catalog_batches', { id: `eq.${batch.id}` }, { total_jobs: 0, status: 'done' })
    return ok({
      batch_id: batch.id,
      queued_jobs: 0,
      skipped_existing: skippedExisting,
      processed_now: null,
      message: 'Semua kombinasi produk/varian yang dipilih sudah pernah diantrekan sebelumnya.',
    })
  }

  await context.db.updateRows('scalev_catalog_batches', { id: `eq.${batch.id}` }, { total_jobs: queuedJobs })

  let processedNow: { claimed: number; done: number; failed: number; requeued: number; variants_saved: number } | null = null
  if (runNow && queuedJobs <= 5) {
    processedNow = await runCatalogJobsBatch(context, Math.min(5, queuedJobs))
  }

  return ok(
    {
      batch_id: batch.id,
      queued_jobs: queuedJobs,
      skipped_existing: skippedExisting,
      processed_now: processedNow,
    },
    { status: 201 },
  )
}

// ---------------------------------------------------------------------------
// 3. PATCH /api/scalev/catalog/:id — Arsip / aktifkan / ubah URL CO Page manual
// ---------------------------------------------------------------------------

export async function updateScalevCatalogMapping(context: RouteContext): Promise<Response> {
  const actor = await requireAnyPermission(context, [
    'config.integrasi',
    'action.manage_event_calendar',
    'operasional.generator',
  ])
  const access = await productAccess(context, actor)
  const id = (context.params['id'] ?? '').trim()
  if (!UUID_PATTERN.test(id)) throw new ApiFailure('RESOURCE_NOT_FOUND')

  const [existing] = await context.db.selectRows<MappingRow>(
    'scalev_variant_mappings',
    { id: `eq.${id}` },
    MAPPING_COLUMNS,
  )
  if (!existing) throw new ApiFailure('RESOURCE_NOT_FOUND')
  assertProductAccess(access, existing.product_code)
  if (access.advertiserCode !== null && normalizeCode(existing.advertiser_code) !== access.advertiserCode) {
    throw new ApiFailure('FORBIDDEN')
  }

  const body = await readJsonObject(context.request)
  const patch: Record<string, unknown> = {}

  if (typeof body['active'] === 'boolean') {
    patch['active'] = body['active']
  }
  if ('co_page_url' in body) {
    const rawUrl = readString(body, 'co_page_url')?.trim() ?? ''
    if (rawUrl === '') {
      patch['co_page_url'] = null
    } else if (!/^https:\/\/[^\s]+$/i.test(rawUrl) || rawUrl.length > 500) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Link CO Page wajib diawali https:// (maks 500 karakter).')
    } else {
      patch['co_page_url'] = rawUrl
    }
  }
  if ('price' in body && body['price'] !== undefined) {
    const parsedPrice = parseOptionalNonNegNumber(body['price'])
    if (parsedPrice === null) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Harga harus angka >= 0.')
    }
    patch['price'] = parsedPrice
  }

  if (Object.keys(patch).length === 0) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Tidak ada perubahan yang dikirim.')
  }

  await context.db.updateRows('scalev_variant_mappings', { id: `eq.${id}` }, patch)
  return ok({ id, updated: true })
}

// ---------------------------------------------------------------------------
// 4. POST /api/scalev/catalog/jobs/:id/retry — Ulangi job gagal
// ---------------------------------------------------------------------------

export async function retryScalevCatalogJob(context: RouteContext): Promise<Response> {
  const actor = await requireAnyPermission(context, [
    'config.integrasi',
    'action.manage_event_calendar',
    'operasional.generator',
  ])
  const access = await productAccess(context, actor)
  const id = (context.params['id'] ?? '').trim()
  if (!UUID_PATTERN.test(id)) throw new ApiFailure('RESOURCE_NOT_FOUND')

  const [job] = await context.db.selectRows<CatalogJobRow>(
    'scalev_catalog_jobs',
    { id: `eq.${id}` },
    'id,batch_id,scalev_connection_id,event_calendar_id,topology,idempotency_key,payload,status,attempts,max_attempts,next_retry_at,last_error,result,created_at',
  )
  if (!job) throw new ApiFailure('RESOURCE_NOT_FOUND')
  assertProductAccess(access, job.payload?.product_code)

  if (job.status !== 'failed') {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Hanya job berstatus gagal yang bisa diulang.')
  }

  await context.db.updateRows(
    'scalev_catalog_jobs',
    { id: `eq.${id}` },
    {
      status: 'queued',
      attempts: 0,
      last_error: null,
      next_retry_at: context.now.toISOString(),
    },
  )
  await context.db.updateRows(
    'scalev_catalog_batches',
    { id: `eq.${job.batch_id}` },
    { status: 'queued' },
  )

  return ok({ id, requeued: true })
}

// ---------------------------------------------------------------------------
// 5. POST /api/internal/scalev-catalog/run — Cron Worker Processor
// ---------------------------------------------------------------------------

export async function runScalevCatalogWorker(context: RouteContext): Promise<Response> {
  assertCronSecret(context)
  const limitParam = Number.parseInt(context.url.searchParams.get('limit') ?? '5', 10)
  const limit = Number.isFinite(limitParam) ? Math.min(15, Math.max(1, limitParam)) : 5
  const summary = await runCatalogJobsBatch(context, limit)
  return ok(summary)
}

export async function runCatalogJobsBatch(
  context: RouteContext,
  limit: number,
): Promise<{ claimed: number; done: number; failed: number; requeued: number; variants_saved: number }> {
  const claimed = await context.db.rpc<CatalogJobRow[]>('scalev_catalog_job_claim', {
    p_now: context.now.toISOString(),
    p_limit: limit,
  })
  const jobs = Array.isArray(claimed) ? claimed : []
  if (jobs.length === 0) {
    return { claimed: 0, done: 0, failed: 0, requeued: 0, variants_saved: 0 }
  }

  let done = 0
  let failed = 0
  let requeued = 0
  let variantsSaved = 0

  for (const job of jobs) {
    const outcome = await executeSingleCatalogJob(context, job)
    variantsSaved += outcome.variantsSaved
    if (outcome.status === 'done') done += 1
    else if (outcome.status === 'queued') requeued += 1
    else failed += 1

    const mark = await context.db.rpc<MarkJobResult>('scalev_catalog_job_mark', {
      p_job_id: job.id,
      p_status: outcome.status,
      p_error: outcome.error,
      p_next_retry_at: outcome.nextRetryAt,
      p_result: outcome.result,
    })

    if (mark?.batch_finished && mark.wa_group_id && !mark.notified_at && mark.batch_id) {
      await notifyBatchCompletionToWa(context, mark.batch_id, mark.wa_group_id, mark)
    }
  }

  return { claimed: jobs.length, done, failed, requeued, variants_saved: variantsSaved }
}

async function executeSingleCatalogJob(
  context: RouteContext,
  job: CatalogJobRow,
): Promise<{
  status: 'done' | 'queued' | 'failed'
  error: string | null
  nextRetryAt: string | null
  result: Record<string, unknown> | null
  variantsSaved: number
}> {
  const [conn] = await context.db.selectRows<ConnectionRow>(
    'scalev_connections',
    { id: `eq.${job.scalev_connection_id}` },
    CONNECTION_COLUMNS,
  )
  if (!conn || !conn.active) {
    return { status: 'failed', error: 'Koneksi Scalev tidak ditemukan atau nonaktif.', nextRetryAt: null, result: null, variantsSaved: 0 }
  }
  if (!conn.api_key_encrypted || !conn.store_id) {
    return {
      status: 'failed',
      error: 'API Key (sk_...) atau Store ID Scalev belum diisi di menu Integrasi & API.',
      nextRetryAt: null,
      result: null,
      variantsSaved: 0,
    }
  }

  let apiKey: string
  try {
    apiKey = await decrypt(conn.api_key_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY)
  } catch {
    return { status: 'failed', error: 'API Key Scalev gagal didekripsi. Simpan ulang di Integrasi & API.', nextRetryAt: null, result: null, variantsSaved: 0 }
  }

  const payload = job.payload
  const createRes = await createScalevProduct(context.env, apiKey, conn.store_id, {
    name: payload.scalev_product_name,
    productType: 'digital',
    variants: payload.variants.map((v) => ({
      fullname: v.variant_code,
      name: v.variant_code,
      sku: v.variant_code,
      price: v.price,
    })),
  })

  if (!createRes.ok) {
    if ((createRes.rateLimited || createRes.status === 0 || createRes.status >= 500) && job.attempts < job.max_attempts) {
      const delaySec = createRes.rateLimitReset
        ? Math.max(15, Math.min(300, createRes.rateLimitReset))
        : Math.min(300, 30 * (2 ** Math.max(0, job.attempts - 1)))
      const nextRetryAt = new Date(context.now.getTime() + delaySec * 1000).toISOString()
      return {
        status: 'queued',
        error: createRes.error,
        nextRetryAt,
        result: null,
        variantsSaved: 0,
      }
    }
    return { status: 'failed', error: createRes.error, nextRetryAt: null, result: null, variantsSaved: 0 }
  }

  const createdProduct: ScalevProductSummary = createRes.data
  const origin: ScalevSourceOrigin =
    job.topology === 'single_variant' ? 'dvflow_single_variant' : 'dvflow_multi_variant'

  let savedCount = 0
  const pageErrors: string[] = []

  for (let index = 0; index < payload.variants.length; index += 1) {
    const requested = payload.variants[index]!
    const returned =
      createdProduct.variants.find(
        (v) => (v.sku ?? '').trim().toLowerCase() === requested.variant_code.toLowerCase(),
      )
      ?? createdProduct.variants[index]

    const variantUniqueId = returned?.unique_id ?? returned?.id
    if (!variantUniqueId) continue

    let scalevPageId: string | null = null
    let coPageUrl: string | null = null

    if (payload.create_co_page && (returned?.id || variantUniqueId)) {
      const slug = buildCoPageSlug(requested.variant_code, variantUniqueId)
      const htmlDoc = buildDefaultCoHtml(payload.scalev_product_name, requested.variant_code, payload.co_template_html)
      const pageRes = await createScalevPage(context.env, apiKey, {
        name: requested.variant_code,
        slug,
        storeId: conn.store_id,
        variantIds: [returned?.id ?? variantUniqueId],
        htmlDocument: htmlDoc,
        coBaseDomain: conn.co_base_domain,
      })
      if (pageRes.ok) {
        scalevPageId = pageRes.data.id ?? pageRes.data.unique_id
        coPageUrl = pageRes.data.url
      } else {
        pageErrors.push(`${requested.advertiser_code}: ${pageRes.error}`)
      }
    }

    await saveVariantMapping(context, conn.id, variantUniqueId, {
      scalev_connection_id: conn.id,
      event_calendar_id: job.event_calendar_id,
      product_code: payload.product_code,
      advertiser_code: requested.advertiser_code,
      event_type_code: payload.event_type_code,
      batch: payload.batch,
      session_code: payload.session_code,
      city: payload.city,
      variant_code: requested.variant_code,
      scalev_product_id: createdProduct.id ?? createdProduct.unique_id,
      scalev_product_name: createdProduct.name || payload.scalev_product_name,
      scalev_variant_id: returned?.id ?? null,
      variant_unique_id: variantUniqueId,
      price: requested.price,
      scalev_page_id: scalevPageId,
      co_page_url: coPageUrl,
      source_origin: origin,
      active: true,
      last_synced_at: context.now.toISOString(),
    })
    savedCount += 1
  }

  return {
    status: 'done',
    error: null,
    nextRetryAt: null,
    result: {
      scalev_product_id: createdProduct.id ?? createdProduct.unique_id,
      variants_saved: savedCount,
      page_warnings: pageErrors.length > 0 ? pageErrors : undefined,
    },
    variantsSaved: savedCount,
  }
}

async function notifyBatchCompletionToWa(
  context: RouteContext,
  batchId: string,
  waGroupId: string,
  mark: MarkJobResult,
): Promise<void> {
  const [settings] = await context.db.selectRows<{ fonnte_token_encrypted: string | null }>(
    'wa_bot_settings',
    { id: 'eq.1' },
    'id,fonnte_token_encrypted',
  )
  if (!settings?.fonnte_token_encrypted) return

  let token: string
  try {
    token = await decrypt(settings.fonnte_token_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY)
  } catch {
    return
  }

  const completed = mark.completed_jobs ?? 0
  const failed = mark.failed_jobs ?? 0
  const total = mark.total_jobs ?? completed + failed
  const lines = [
    failed === 0
      ? `✅ *Auto-Create Scalev selesai* (${completed}/${total} produk dibuat).`
      : `⚠ *Auto-Create Scalev selesai sebagian* (${completed} sukses, ${failed} gagal dari ${total}).`,
    'Buka menu *Link & Produk Scalev* di DVFlow untuk copy Link CO Page atau Embed Code.',
  ]
  const res = await sendWhatsAppMessage(context.env, token, waGroupId, lines.join('\n'))
  if (res.sent) {
    await context.db.updateRows(
      'scalev_catalog_batches',
      { id: `eq.${batchId}` },
      { notified_at: context.now.toISOString() },
    )
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isRowInScope(row: MappingRow, access: ProductAccess): boolean {
  const code = normalizeCode(row.product_code) ?? ''
  if (!access.all && !access.codes.includes(code)) return false
  if (access.advertiserCode !== null && normalizeCode(row.advertiser_code) !== access.advertiserCode) return false
  return true
}

function buildIdempotencyKey(
  connectionId: string,
  topology: ScalevTopology,
  slot: {
    eventCalendarId: string | null
    productCode: string
    eventTypeCode: string
    batch: string
    sessionCode: string
    city: string
  },
  advKey: string,
): string {
  return [
    connectionId,
    topology,
    slot.eventCalendarId ?? 'manual',
    slot.productCode.toUpperCase(),
    slot.eventTypeCode.toUpperCase(),
    normalizeBatch(slot.batch),
    slot.sessionCode.toUpperCase(),
    slot.city.trim().toLowerCase(),
    advKey,
  ].join('|')
}

function buildCoPageSlug(variantCode: string, variantUniqueId: string): string {
  const base = variantCode
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  const suffix = variantUniqueId.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toLowerCase() || 'co'
  return `${base || 'event'}-${suffix}`
}

function buildDefaultCoHtml(title: string, variantCode: string, templateHtml: string | null): string {
  if (templateHtml && templateHtml.trim() !== '') {
    return templateHtml
      .replaceAll('{{title}}', title)
      .replaceAll('{{variant_code}}', variantCode)
  }
  const safeTitle = title.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const safeCode = variantCode.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${safeTitle}</title></head><body><main><h1>${safeTitle}</h1><p>${safeCode}</p></main></body></html>`
}

function parseOptionalNonNegNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num) || num < 0) return null
  return Math.round(num * 100) / 100
}

function inFilter(values: string[]): string {
  const quoted = values.map((v) => `"${v.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`)
  return `in.(${quoted.join(',')})`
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

async function saveVariantMapping(
  context: RouteContext,
  connectionId: string,
  variantUniqueId: string,
  row: Record<string, unknown>,
): Promise<void> {
  const existing = await context.db.selectRows<{ id: string }>(
    'scalev_variant_mappings',
    { scalev_connection_id: `eq.${connectionId}`, variant_unique_id: `eq.${variantUniqueId}` },
    'id',
  )
  if (existing.length > 0) {
    await context.db.updateRows(
      'scalev_variant_mappings',
      { id: `eq.${existing[0]!.id}` },
      row,
    )
    return
  }
  try {
    await context.db.insertRow('scalev_variant_mappings', row, 'id')
  } catch (err) {
    if (err instanceof DbError && err.sqlState === '23505') {
      await context.db.updateRows(
        'scalev_variant_mappings',
        { scalev_connection_id: `eq.${connectionId}`, variant_unique_id: `eq.${variantUniqueId}` },
        row,
      )
      return
    }
    throw err
  }
}

export type { ProductConfigSet }
