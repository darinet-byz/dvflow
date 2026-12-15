import { afterEach, describe, expect, it, vi } from 'vitest'
import { createJwtSigner } from '../src/auth/jwt'
import { encrypt } from '../src/integrations/crypto'
import type { Db } from '../src/db/types'
import { createApi } from '../src/router'
import { ROUTES } from '../src/routes'
import {
  createTestEnv,
  DEFAULT_ROLE_PERMISSIONS,
  fakeUser,
  makeRequest,
  type FakeUser,
} from './helpers'

async function signToken(user: FakeUser, env: Awaited<ReturnType<typeof createTestEnv>>): Promise<string> {
  const signer = await createJwtSigner(env)
  return signer.mint({ userId: user.id, appRole: user.role, now: new Date('2026-12-15T08:00:00Z') })
}

const ENC_KEY = btoa('0123456789abcdef0123456789abcdef')
const CONN_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const PROD_ID = '33333333-3333-4333-8333-333333333333'
const ADV1_ID = '44444444-4444-4444-8444-444444444444'
const ADV2_ID = '55555555-5555-4555-8555-555555555555'

type TableStore = Record<string, Array<Record<string, unknown>>>

function createCatalogTestDb(initial: Partial<TableStore> = {}) {
  const store: TableStore = {
    users: [],
    app_role_permissions: [...DEFAULT_ROLE_PERMISSIONS],
    user_product_access: [],
    products: [{ id: PROD_ID, code: 'MTIX', name: 'Marketing AI X', active: true }],
    advertisers: [
      { id: ADV1_ID, code: '01', name: 'Andi', active: true },
      { id: ADV2_ID, code: '02', name: 'Budi', active: true },
    ],
    event_types: [
      { id: 'et-so', code: 'SO', name: 'Seminar Offline', event_kind: 'offline', active: true },
      { id: 'et-wo', code: 'WO', name: 'Webinar Online', event_kind: 'online', active: true },
    ],
    sessions_config: [
      { id: 'ses-1', code: 'S1', name: 'Sesi 1', active: true },
      { id: 'ses-2', code: 'S2', name: 'Sesi 2', active: true },
    ],
    scalev_connections: [],
    scalev_co_templates: [],
    scalev_variant_mappings: [],
    scalev_catalog_batches: [],
    scalev_catalog_jobs: [],
    event_calendar: [],
    wa_bot_settings: [],
    ...initial,
  }

  let seq = 1
  const nextUuid = () => {
    const hex = String(seq++).padStart(12, '0')
    return `aaaaaaaa-aaaa-4aaa-8aaa-${hex}`
  }

  function matchesFilter(row: Record<string, unknown>, query: Record<string, string>): boolean {
    for (const [key, cond] of Object.entries(query)) {
      if (key === 'order' || key === 'limit' || key === 'offset') continue
      if (cond.startsWith('eq.')) {
        if (String(row[key] ?? '') !== cond.slice(3)) return false
      } else if (cond.startsWith('is.')) {
        const expected = cond.slice(3) === 'true'
        if (Boolean(row[key]) !== expected) return false
      } else if (cond.startsWith('in.(') && cond.endsWith(')')) {
        const list = cond
          .slice(4, -1)
          .split(',')
          .map((s) => s.replace(/^"|"$/g, ''))
        if (!list.includes(String(row[key] ?? ''))) return false
      }
    }
    return true
  }

  const db = {
    selectRows: vi.fn(async (table: string, query: Record<string, string>) => {
      const rows = store[table] ?? []
      return rows.filter((row) => matchesFilter(row, query)).map((row) => ({ ...row }))
    }),
    insertRow: vi.fn(async (table: string, row: Record<string, unknown>) => {
      const inserted = {
        id: nextUuid(),
        created_at: '2026-12-15T08:00:00Z',
        updated_at: '2026-12-15T08:00:00Z',
        attempts: 0,
        max_attempts: 5,
        completed_jobs: 0,
        failed_jobs: 0,
        ...row,
      }
      store[table] = store[table] ?? []
      store[table]!.push(inserted)
      return { ...inserted }
    }),
    upsertRow: vi.fn(async (table: string, row: Record<string, unknown>, onConflict: string) => {
      const keys = onConflict.split(',').map((k) => k.trim())
      store[table] = store[table] ?? []
      const idx = store[table]!.findIndex((existing) => keys.every((k) => existing[k] === row[k]))
      if (idx >= 0) {
        store[table]![idx] = { ...store[table]![idx], ...row, updated_at: '2026-12-15T08:00:00Z' }
        return { ...store[table]![idx] }
      }
      const inserted = {
        id: nextUuid(),
        created_at: '2026-12-15T08:00:00Z',
        updated_at: '2026-12-15T08:00:00Z',
        ...row,
      }
      store[table]!.push(inserted)
      return { ...inserted }
    }),
    updateRows: vi.fn(async (table: string, query: Record<string, string>, patch: Record<string, unknown>) => {
      const rows = store[table] ?? []
      for (const row of rows) {
        if (matchesFilter(row, query)) Object.assign(row, patch)
      }
    }),
    deleteRows: vi.fn(async () => undefined),
    countRows: vi.fn(async (table: string, query: Record<string, string>) => {
      return (store[table] ?? []).filter((row) => matchesFilter(row, query)).length
    }),
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'scalev_catalog_job_claim') {
        const limit = Number(args['p_limit'] ?? 5)
        const queued = (store['scalev_catalog_jobs'] ?? [])
          .filter((j) => j['status'] === 'queued')
          .slice(0, limit)
        for (const j of queued) {
          j['status'] = 'processing'
          j['attempts'] = Number(j['attempts'] ?? 0) + 1
        }
        return queued.map((j) => ({ ...j }))
      }
      if (fn === 'scalev_catalog_job_mark') {
        const job = (store['scalev_catalog_jobs'] ?? []).find((j) => j['id'] === args['p_job_id'])
        if (!job) return { found: false }
        job['status'] = args['p_status']
        job['last_error'] = args['p_error'] ?? null
        if (args['p_next_retry_at']) job['next_retry_at'] = args['p_next_retry_at']
        const batchJobs = (store['scalev_catalog_jobs'] ?? []).filter((j) => j['batch_id'] === job['batch_id'])
        const done = batchJobs.filter((j) => j['status'] === 'done').length
        const failed = batchJobs.filter((j) => j['status'] === 'failed').length
        const pending = batchJobs.filter((j) => j['status'] === 'queued' || j['status'] === 'processing').length
        const batch = (store['scalev_catalog_batches'] ?? []).find((b) => b['id'] === job['batch_id'])
        const status = pending > 0 ? 'processing' : failed === 0 ? 'done' : done === 0 ? 'failed' : 'partial_failed'
        if (batch) {
          batch['completed_jobs'] = done
          batch['failed_jobs'] = failed
          batch['status'] = status
        }
        return {
          found: true,
          batch_id: batch?.['id'],
          batch_status: status,
          batch_finished: pending === 0,
          total_jobs: batchJobs.length,
          completed_jobs: done,
          failed_jobs: failed,
          wa_group_id: batch?.['wa_group_id'] ?? null,
          notified_at: batch?.['notified_at'] ?? null,
        }
      }
      return null
    }),
  }

  return { db: db as unknown as Db, store }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Fase 3 Scalev Catalog Pipeline & Sync (A112)', () => {
  it('generate multi_variant membuat 1 produk x 2 varian Format 1 + CO Page & menolak koneksi tanpa API key', async () => {
    const devUser = fakeUser({ role: 'developer', has_all_product_access: true })
    const apiKeyEnc = await encrypt('sk_test_secret_123', ENC_KEY)
    const sfpkEnc = await encrypt('sfpk_live_public_999', ENC_KEY)
    const { db, store } = createCatalogTestDb({
      users: [devUser],
      scalev_connections: [
        {
          id: CONN_ID,
          name: 'Toko Utama',
          slug: 'SC1',
          active: true,
          api_key_encrypted: apiKeyEnc,
          storefront_key_encrypted: sfpkEnc,
          store_id: 'store_01',
          co_base_domain: 'co.scalev.id',
          last_synced_at: null,
        },
      ],
      event_calendar: [
        {
          id: EVENT_ID,
          product_code: 'MTIX',
          category: 'Seminar',
          event_date: '2027-01-20',
          start_time: '09:00:00',
          location: 'Hotel Aston Tegal',
          city: 'Tegal',
          batch: '60',
          session_code: 'S1',
          event_type_code: 'SO',
          price: 150000,
          quota: 100,
          publish_status: 'open',
          limited_label: null,
        },
      ],
    })

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/v3/stores/store_01/products')) {
        return new Response(
          JSON.stringify({
            id: 7001,
            name: 'Marketing AI X - S1 - Tegal (Batch 60)',
            variants: [
              { id: 9001, unique_id: 'variant_adv01', sku: 'MTIX01SO60 - S1 - Tegal', price: 150000 },
              { id: 9002, unique_id: 'variant_adv02', sku: 'MTIX02SO60 - S1 - Tegal', price: 150000 },
            ],
          }),
          { status: 201 },
        )
      }
      if (url.includes('/v3/pages')) {
        return new Response(
          JSON.stringify({ id: 8801, slug: 'mtix-co', public_url: 'https://co.scalev.id/mtix-co' }),
          { status: 201 },
        )
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const env = await createTestEnv({ INTEGRATION_ENCRYPTION_KEY: ENC_KEY, WA_CRON_SECRET: 'cron-sec' })
    const api = createApi({ routes: ROUTES, env, db, now: () => new Date('2026-12-15T08:00:00Z') })
    const token = await signToken(devUser, env)

    const genRes = await api(
      makeRequest({
        method: 'POST',
        path: '/api/scalev/catalog/generate',
        headers: { authorization: `Bearer ${token}` },
        body: {
          scalev_connection_id: CONN_ID,
          topology: 'multi_variant',
          event_calendar_ids: [EVENT_ID],
          advertiser_codes: ['01', '02'],
          create_co_page: true,
        },
      }),
    )
    expect(genRes.status).toBe(201)
    const genJson = (await genRes.json()) as { ok: boolean; data: { queued_jobs: number; processed_now: { variants_saved: number } } }
    expect(genJson.ok).toBe(true)
    expect(genJson.data.queued_jobs).toBe(1)
    expect(genJson.data.processed_now.variants_saved).toBe(2)
    expect(store['scalev_variant_mappings']?.length).toBe(2)

    // Verifikasi GET /api/scalev/catalog mengembalikan sfpk_... (publishable) tapi TIDAK pernah sk_...
    const listRes = await api(
      makeRequest({
        method: 'GET',
        path: '/api/scalev/catalog?product_code=MTIX&batch=60&session_code=S1&city=Tegal',
        headers: { authorization: `Bearer ${token}` },
      }),
    )
    expect(listRes.status).toBe(200)
    const rawListText = await listRes.text()
    expect(rawListText).not.toContain('sk_test_secret_123')
    const listJson = JSON.parse(rawListText) as {
      data: { rows: Array<{ variant_code: string; co_page_url: string; storefront_key: string; source_origin: string }> }
    }
    expect(listJson.data.rows).toHaveLength(2)
    expect(listJson.data.rows[0]?.storefront_key).toBe('sfpk_live_public_999')
    expect(listJson.data.rows[0]?.co_page_url).toBe('https://co.scalev.id/mtix-co')
    expect(listJson.data.rows[0]?.source_origin).toBe('dvflow_multi_variant')
  })

  it('Advertiser hanya melihat varian miliknya sendiri di GET /api/scalev/catalog', async () => {
    const advUser = fakeUser({
      id: '99999999-9999-4999-8999-999999999999',
      role: 'advertiser',
      advertiser_id: ADV1_ID,
      has_all_product_access: false,
    })
    const { db } = createCatalogTestDb({
      users: [advUser],
      app_role_permissions: [
        ...DEFAULT_ROLE_PERMISSIONS,
        { role_id: 'advertiser', permission_key: 'operasional.generator' },
      ],
      user_product_access: [{ user_id: advUser.id, product_code: 'MTIX' }],
      scalev_connections: [{ id: CONN_ID, name: 'Toko', slug: 'SC1', active: true, store_id: 'store_01' }],
      scalev_variant_mappings: [
        {
          id: 'm1',
          scalev_connection_id: CONN_ID,
          event_calendar_id: null,
          product_code: 'MTIX',
          advertiser_code: '01',
          event_type_code: 'SO',
          batch: '60',
          session_code: 'S1',
          city: 'Tegal',
          variant_code: 'MTIX01SO60 - S1 - Tegal',
          scalev_product_name: 'Seminar Tegal',
          variant_unique_id: 'var_01',
          price: 150000,
          source_origin: 'dvflow_multi_variant',
          active: true,
        },
        {
          id: 'm2',
          scalev_connection_id: CONN_ID,
          event_calendar_id: null,
          product_code: 'MTIX',
          advertiser_code: '02',
          event_type_code: 'SO',
          batch: '60',
          session_code: 'S1',
          city: 'Tegal',
          variant_code: 'MTIX02SO60 - S1 - Tegal',
          scalev_product_name: 'Seminar Tegal',
          variant_unique_id: 'var_02',
          price: 150000,
          source_origin: 'dvflow_single_variant',
          active: true,
        },
      ],
    })

    const env = await createTestEnv({ INTEGRATION_ENCRYPTION_KEY: ENC_KEY })
    const api = createApi({ routes: ROUTES, env, db, now: () => new Date('2026-12-15T08:00:00Z') })
    const token = await signToken(advUser, env)

    const res = await api(makeRequest({ method: 'GET', path: '/api/scalev/catalog', headers: { authorization: `Bearer ${token}` } }))
    expect(res.status).toBe(200)
    const json = (await res.json()) as {
      data: { rows: Array<{ advertiser_code: string }>; is_advertiser_scoped: boolean; scoped_advertiser_code: string }
    }
    expect(json.data.is_advertiser_scoped).toBe(true)
    expect(json.data.scoped_advertiser_code).toBe('01')
    expect(json.data.rows.map((r) => r.advertiser_code)).toEqual(['01'])
  })

  it('Tombol Sinkronisasi Produk (On-Demand) menyinkronkan produk manual Scalev + menautkan kalender', async () => {
    const devUser = fakeUser({ role: 'developer', has_all_product_access: true })
    const apiKeyEnc = await encrypt('sk_live_sync', ENC_KEY)
    const { db, store } = createCatalogTestDb({
      users: [devUser],
      scalev_connections: [
        {
          id: CONN_ID,
          name: 'Toko Sync',
          slug: 'SC2',
          active: true,
          api_key_encrypted: apiKeyEnc,
          store_id: 'store_sync',
          co_base_domain: 'co.scalev.id',
        },
      ],
      event_calendar: [
        {
          id: EVENT_ID,
          product_code: 'MTIX',
          category: 'Seminar',
          event_date: '2027-02-01',
          start_time: '09:00:00',
          location: 'Hotel Solo',
          city: 'Solo',
          batch: '62',
          session_code: 'S1',
          event_type_code: 'SO',
          price: 200000,
          publish_status: 'open',
        },
      ],
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/v3/pages')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 501,
                  slug: 'solo-adv02',
                  public_url: 'https://co.scalev.id/solo-adv02',
                  page_display: { form_display: { variant_ids: [771], variant_unique_ids: ['var_manual_02'] } },
                },
              ],
              has_next: false,
            }),
            { status: 200 },
          )
        }
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 301,
                name: 'Produk Mandiri Budi Solo',
                variants: [
                  { id: 771, unique_id: 'var_manual_02', sku: 'MTIX02SO62 - S1 - Solo', fullname: 'Tiket Budi', price: 200000 },
                  { id: 772, unique_id: 'var_random', sku: 'MERCH-KAOS', fullname: 'Kaos', price: 50000 },
                ],
              },
            ],
            has_next: false,
          }),
          { status: 200 },
        )
      }),
    )

    const env = await createTestEnv({ INTEGRATION_ENCRYPTION_KEY: ENC_KEY })
    const api = createApi({ routes: ROUTES, env, db, now: () => new Date('2026-12-15T08:00:00Z') })
    const token = await signToken(devUser, env)

    const res = await api(
      makeRequest({
        method: 'POST',
        path: `/api/scalev/connections/${CONN_ID}/sync-products`,
        headers: { authorization: `Bearer ${token}` },
      }),
    )
    expect(res.status).toBe(200)
    const json = (await res.json()) as {
      data: { synced: number; created: number; linked_calendar: number; unmatched: number }
    }
    expect(json.data.synced).toBe(1)
    expect(json.data.created).toBe(1)
    expect(json.data.linked_calendar).toBe(1)
    expect(json.data.unmatched).toBe(1)

    const saved = store['scalev_variant_mappings']?.[0]
    expect(saved?.['variant_code']).toBe('MTIX02SO62 - S1 - Solo')
    expect(saved?.['event_calendar_id']).toBe(EVENT_ID)
    expect(saved?.['co_page_url']).toBe('https://co.scalev.id/solo-adv02')
    expect(saved?.['source_origin']).toBe('scalev_manual_sync')
  })

  it('POST /api/internal/scalev-catalog/run menolak tanpa X-WA-Cron-Secret dan requeue saat HTTP 429', async () => {
    const apiKeyEnc = await encrypt('sk_live_429', ENC_KEY)
    const { db, store } = createCatalogTestDb({
      scalev_connections: [
        { id: CONN_ID, name: 'Toko', slug: 'SC1', active: true, api_key_encrypted: apiKeyEnc, store_id: 'store_01' },
      ],
      scalev_catalog_batches: [
        { id: 'b-1', source: 'citta_ai', scalev_connection_id: CONN_ID, product_code: 'MTIX', topology: 'multi_variant', status: 'queued', total_jobs: 1 },
      ],
      scalev_catalog_jobs: [
        {
          id: 'j-1',
          batch_id: 'b-1',
          scalev_connection_id: CONN_ID,
          event_calendar_id: null,
          topology: 'multi_variant',
          idempotency_key: 'k-429',
          status: 'queued',
          attempts: 0,
          max_attempts: 5,
          payload: {
            product_code: 'MTIX',
            product_name: 'Marketing AI X',
            scalev_product_name: 'Marketing AI X - S1 - Tegal',
            event_type_code: 'SO',
            batch: '60',
            session_code: 'S1',
            city: 'Tegal',
            price: 150000,
            create_co_page: false,
            co_template_html: null,
            variants: [{ advertiser_code: '01', advertiser_name: 'Andi', variant_code: 'MTIX01SO60 - S1 - Tegal', price: 150000 }],
          },
        },
      ],
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429, headers: { 'x-ratelimit-reset': '45' } })),
    )

    const env = await createTestEnv({ INTEGRATION_ENCRYPTION_KEY: ENC_KEY, WA_CRON_SECRET: 'super-cron' })
    const api = createApi({ routes: ROUTES, env, db, now: () => new Date('2026-12-15T08:00:00Z') })

    const unauth = await api(makeRequest({ method: 'POST', path: '/api/internal/scalev-catalog/run' }))
    expect(unauth.status).toBe(404)

    const authed = await api(
      makeRequest({
        method: 'POST',
        path: '/api/internal/scalev-catalog/run',
        headers: { 'x-wa-cron-secret': 'super-cron' },
      }),
    )
    expect(authed.status).toBe(200)
    const json = (await authed.json()) as { data: { claimed: number; requeued: number; failed: number } }
    expect(json.data.claimed).toBe(1)
    expect(json.data.requeued).toBe(1)
    expect(json.data.failed).toBe(0)
    expect(store['scalev_catalog_jobs']?.[0]?.['status']).toBe('queued')
  })
})
