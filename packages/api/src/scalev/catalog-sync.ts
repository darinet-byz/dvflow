import {
  extractScalevVariantDimensions,
  normalizeBatch,
  normalizeCode,
  type ScalevSourceOrigin,
} from '@dvflow/shared'
import { DbError } from '../db/types'
import { ApiFailure } from '../http/errors'
import { ok } from '../http/response'
import { decrypt } from '../integrations/crypto'
import { productAccess, requireAnyPermission } from '../permissions'
import type { RouteContext } from '../router'
import { loadProductConfig } from '../webhooks/handlers'
import { listScalevPages, listScalevProducts, type ScalevPageSummary } from './client'

/**
 * Tombol "Sinkronisasi Produk" (On-Demand) untuk Scalev (A112).
 *
 * Menyatukan produk buatan otomatis DVFlow (1 Produk x N Varian / 1 Produk x 1 Varian)
 * dan produk buatan manual advertiser di dashboard Scalev dalam satu tabel
 * `scalev_variant_mappings` tanpa polling tiap jam.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_SYNC_PAGES = 20

type ConnectionRow = {
  id: string
  name: string
  slug: string
  active: boolean
  api_key_encrypted: string | null
  store_id: string | null
  co_base_domain: string | null
}

type ExistingMappingRow = {
  id: string
  variant_unique_id: string
  source_origin: ScalevSourceOrigin
  co_page_url: string | null
  scalev_page_id: string | null
  event_calendar_id: string | null
}

type CalendarRow = {
  id: string
  product_code: string
  batch: string | null
  session_code: string | null
  event_type_code: string | null
  city: string | null
}

/** POST /api/scalev/connections/:id/sync-products */
export async function syncScalevProducts(context: RouteContext): Promise<Response> {
  const actor = await requireAnyPermission(context, ['config.integrasi', 'operasional.generator'])
  const access = await productAccess(context, actor)

  const connectionId = (context.params['id'] ?? '').trim()
  if (!UUID_PATTERN.test(connectionId)) throw new ApiFailure('NOT_FOUND')

  const [conn] = await context.db.selectRows<ConnectionRow>(
    'scalev_connections',
    { id: `eq.${connectionId}` },
    'id,name,slug,active,api_key_encrypted,store_id,co_base_domain',
  )
  if (!conn || !conn.active) {
    throw new ApiFailure('NOT_FOUND', undefined, 'Koneksi toko Scalev tidak ditemukan atau nonaktif.')
  }
  if (!conn.api_key_encrypted || !conn.store_id) {
    throw new ApiFailure(
      'INVALID_ARGUMENT',
      undefined,
      'API Key (sk_...) dan Store ID toko Scalev belum diisi. Simpan dulu di menu Integrasi & API.',
    )
  }

  let apiKey: string
  try {
    apiKey = await decrypt(conn.api_key_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY)
  } catch {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'API Key Scalev gagal didekripsi. Simpan ulang di Integrasi & API.')
  }

  const [config, existingRows, calendarRows] = await Promise.all([
    loadProductConfig(context.db),
    context.db.selectRows<ExistingMappingRow>(
      'scalev_variant_mappings',
      { scalev_connection_id: `eq.${conn.id}`, limit: '5000' },
      'id,variant_unique_id,source_origin,co_page_url,scalev_page_id,event_calendar_id',
    ),
    context.db.selectRows<CalendarRow>(
      'event_calendar',
      { order: 'event_date.desc', limit: '1000' },
      'id,product_code,batch,session_code,event_type_code,city',
    ),
  ])

  const existingByUid = new Map(existingRows.map((row) => [row.variant_unique_id, row]))

  // Best-effort fetch CO Pages agar varian manual yang sudah punya CO Page di Scalev ikut terhubung.
  const pageByVariantKey = new Map<string, ScalevPageSummary>()
  let pageCursor: string | null = null
  for (let i = 0; i < 5; i += 1) {
    const pagesRes = await listScalevPages(context.env, apiKey, conn.co_base_domain, pageCursor)
    if (!pagesRes.ok) break
    for (const page of pagesRes.data.items) {
      if (!page.url) continue
      for (const uid of page.variant_unique_ids) pageByVariantKey.set(uid, page)
      for (const vid of page.variant_ids) pageByVariantKey.set(vid, page)
    }
    if (!pagesRes.data.hasNext || !pagesRes.data.nextCursor) break
    pageCursor = pagesRes.data.nextCursor
  }

  let scannedProducts = 0
  let scannedVariants = 0
  let created = 0
  let updated = 0
  let skippedScope = 0
  let linkedCalendar = 0
  let unmatched = 0
  const unmatchedSamples: Array<{ product: string; variant: string; reason: string }> = []

  let cursor: string | null = null
  for (let pageIndex = 0; pageIndex < MAX_SYNC_PAGES; pageIndex += 1) {
    const res = await listScalevProducts(context.env, apiKey, conn.store_id, cursor)
    if (!res.ok) {
      if (res.rateLimited) {
        throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Batas API Scalev (429) tercapai saat sinkronisasi. Tunggu sebentar lalu coba lagi.')
      }
      throw new ApiFailure('INVALID_ARGUMENT', undefined, `Gagal membaca katalog Scalev (${res.error}).`)
    }

    for (const product of res.data.items) {
      scannedProducts += 1
      for (const variant of product.variants) {
        scannedVariants += 1
        const variantUid = variant.unique_id ?? variant.id
        if (!variantUid) {
          unmatched += 1
          continue
        }

        const extracted = extractScalevVariantDimensions(variant, product, config)
        if (!extracted.ok) {
          unmatched += 1
          if (unmatchedSamples.length < 10) {
            unmatchedSamples.push({
              product: product.name || '-',
              variant: variant.sku || variant.fullname || variant.name || variantUid,
              reason: extracted.reason,
            })
          }
          continue
        }

        const parsed = extracted.parsed
        const normProduct = normalizeCode(parsed.product_code) ?? ''
        const normAdv = normalizeCode(parsed.advertiser_code) ?? ''
        if (!access.all && !access.codes.includes(normProduct)) {
          skippedScope += 1
          continue
        }
        if (access.advertiserCode !== null && normAdv !== access.advertiserCode) {
          skippedScope += 1
          continue
        }

        const existing = existingByUid.get(variantUid)
        const matchedPage =
          pageByVariantKey.get(variantUid)
          ?? (variant.id ? pageByVariantKey.get(variant.id) : undefined)

        const matchedEventId =
          existing?.event_calendar_id
          ?? findMatchingCalendarEvent(calendarRows, {
            productCode: parsed.product_code,
            batch: parsed.batch,
            sessionCode: parsed.session,
            eventTypeCode: parsed.event_type_code,
            city: parsed.city,
          })
        if (matchedEventId && !existing?.event_calendar_id) linkedCalendar += 1

        const sourceOrigin: ScalevSourceOrigin = existing?.source_origin ?? 'scalev_manual_sync'

        const mappingRow = {
          scalev_connection_id: conn.id,
          event_calendar_id: matchedEventId,
          product_code: parsed.product_code,
          advertiser_code: parsed.advertiser_code,
          event_type_code: parsed.event_type_code,
          batch: normalizeBatch(parsed.batch),
          session_code: parsed.session,
          city: parsed.city,
          variant_code: extracted.variantCode,
          scalev_product_id: product.id ?? product.unique_id,
          scalev_product_name: (product.name || extracted.variantCode).slice(0, 250),
          scalev_variant_id: variant.id,
          variant_unique_id: variantUid,
          price: variant.price,
          scalev_page_id: matchedPage?.id ?? matchedPage?.unique_id ?? existing?.scalev_page_id ?? null,
          co_page_url: matchedPage?.url ?? existing?.co_page_url ?? null,
          source_origin: sourceOrigin,
          active: true,
          last_synced_at: context.now.toISOString(),
        }

        if (existing) {
          await context.db.updateRows('scalev_variant_mappings', { id: `eq.${existing.id}` }, mappingRow)
          updated += 1
        } else {
          try {
            await context.db.insertRow('scalev_variant_mappings', mappingRow, 'id')
            created += 1
          } catch (err) {
            if (err instanceof DbError && err.sqlState === '23505') {
              await context.db.updateRows(
                'scalev_variant_mappings',
                { scalev_connection_id: `eq.${conn.id}`, variant_unique_id: `eq.${variantUid}` },
                mappingRow,
              )
              updated += 1
            } else {
              throw err
            }
          }
        }
      }
    }

    if (!res.data.hasNext || !res.data.nextCursor) break
    cursor = res.data.nextCursor
  }

  await context.db.updateRows(
    'scalev_connections',
    { id: `eq.${conn.id}` },
    { last_synced_at: context.now.toISOString() },
  )

  return ok({
    connection_id: conn.id,
    connection_name: conn.name,
    synced_at: context.now.toISOString(),
    scanned_products: scannedProducts,
    scanned_variants: scannedVariants,
    synced: created + updated,
    created,
    updated,
    skipped_scope: skippedScope,
    linked_calendar: linkedCalendar,
    unmatched,
    unmatched_samples: unmatchedSamples,
  })
}

