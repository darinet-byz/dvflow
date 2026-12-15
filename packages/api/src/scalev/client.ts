import type { Env } from '../env'

/**
 * Klien HTTP Scalev API v3 (machine authentication via Secret API Key `sk_...`).
 *
 * Seluruh kredensial dikirim hanya lewat header `Authorization: Bearer`, tidak
 * pernah dicatat atau dikembalikan ke klien. Menangani timeout dan metadata
 * rate-limit `429` (`X-Ratelimit-Reset`) secara terstruktur.
 */
const DEFAULT_SCALEV_BASE_URL = 'https://api.scalev.com'
const REQUEST_TIMEOUT_MS = 15_000

export type ScalevStoreSummary = {
  id: string | null
  unique_id: string | null
  name: string | null
  domain: string | null
}

export type ScalevApiResult<T> =
  | { ok: true; status: number; data: T; rateLimitRemaining: number | null; rateLimitReset: number | null }
  | { ok: false; status: number; error: string; rateLimited: boolean; rateLimitReset: number | null }

export type ScalevConnectionTestResult = {
  connected: boolean
  message: string
  stores: ScalevStoreSummary[]
}

export type ScalevProductVariantInput = {
  fullname: string
  price: number
  sku: string
  name?: string
}

export type ScalevVariantSummary = {
  id: string | null
  unique_id: string | null
  name: string | null
  fullname: string | null
  sku: string | null
  price: number
}

export type ScalevProductSummary = {
  id: string | null
  unique_id: string | null
  name: string
  variants: ScalevVariantSummary[]
}

export type ScalevPaginatedList<T> = {
  items: T[]
  hasNext: boolean
  nextCursor: string | null
}

export type ScalevPageSummary = {
  id: string | null
  unique_id: string | null
  name: string | null
  slug: string | null
  url: string | null
  variant_ids: string[]
  variant_unique_ids: string[]
}

export async function scalevRequest<T = unknown>(
  env: Pick<Env, 'SCALEV_API_BASE_URL'>,
  apiKey: string,
  path: string,
  init: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown } = {},
): Promise<ScalevApiResult<T>> {
  const base = (env.SCALEV_API_BASE_URL ?? DEFAULT_SCALEV_BASE_URL).replace(/\/$/, '')
  const url = `${base}${path.startsWith('/') ? path : `/${path}`}`
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  }
  const fetchInit: RequestInit = {
    method: init.method ?? 'GET',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers,
  }
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    fetchInit.body = JSON.stringify(init.body)
  }

  let response: Response
  try {
    response = await fetch(url, fetchInit)
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 180) : 'network error'
    return { ok: false, status: 0, error: `NETWORK: ${reason}`, rateLimited: false, rateLimitReset: null }
  }

  const rateLimitRemaining = parseHeaderInt(response.headers.get('x-ratelimit-remaining'))
  const rateLimitReset = parseHeaderInt(response.headers.get('x-ratelimit-reset'))

  const parsed = await safeReadJson(response)
  if (response.ok) {
    // Pertahankan envelope pagination bila ada (`has_next`/`next_cursor`), selain itu unwrap `data`.
    const isPaginatedEnvelope = parsed !== null && ('has_next' in parsed || 'next_cursor' in parsed || 'is_paginated' in parsed)
    const payload = (parsed !== null && 'data' in parsed && !isPaginatedEnvelope ? parsed['data'] : parsed) as T
    return { ok: true, status: response.status, data: payload, rateLimitRemaining, rateLimitReset }
  }

  const message = extractScalevError(parsed, response.status)
  return {
    ok: false,
    status: response.status,
    error: message,
    rateLimited: response.status === 429,
    rateLimitReset,
  }
}

export async function testScalevConnection(
  env: Pick<Env, 'SCALEV_API_BASE_URL'>,
  apiKey: string,
): Promise<ScalevConnectionTestResult> {
  const result = await scalevRequest<unknown>(env, apiKey, '/v3/stores/simplified', { method: 'GET' })
  if (!result.ok) {
    if (result.status === 0) {
      return { connected: false, message: 'Scalev belum dapat dihubungi. Periksa koneksi jaringan dan coba lagi.', stores: [] }
    }
    if (result.status === 401 || result.status === 403) {
      return { connected: false, message: 'API Key ditolak Scalev. Periksa Secret API Key (sk_...) dan hak akses toko.', stores: [] }
    }
    if (result.rateLimited) {
      return { connected: false, message: 'Batas permintaan API Scalev (429) tercapai. Tunggu sebentar lalu coba lagi.', stores: [] }
    }
    return { connected: false, message: `Scalev menolak permintaan (${result.error}).`, stores: [] }
  }

  const rawList = extractStoreArray(result.data)
  const stores = rawList.map(parseStoreSummary).filter((s) => s.id !== null || s.unique_id !== null || s.name !== null)
  const countText = stores.length > 0 ? ` (${stores.length} toko terdeteksi)` : ''
  return {
    connected: true,
    message: `API Key berhasil terhubung ke Scalev${countText}.`,
    stores,
  }
}

