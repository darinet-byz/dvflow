import {
  CATEGORY_DEFAULT_EVENT_TYPE_CODE,
  buildCanonicalVariantCode,
  normalizeBatch,
  normalizeCode,
} from '@dvflow/shared'
import type { RouteContext } from '../router'
import { loadProductConfig } from '../webhooks/handlers'
import type { CatalogJobPayload } from '../scalev/catalog-generator'
import type { NormalizedAddItem } from './parser'

/**
 * Penghubung asinkron Citta AI -> Antrean Auto-Create Katalog Scalev (A112).
 *
 * Dipisah dari `ai/handlers.ts` agar tetap modular. Seluruh antrean hanya
 * menyisipkan batch + job di database sehingga balasan `//ya` di grup WA
 * tetap selesai < 1 detik; pemanggilan API Scalev dilakukan oleh cron worker
 * `/api/internal/scalev-catalog/run`.
 */

type ActiveScalevConnection = {
  id: string
  name: string
  api_key_encrypted: string | null
  store_id: string | null
  co_base_domain: string | null
}

type CoTemplateRow = {
  id: string
  product_id: string
  event_type_code: string
  scalev_connection_id: string
  default_price: number | string
  html_template: string
  active: boolean
}

type EventCalendarRow = {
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
}

export type ScalevPreviewSummary = {
  connectionName: string
  readyProducts: number
  readyVariants: number
  missingDetail: string | null
}

export type EnqueueFromCittaResult =
  | { enqueued: false; reason: string }
  | { enqueued: true; batchId: string; jobs: number; variants: number; connectionName: string }

/** Hitung estimasi produk & varian Scalev untuk ditampilkan di preview `//add` Citta. */
export async function estimateScalevPreview(
  context: RouteContext,
  productId: string,
  items: NormalizedAddItem[],
  batch: string | null,
  advertiserCodes: string[],
): Promise<ScalevPreviewSummary | null> {
  const conn = await resolveDefaultScalevConnection(context, productId)
  if (!conn) return null

  const validItems = items.filter((item) => item.valid)
  if (validItems.length === 0) return null

  const missing: string[] = []
  if (!batch) missing.push('batch')
  if (advertiserCodes.length === 0) missing.push('pengiklan')
  const itemsWithSession = validItems.filter((item) => Boolean(item.session_code))
  if (itemsWithSession.length === 0) missing.push('kode sesi (mis. S1)')

  if (missing.length > 0) {
    return {
      connectionName: conn.name,
      readyProducts: 0,
      readyVariants: 0,
      missingDetail: `Scalev (${conn.name}): belum otomatis dibuat karena ${missing.join(', ')} belum disebut (bisa di-generate nanti dari menu Link & Produk Scalev).`,
    }
  }

  return {
    connectionName: conn.name,
    readyProducts: itemsWithSession.length,
    readyVariants: itemsWithSession.length * advertiserCodes.length,
    missingDetail: null,
  }
}

/**
 * Antrekan pembuatan produk Scalev (mode default `multi_variant`: 1 Produk x N Varian)
 * tepat setelah `ai_confirm_draft` menyimpan jadwal baru ke `event_calendar`.
 */
