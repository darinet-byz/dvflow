import { ApiFailure } from '../http/errors'
import { ok, readJsonObject, readString } from '../http/response'
import { decrypt, encrypt, hash } from '../integrations/crypto'
import { requirePermission, requirePermissions } from '../permissions'
import type { RouteContext } from '../router'
import { testScalevConnection } from './client'

type ScalevConnectionRow = {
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
  allowed_origins: string[] | null
  webhook_secret_encrypted: string
  webhook_secret_hash: string
  platform_fee_percent: number | string
  last_received_at: string | null
  last_synced_at: string | null
  created_at: string
}

type ScalevCoTemplateRow = {
  id: string
  product_id: string
  event_type_code: string
  scalev_connection_id: string
  name: string
  default_price: number | string
  html_template: string
  active: boolean
  updated_at: string
}

const CONNECTION_FIELDS =
  'id,name,slug,active,api_key_encrypted,storefront_key_encrypted,store_id,store_unique_id,store_domain,co_base_domain,allowed_origins,webhook_secret_encrypted,webhook_secret_hash,platform_fee_percent,last_received_at,last_synced_at,created_at'

const TEMPLATE_FIELDS =
  'id,product_id,event_type_code,scalev_connection_id,name,default_price,html_template,active,updated_at'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function requireIntegrasi(context: RouteContext) {
  return requirePermission(context, 'config.integrasi')
}

async function getConnection(context: RouteContext): Promise<ScalevConnectionRow> {
  const id = context.params['id'] ?? context.params['connectionId'] ?? ''
  if (!UUID_PATTERN.test(id)) throw new ApiFailure('NOT_FOUND')
  const [row] = await context.db.selectRows<ScalevConnectionRow>('scalev_connections', { id: `eq.${id}` }, CONNECTION_FIELDS)
  if (!row) throw new ApiFailure('NOT_FOUND')
  return row
}

function normalizeOrigins(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\n,]+/)
      : []
  const cleaned: string[] = []
  for (const entry of list) {
    if (typeof entry !== 'string') continue
    const trimmed = entry.trim().replace(/\/+$/, '')
    if (trimmed === '') continue
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, `Origin tidak valid: ${trimmed}. Gunakan format https://domain.com`)
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, `Origin wajib diawali https:// atau http:// (${trimmed}).`)
    }
    const origin = parsed.origin
    if (!cleaned.includes(origin)) cleaned.push(origin)
  }
  if (cleaned.length > 20) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Maksimal 20 Allowed Origins per koneksi Scalev.')
  }
  return cleaned
}

function normalizeOptionalDomain(raw: unknown, label: string): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new ApiFailure('INVALID_ARGUMENT')
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (trimmed === '') return null
  if (trimmed.length > 200) throw new ApiFailure('INVALID_ARGUMENT', undefined, `${label} maksimal 200 karakter.`)
  return trimmed
}

function normalizeOptionalText(raw: unknown, maxLen: number): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') throw new ApiFailure('INVALID_ARGUMENT')
  const trimmed = raw.trim()
  if (trimmed === '') return null
  if (trimmed.length > maxLen) throw new ApiFailure('INVALID_ARGUMENT')
  return trimmed
}

function parseFeePercent(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 0
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Platform Fee Scalev wajib antara 0 sampai 100%.')
  }
  return Math.round(n * 1000) / 1000
}

function generateSecretHex(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
}

function maskConnection(row: ScalevConnectionRow) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    active: row.active,
    has_api_key: !!row.api_key_encrypted,
    has_storefront_key: !!row.storefront_key_encrypted,
    store_id: row.store_id,
    store_unique_id: row.store_unique_id,
    store_domain: row.store_domain,
    co_base_domain: row.co_base_domain,
    allowed_origins: row.allowed_origins ?? [],
    platform_fee_percent: Number(row.platform_fee_percent ?? 0),
    last_received_at: row.last_received_at,
    last_synced_at: row.last_synced_at,
  }
}

export async function listScalevConnections(context: RouteContext): Promise<Response> {
  await requireIntegrasi(context)
  const rows: ScalevConnectionRow[] = []
  for (let offset = 0; ; offset += 500) {
    const page = await context.db.selectRows<ScalevConnectionRow>(
      'scalev_connections',
      { order: 'created_at.asc,id.asc', offset: String(offset), limit: '500' },
      CONNECTION_FIELDS,
    )
    rows.push(...page)
    if (page.length < 500) break
  }
  return ok({ rows: rows.map(maskConnection) })
}