export async function createScalevProduct(
  env: Pick<Env, 'SCALEV_API_BASE_URL'>,
  apiKey: string,
  storeId: string,
  input: {
    name: string
    productType?: 'digital' | 'physical'
    variants: ScalevProductVariantInput[]
  },
): Promise<ScalevApiResult<ScalevProductSummary>> {
  const result = await scalevRequest<unknown>(
    env,
    apiKey,
    `/v3/stores/${encodeURIComponent(storeId)}/products`,
    {
      method: 'POST',
      body: {
        name: input.name,
        product_type: input.productType ?? 'digital',
        variants: input.variants.map((variant) => ({
          fullname: variant.fullname,
          name: variant.name ?? variant.fullname,
          price: Math.max(0, Math.round(variant.price)),
          sku: variant.sku,
        })),
      },
    },
  )
  if (!result.ok) return result
  return {
    ...result,
    data: parseProductSummary(result.data, input.name),
  }
}

export async function listScalevProducts(
  env: Pick<Env, 'SCALEV_API_BASE_URL'>,
  apiKey: string,
  storeId: string,
  cursor?: string | null,
): Promise<ScalevApiResult<ScalevPaginatedList<ScalevProductSummary>>> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
  const result = await scalevRequest<unknown>(
    env,
    apiKey,
    `/v3/stores/${encodeURIComponent(storeId)}/products${query}`,
    { method: 'GET' },
  )
  if (!result.ok) return result
  const { rawItems, hasNext, nextCursor } = extractPaginatedArray(result.data, ['products', 'results', 'items', 'data'])
  return {
    ...result,
    data: {
      items: rawItems.map((row) => parseProductSummary(row, '')),
      hasNext,
      nextCursor,
    },
  }
}

export async function createScalevPage(
  env: Pick<Env, 'SCALEV_API_BASE_URL'>,
  apiKey: string,
  input: {
    name: string
    slug: string
    storeId: string
    variantIds: Array<string | number>
    htmlDocument: string
    coBaseDomain?: string | null
  },
): Promise<ScalevApiResult<ScalevPageSummary>> {
  const numericStoreId = /^\d+$/.test(input.storeId) ? Number(input.storeId) : input.storeId
  const normalizedVariantIds = input.variantIds.map((value) =>
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
  )
  const result = await scalevRequest<unknown>(env, apiKey, '/v3/pages', {
    method: 'POST',
    body: {
      name: input.name,
      slug: input.slug,
      is_published: true,
      page_display: {
        render_mode: 'html_mode',
        html_document: input.htmlDocument,
        csp_policy: {
          connect_src: ['https://api.scalev.com'],
          script_src: ["'self'"],
        },
        meta: { lang: 'id' },
        form_display: {
          store_id: numericStoreId,
          variant_ids: normalizedVariantIds,
          bundle_price_option_ids: [],
          after_submit_event: 'success_page',
        },
      },
    },
  })
  if (!result.ok) return result
  return {
    ...result,
    data: parsePageSummary(result.data, input.coBaseDomain ?? null, input.slug),
  }
}

export async function listScalevPages(
  env: Pick<Env, 'SCALEV_API_BASE_URL'>,
  apiKey: string,
  coBaseDomain?: string | null,
  cursor?: string | null,
): Promise<ScalevApiResult<ScalevPaginatedList<ScalevPageSummary>>> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
  const result = await scalevRequest<unknown>(env, apiKey, `/v3/pages${query}`, { method: 'GET' })
  if (!result.ok) return result
  const { rawItems, hasNext, nextCursor } = extractPaginatedArray(result.data, ['pages', 'results', 'items', 'data'])
  return {
    ...result,
    data: {
      items: rawItems.map((row) => parsePageSummary(row, coBaseDomain ?? null, null)),
      hasNext,
      nextCursor,
    },
  }
}

function extractPaginatedArray(
  data: unknown,
  keys: string[],
): { rawItems: Record<string, unknown>[]; hasNext: boolean; nextCursor: string | null } {
  if (Array.isArray(data)) {
    return { rawItems: data.filter(isObject), hasNext: false, nextCursor: null }
  }
  if (!isObject(data)) {
    return { rawItems: [], hasNext: false, nextCursor: null }
  }
  let rawItems: Record<string, unknown>[] = []
  for (const key of keys) {
    const candidate = data[key]
    if (Array.isArray(candidate)) {
      rawItems = candidate.filter(isObject)
      break
    }
  }
  const nextCursor = asString(data['next_cursor'])
  const hasNext = Boolean(data['has_next']) && nextCursor !== null
  return { rawItems, hasNext, nextCursor }
}