export async function enqueueScalevCatalogFromCitta(
  context: RouteContext,
  draft: {
    id: string
    wa_group_id: string
    product_id: string
    product_code: string
    payload: {
      batch?: string | null
      advertiser_codes?: string[]
    }
  },
  createdEventIds: string[],
): Promise<EnqueueFromCittaResult> {
  if (createdEventIds.length === 0) return { enqueued: false, reason: 'NO_EVENTS' }

  const conn = await resolveDefaultScalevConnection(context, draft.product_id)
  if (!conn) return { enqueued: false, reason: 'NO_CONNECTION' }

  const rawAdvs = Array.isArray(draft.payload.advertiser_codes) ? draft.payload.advertiser_codes : []
  const advCodes = Array.from(new Set(rawAdvs.map((c) => normalizeCode(c)).filter((c): c is string => c !== null)))
  if (advCodes.length === 0) return { enqueued: false, reason: 'NO_ADVERTISERS' }

  const [config, events, templates] = await Promise.all([
    loadProductConfig(context.db),
    context.db.selectRows<EventCalendarRow>(
      'event_calendar',
      { id: inFilter(createdEventIds) },
      'id,product_code,category,event_date,start_time,location,city,batch,session_code,event_type_code,price',
    ),
    context.db.selectRows<CoTemplateRow>(
      'scalev_co_templates',
      { scalev_connection_id: `eq.${conn.id}`, product_id: `eq.${draft.product_id}`, active: 'is.true' },
      'id,product_id,event_type_code,scalev_connection_id,default_price,html_template,active',
    ),
  ])

  const product = config.products.find((p) => normalizeCode(p.code) === normalizeCode(draft.product_code))
  const productName = product?.name ?? draft.product_code
  const advMap = new Map(config.advertisers.map((a) => [normalizeCode(a.code) ?? a.code, a]))
  const resolvedAdvs = advCodes
    .map((code) => advMap.get(code))
    .filter((a): a is NonNullable<typeof a> => a !== undefined && a.active)
  if (resolvedAdvs.length === 0) return { enqueued: false, reason: 'NO_ACTIVE_ADVERTISERS' }

  const fallbackBatch = draft.payload.batch && draft.payload.batch !== '?' ? normalizeBatch(draft.payload.batch) : null

  const jobs: Array<{ eventId: string; idempotencyKey: string; payload: CatalogJobPayload }> = []
  let totalVariants = 0

  for (const ev of events) {
    const batch = ev.batch ? normalizeBatch(ev.batch) : fallbackBatch
    const sessionCode = ev.session_code?.trim().toUpperCase() ?? ''
    const eventTypeCode = (ev.event_type_code ?? CATEGORY_DEFAULT_EVENT_TYPE_CODE[ev.category]).toUpperCase()
    const city = (ev.city ?? (ev.category === 'Webinar' ? 'Zoom' : '')).trim()
    if (!batch || !sessionCode || !city) continue

    const template = templates.find((t) => normalizeCode(t.event_type_code) === normalizeCode(eventTypeCode))
    const price = ev.price !== null && ev.price !== undefined
      ? Number(ev.price)
      : Number(template?.default_price ?? 0)

    const variants: CatalogJobPayload['variants'] = []
    let allValid = true
    for (const adv of resolvedAdvs) {
      const check = buildCanonicalVariantCode(
        {
          productCode: ev.product_code,
          advertiserCode: adv.code,
          typeCode: eventTypeCode,
          batch,
          sessionCode,
          city,
        },
        config,
      )
      if (!check.ok) {
        allValid = false
        break
      }
      variants.push({
        advertiser_code: adv.code,
        advertiser_name: adv.name,
        variant_code: check.variantCode,
        price,
      })
    }
    if (!allValid || variants.length === 0) continue

    const advKey = variants.map((v) => v.advertiser_code).sort().join(',')
    const idempotencyKey = [
      conn.id,
      'multi_variant',
      ev.id,
      ev.product_code.toUpperCase(),
      eventTypeCode,
      batch,
      sessionCode,
      city.toLowerCase(),
      advKey,
    ].join('|')

    jobs.push({
      eventId: ev.id,
      idempotencyKey,
      payload: {
        product_code: ev.product_code,
        product_name: productName,
        scalev_product_name: `${productName} - ${sessionCode} - ${city} (Batch ${batch})`.slice(0, 200),
        event_type_code: eventTypeCode,
        batch,
        session_code: sessionCode,
        city,
        price,
        create_co_page: Boolean(template || conn.co_base_domain),
        co_template_html: template?.html_template ?? null,
        variants,
      },
    })
    totalVariants += variants.length
  }

  if (jobs.length === 0) return { enqueued: false, reason: 'INCOMPLETE_SLOTS' }

  const batchRow = await context.db.insertRow<{ id: string }>(
    'scalev_catalog_batches',
    {
      source: 'citta_ai',
      ai_draft_id: draft.id,
      wa_group_id: draft.wa_group_id,
      scalev_connection_id: conn.id,
      product_code: draft.product_code,
      topology: 'multi_variant',
      total_jobs: jobs.length,
      status: 'queued',
    },
    'id',
  )

  for (const job of jobs) {
    const existing = await context.db.selectRows<{ id: string }>(
      'scalev_catalog_jobs',
      { idempotency_key: `eq.${job.idempotencyKey}` },
      'id',
    )
    if (existing.length > 0) continue
    await context.db.insertRow(
      'scalev_catalog_jobs',
      {
        batch_id: batchRow.id,
        scalev_connection_id: conn.id,
        event_calendar_id: job.eventId,
        topology: 'multi_variant',
        idempotency_key: job.idempotencyKey,
        payload: job.payload,
        status: 'queued',
      },
      'id',
    )
  }

  return {
    enqueued: true,
    batchId: batchRow.id,
    jobs: jobs.length,
    variants: totalVariants,
    connectionName: conn.name,
  }
}

async function resolveDefaultScalevConnection(
  context: RouteContext,
  productId: string,
): Promise<ActiveScalevConnection | null> {
  try {
    const [templates, connections] = await Promise.all([
      context.db.selectRows<{ scalev_connection_id: string }>(
        'scalev_co_templates',
        { product_id: `eq.${productId}`, active: 'is.true' },
        'scalev_connection_id',
      ),
      context.db.selectRows<ActiveScalevConnection>(
        'scalev_connections',
        { active: 'is.true', order: 'created_at.asc', limit: '50' },
        'id,name,api_key_encrypted,store_id,co_base_domain',
      ),
    ])
    const ready = connections.filter((c) => Boolean(c.api_key_encrypted) && Boolean(c.store_id))
    if (ready.length === 0) return null
    const preferredIds = new Set(templates.map((t) => t.scalev_connection_id))
    return ready.find((c) => preferredIds.has(c.id)) ?? ready[0] ?? null
  } catch {
    return null
  }
}

function inFilter(values: string[]): string {
  const quoted = values.map((v) => `"${v.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`)
  return `in.(${quoted.join(',')})`
}