function findMatchingCalendarEvent(
  events: CalendarRow[],
  target: {
    productCode: string
    batch: string
    sessionCode: string
    eventTypeCode: string
    city: string
  },
): string | null {
  const normProd = normalizeCode(target.productCode)
  const normBatch = normalizeBatch(target.batch)
  const normSession = normalizeCode(target.sessionCode)
  const normType = normalizeCode(target.eventTypeCode)
  const normCity = target.city.trim().toLowerCase()

  // Prioritas 1: cocok 5 dimensi termasuk kota
  const exact = events.find(
    (ev) =>
      normalizeCode(ev.product_code) === normProd
      && ev.batch !== null && normalizeBatch(ev.batch) === normBatch
      && normalizeCode(ev.session_code ?? '') === normSession
      && normalizeCode(ev.event_type_code ?? '') === normType
      && (ev.city ?? '').trim().toLowerCase() === normCity,
  )
  if (exact) return exact.id

  // Prioritas 2: cocok 4 dimensi bila event_calendar belum punya kota
  const partial = events.find(
    (ev) =>
      normalizeCode(ev.product_code) === normProd
      && ev.batch !== null && normalizeBatch(ev.batch) === normBatch
      && normalizeCode(ev.session_code ?? '') === normSession
      && normalizeCode(ev.event_type_code ?? '') === normType
      && (ev.city === null || ev.city.trim() === ''),
  )
  return partial?.id ?? null
}