function parseProductSummary(raw: unknown, fallbackName: string): ScalevProductSummary {
  const obj = isObject(raw) ? (isObject(raw['product']) ? raw['product'] : raw) : {}
  const variantsRaw = Array.isArray(obj['variants'])
    ? obj['variants'].filter(isObject)
    : Array.isArray(obj['product_variants'])
      ? obj['product_variants'].filter(isObject)
      : []

  return {
    id: asString(obj['id']),
    unique_id: asString(obj['unique_id']) ?? asString(obj['product_unique_id']),
    name: asString(obj['name']) ?? fallbackName,
    variants: variantsRaw.map((variant) => ({
      id: asString(variant['id']),
      unique_id: asString(variant['unique_id']) ?? asString(variant['variant_unique_id']),
      name: asString(variant['name']),
      fullname: asString(variant['fullname']) ?? asString(variant['full_name']) ?? asString(variant['name']),
      sku: asString(variant['sku']),
      price: parseNumber(variant['price']),
    })),
  }
}

function parsePageSummary(raw: unknown, coBaseDomain: string | null, fallbackSlug: string | null): ScalevPageSummary {
  const obj = isObject(raw) ? (isObject(raw['page']) ? raw['page'] : raw) : {}
  const slug = asString(obj['slug']) ?? fallbackSlug
  const directUrl =
    asHttpsUrl(asString(obj['public_url']))
    ?? asHttpsUrl(asString(obj['published_url']))
    ?? asHttpsUrl(asString(obj['url']))
  const builtUrl = directUrl ?? buildCoPageUrl(coBaseDomain, slug)

  const pageDisplay = isObject(obj['page_display']) ? obj['page_display'] : null
  const formDisplay = pageDisplay && isObject(pageDisplay['form_display']) ? pageDisplay['form_display'] : null
  const variantIdsRaw = formDisplay && Array.isArray(formDisplay['variant_ids'])
    ? formDisplay['variant_ids']
    : Array.isArray(obj['variant_ids'])
      ? obj['variant_ids']
      : []
  const variantUniqueIdsRaw = formDisplay && Array.isArray(formDisplay['variant_unique_ids'])
    ? formDisplay['variant_unique_ids']
    : Array.isArray(obj['variant_unique_ids'])
      ? obj['variant_unique_ids']
      : []

  return {
    id: asString(obj['id']),
    unique_id: asString(obj['unique_id']),
    name: asString(obj['name']),
    slug,
    url: builtUrl,
    variant_ids: variantIdsRaw.map(asString).filter((v): v is string => v !== null),
    variant_unique_ids: variantUniqueIdsRaw.map(asString).filter((v): v is string => v !== null),
  }
}

function buildCoPageUrl(coBaseDomain: string | null, slug: string | null): string | null {
  if (!coBaseDomain || !slug) return null
  const cleaned = coBaseDomain.trim().replace(/\/+$/, '')
  const base = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`
  if (!/^https:\/\//i.test(base)) return null
  const safeSlug = slug.replace(/^\/+/, '')
  return safeSlug ? `${base}/${safeSlug}` : null
}

function asHttpsUrl(value: string | null): string | null {
  if (!value) return null
  return /^https:\/\/[^\s]+$/i.test(value) ? value : null
}

function parseNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value)
    if (Number.isFinite(num)) return num
  }
  return 0
}

function extractStoreArray(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter(isObject)
  if (isObject(data)) {
    for (const key of ['results', 'stores', 'items', 'data']) {
      const candidate = data[key]
      if (Array.isArray(candidate)) return candidate.filter(isObject)
    }
  }
  return []
}

function parseStoreSummary(row: Record<string, unknown>): ScalevStoreSummary {
  return {
    id: asString(row['id']),
    unique_id: asString(row['unique_id']) ?? asString(row['store_unique_id']),
    name: asString(row['name']),
    domain: asString(row['custom_domain']) ?? asString(row['domain']) ?? asString(row['subdomain']),
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function parseHeaderInt(value: string | null): number | null {
  if (!value) return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

async function safeReadJson(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed = (await response.json()) as unknown
    return isObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

function extractScalevError(parsed: Record<string, unknown> | null, status: number): string {
  if (parsed) {
    for (const key of ['message', 'detail', 'error', 'error_code']) {
      const value = parsed[key]
      if (typeof value === 'string' && value.trim() !== '') return value.trim().slice(0, 200)
    }
  }
  return `HTTP_${status}`
}