export async function saveScalevConnection(context: RouteContext): Promise<Response> {
  await requireIntegrasi(context)
  const body = await readJsonObject(context.request)
  const name = readString(body, 'name')?.trim()
  const isEditing = !!context.params['id']
  const active = body['active']
  if (!name || name.length > 100 || typeof active !== 'boolean') {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Nama toko (1-100 karakter) dan status aktif wajib diisi.')
  }

  let slug = readString(body, 'slug')?.trim().toUpperCase()
  if (!isEditing && !slug) {
    const cleaned = name.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
    const prefix = cleaned.slice(0, 2) || 'SC'
    const suffix = Math.floor(10 + Math.random() * 89).toString()
    slug = (prefix + suffix).slice(0, 4)
  }
  if (slug && (!/^[A-Z0-9]{1,4}$/.test(slug) || slug === 'OTS')) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Kode toko wajib 1-4 karakter alfanumerik kapital dan tidak boleh OTS.')
  }

  const apiKey = readString(body, 'api_key')?.trim() ?? ''
  const storefrontKey = readString(body, 'storefront_key')?.trim() ?? ''
  const webhookSecretInput = readString(body, 'webhook_secret')?.trim() ?? ''
  if (apiKey.length > 8192 || storefrontKey.length > 8192 || webhookSecretInput.length > 2048) {
    throw new ApiFailure('INVALID_ARGUMENT')
  }

  const platformFeePercent = parseFeePercent(body['platform_fee_percent'])
  const storeId = normalizeOptionalText(body['store_id'], 100)
  const storeUniqueId = normalizeOptionalText(body['store_unique_id'], 100)
  const storeDomain = normalizeOptionalDomain(body['store_domain'], 'Domain toko Scalev')
  const coBaseDomain = normalizeOptionalDomain(body['co_base_domain'], 'Domain CO Page')
  const allowedOrigins = body['allowed_origins'] !== undefined ? normalizeOrigins(body['allowed_origins']) : undefined

  const patch: Record<string, unknown> = {
    name,
    active,
    platform_fee_percent: platformFeePercent,
    store_id: storeId,
    store_unique_id: storeUniqueId,
    store_domain: storeDomain,
    co_base_domain: coBaseDomain,
  }
  if (allowedOrigins !== undefined) patch['allowed_origins'] = allowedOrigins
  if (apiKey !== '') patch['api_key_encrypted'] = await encrypt(apiKey, context.env.INTEGRATION_ENCRYPTION_KEY)
  if (storefrontKey !== '') patch['storefront_key_encrypted'] = await encrypt(storefrontKey, context.env.INTEGRATION_ENCRYPTION_KEY)
  if (webhookSecretInput !== '') {
    patch['webhook_secret_encrypted'] = await encrypt(webhookSecretInput, context.env.INTEGRATION_ENCRYPTION_KEY)
    patch['webhook_secret_hash'] = await hash(webhookSecretInput)
  }

  if (isEditing) {
    const existing = await getConnection(context)
    if (slug && slug !== existing.slug) {
      throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Kode toko tidak dapat diubah setelah koneksi dibuat.')
    }
    await context.db.updateRows('scalev_connections', { id: `eq.${existing.id}` }, patch)
    return ok({ id: existing.id })
  }

  // Pastikan kode toko tidak bertabrakan dengan koneksi OrderOnline maupun Scalev lain.
  const [ooClash, scClash] = await Promise.all([
    context.db.selectRows<{ id: string }>('orderonline_connections', { slug: `eq.${slug!}` }, 'id'),
    context.db.selectRows<{ id: string }>('scalev_connections', { slug: `eq.${slug!}` }, 'id'),
  ])
  if (ooClash.length > 0 || scClash.length > 0) {
    throw new ApiFailure('CODE_TAKEN', undefined, `Kode toko "${slug!}" sudah dipakai koneksi lain.`)
  }

  const secret = webhookSecretInput !== '' ? webhookSecretInput : generateSecretHex()
  const inserted = await context.db.insertRow<{ id: string }>(
    'scalev_connections',
    {
      ...patch,
      slug: slug!,
      allowed_origins: allowedOrigins ?? [],
      webhook_secret_encrypted: await encrypt(secret, context.env.INTEGRATION_ENCRYPTION_KEY),
      webhook_secret_hash: await hash(secret),
    },
    'id',
  )
  return ok({ id: inserted.id }, { status: 201 })
}

export async function deleteScalevConnection(context: RouteContext): Promise<Response> {
  await requirePermissions(context, ['action.delete_master', 'config.integrasi'])
  const row = await getConnection(context)
  await context.db.deleteRows('scalev_connections', { id: `eq.${row.id}` })
  return ok({ deleted: row.id })
}

export async function scalevConnectionWebhook(context: RouteContext): Promise<Response> {
  await requireIntegrasi(context)
  const row = await getConnection(context)
  const signingSecret = await decrypt(row.webhook_secret_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY)
  return ok(
    {
      url: `${context.url.origin}/api/webhooks/scalev/${row.id}`,
      redirectUrl: `${context.url.origin}/access/${row.slug}/{{order_id}}`,
      signing_secret: signingSecret,
      events: ['order.created', 'payment.received', 'order.status_changed'],
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function testScalevConnectionHandler(context: RouteContext): Promise<Response> {
  await requireIntegrasi(context)
  const row = await getConnection(context)
  if (!row.active || !row.api_key_encrypted) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Simpan Secret API Key (sk_...) dan aktifkan koneksi sebelum mengetes.')
  }
  const apiKey = await decrypt(row.api_key_encrypted, context.env.INTEGRATION_ENCRYPTION_KEY)
  const result = await testScalevConnection(context.env, apiKey)

  // Jika koneksi berhasil dan store_id / store_unique_id belum diisi, bantu isi dari toko pertama.
  if (result.connected && result.stores.length === 1) {
    const first = result.stores[0]!
    const autoPatch: Record<string, unknown> = {}
    if (!row.store_id && first.id) autoPatch['store_id'] = first.id
    if (!row.store_unique_id && first.unique_id) autoPatch['store_unique_id'] = first.unique_id
    if (!row.store_domain && first.domain) autoPatch['store_domain'] = first.domain
    if (Object.keys(autoPatch).length > 0) {
      await context.db.updateRows('scalev_connections', { id: `eq.${row.id}` }, autoPatch)
    }
  }

  return ok(result)
}

// ---------------------------------------------------------------------------
// Template CO Page Scalev (Output 1 — per Produk x Jenis Acara)
// ---------------------------------------------------------------------------

export async function listScalevCoTemplates(context: RouteContext): Promise<Response> {
  await requireIntegrasi(context)
  const [templates, products, eventTypes] = await Promise.all([
    context.db.selectRows<ScalevCoTemplateRow>('scalev_co_templates', { order: 'created_at.asc,id.asc', limit: '500' }, TEMPLATE_FIELDS),
    context.db.selectRows<{ id: string; code: string; name: string; active: boolean }>('products', { order: 'code.asc', limit: '500' }, 'id,code,name,active'),
    context.db.selectRows<{ code: string; name: string; active: boolean }>('event_types', { order: 'code.asc', limit: '200' }, 'code,name,active'),
  ])
  return ok({
    rows: templates.map((t) => ({
      ...t,
      default_price: Number(t.default_price ?? 0),
    })),
    products,
    event_types: eventTypes,
  })
}

export async function saveScalevCoTemplate(context: RouteContext): Promise<Response> {
  const actor = await requireIntegrasi(context)
  const body = await readJsonObject(context.request)
  const productId = readString(body, 'product_id')?.trim() ?? ''
  const eventTypeCode = (readString(body, 'event_type_code')?.trim() ?? '').toUpperCase()
  const connectionId = readString(body, 'scalev_connection_id')?.trim() ?? ''
  const name = readString(body, 'name')?.trim() ?? ''
  const htmlTemplate = typeof body['html_template'] === 'string' ? body['html_template'] : ''
  const active = typeof body['active'] === 'boolean' ? body['active'] : true
  const rawPrice = body['default_price']
  const defaultPrice = rawPrice === undefined || rawPrice === null || rawPrice === '' ? 0 : Number(rawPrice)

  if (!UUID_PATTERN.test(productId) || !UUID_PATTERN.test(connectionId)) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Produk dan Koneksi Scalev wajib dipilih.')
  }
  if (!/^[A-Z0-9]{1,10}$/.test(eventTypeCode)) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Kode jenis acara tidak valid.')
  }
  if (!name || name.length > 120 || !Number.isFinite(defaultPrice) || defaultPrice < 0 || htmlTemplate.length > 200_000) {
    throw new ApiFailure('INVALID_ARGUMENT', undefined, 'Nama template (1-120 karakter) dan harga default wajib valid.')
  }

  const existing = await context.db.selectRows<{ id: string }>(
    'scalev_co_templates',
    { product_id: `eq.${productId}`, event_type_code: `eq.${eventTypeCode}` },
    'id',
  )

  const payload = {
    product_id: productId,
    event_type_code: eventTypeCode,
    scalev_connection_id: connectionId,
    name,
    default_price: Math.round(defaultPrice * 100) / 100,
    html_template: htmlTemplate,
    active,
    updated_by: actor.id,
  }

  if (existing.length > 0) {
    await context.db.updateRows('scalev_co_templates', { id: `eq.${existing[0]!.id}` }, payload)
    return ok({ id: existing[0]!.id })
  }

  const inserted = await context.db.insertRow<{ id: string }>('scalev_co_templates', payload, 'id')
  return ok({ id: inserted.id }, { status: 201 })
}

export async function deleteScalevCoTemplate(context: RouteContext): Promise<Response> {
  await requireIntegrasi(context)
  const id = context.params['id'] ?? ''
  if (!UUID_PATTERN.test(id)) throw new ApiFailure('NOT_FOUND')
  await context.db.deleteRows('scalev_co_templates', { id: `eq.${id}` })
  return ok({ deleted: id })
}
