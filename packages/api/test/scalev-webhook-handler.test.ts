import { describe, expect, it, vi } from 'vitest'
import type { Db } from '../src/db/types'
import { encrypt } from '../src/integrations/crypto'
import { createApi } from '../src/router'
import { ROUTES } from '../src/routes'
import { verifyScalevHmacSha256 } from '../src/scalev/webhook-handler'
import { FIXED_NOW, createTestEnv, fakeOrder, makeRequest, readBody, sampleConfig } from './helpers'

const CONN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'
const SIGNING_SECRET = 'scv_whsec_super_secret_123456'

async function signRawBody(rawBody: string, secret: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody)))
  return btoa(String.fromCharCode(...sig))
}

async function setup(options: {
  active?: boolean
  variantMappings?: Array<Record<string, unknown>>
  aliases?: Array<Record<string, unknown>>
  orders?: Array<Record<string, unknown>>
} = {}) {
  const env = await createTestEnv({
    INTEGRATION_ENCRYPTION_KEY: btoa('0123456789abcdef0123456789abcdef'),
  })
  const encryptedSecret = await encrypt(SIGNING_SECRET, env.INTEGRATION_ENCRYPTION_KEY)
  const config = sampleConfig()
  const connections: Array<Record<string, unknown>> = [
    {
      id: CONN_ID,
      name: 'Scalev Utama',
      slug: 'SCV1',
      active: options.active ?? true,
      webhook_secret_encrypted: encryptedSecret,
      last_received_at: null,
    },
  ]
  const webhookLogs: Array<Record<string, unknown>> = []
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = []
  const seenEvents = new Map<string, string>()
  const orders: Array<Record<string, unknown>> = [...(options.orders ?? [])]

  const db = {
    selectRows: vi.fn(async <T>(table: string, query: Record<string, string>) => {
      if (table === 'scalev_connections') {
        return connections.filter((row) => !query['id'] || `eq.${row['id']}` === query['id']) as T[]
      }
      if (table === 'scalev_variant_mappings') {
        return (options.variantMappings ?? []).filter(
          (row) => `eq.${row['variant_unique_id']}` === query['variant_unique_id'],
        ) as T[]
      }
      if (table === 'product_aliases') {
        return (options.aliases ?? []).filter(
          (row) => `eq.${row['alias_name_normalized']}` === query['alias_name_normalized'],
        ) as T[]
      }
      if (table === 'products') return config.products as T[]
      if (table === 'advertisers') return config.advertisers as T[]
      if (table === 'event_types') return config.eventTypes as T[]
      if (table === 'sessions_config') return config.sessions as T[]
      if (table === 'orders') {
        return orders.filter((row) => {
          if (query['order_id'] && query['order_id'].startsWith('eq.') && `eq.${row['order_id']}` !== query['order_id']) return false
          if (query['raw_order_id'] && `eq.${row['raw_order_id']}` !== query['raw_order_id']) return false
          return true
        }) as T[]
      }
      if (table === 'app_settings' || table === 'attendance_events') return [] as T[]
      return [] as T[]
    }),
    insertRow: vi.fn(async <T>(table: string, row: Record<string, unknown>) => {
      if (table === 'webhook_logs') webhookLogs.push(row)
      return row as T
    }),
    updateRows: vi.fn(async (table: string, query: Record<string, string>, patch: Record<string, unknown>) => {
      if (table === 'scalev_connections') {
        const found = connections.find((row) => `eq.${row['id']}` === query['id'])
        if (found) Object.assign(found, patch)
      }
    }),
    deleteRows: vi.fn(async () => undefined),
    countRows: vi.fn(async () => 0),
    rpc: vi.fn(async <T>(name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args })
      if (name === 'upsert_scalev_order') {
        const payload = args['p_payload'] as Record<string, unknown>
        const uid = payload['eventUniqueId'] as string | null
        const effectiveId = `SCV1-${payload['rawOrderId']}`
        if (uid && seenEvents.has(uid)) {
          return { order_id: seenEvents.get(uid), action: 'duplicate', duplicate: true } as T
        }
        if (uid) seenEvents.set(uid, effectiveId)
        const existing = orders.find((row) => row['order_id'] === effectiveId)
        if (!existing) {
          orders.push({ order_id: effectiveId, ...payload })
          return { order_id: effectiveId, action: 'inserted', duplicate: false, app_status: payload['appStatus'] } as T
        }
        Object.assign(existing, { appStatus: payload['appStatus'] })
        return { order_id: effectiveId, action: 'updated', duplicate: false, app_status: payload['appStatus'] } as T
      }
      throw new Error(`unexpected rpc ${name}`)
    }),
  } as unknown as Db

  const api = createApi({ env, db, routes: ROUTES, now: FIXED_NOW })
  return { api, db, connections, webhookLogs, rpcCalls, orders }
}

async function postSigned(
  api: Awaited<ReturnType<typeof setup>>['api'],
  payload: unknown,
  options: { connectionId?: string; secret?: string; signatureOverride?: string | null } = {},
) {
  const rawBody = JSON.stringify(payload)
  const signature =
    options.signatureOverride !== undefined
      ? options.signatureOverride
      : await signRawBody(rawBody, options.secret ?? SIGNING_SECRET)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (signature !== null) headers['X-Scalev-Hmac-Sha256'] = signature
  return api(
    makeRequest({
      method: 'POST',
      path: `/api/webhooks/scalev/${options.connectionId ?? CONN_ID}`,
      origin: null,
      headers,
      rawBody,
    }),
  )
}

describe('Scalev Webhook Handler (A111)', () => {
  it('verifikasi HMAC-SHA256 atas raw bytes (valid vs rusak vs kosong)', async () => {
    const raw = new TextEncoder().encode('{"event":"business.test_event"}')
    const validSig = await signRawBody('{"event":"business.test_event"}', SIGNING_SECRET)
    expect(await verifyScalevHmacSha256(raw, validSig, SIGNING_SECRET)).toBe(true)
    expect(await verifyScalevHmacSha256(raw, validSig, 'wrong-secret')).toBe(false)
    expect(await verifyScalevHmacSha256(raw, '!!!not-base64!!!', SIGNING_SECRET)).toBe(false)
    expect(await verifyScalevHmacSha256(raw, null, SIGNING_SECRET)).toBe(false)
  })

  it('menolak 404 untuk connectionId tidak dikenal atau nonaktif tanpa memanggil RPC', async () => {
    const inactive = await setup({ active: false })
    const res1 = await postSigned(inactive.api, { event: 'business.test_event' })
    expect(res1.status).toBe(404)
    expect(inactive.rpcCalls).toHaveLength(0)

    const unknown = await setup()
    const res2 = await postSigned(unknown.api, { event: 'business.test_event' }, { connectionId: 'not-a-uuid' })
    expect(res2.status).toBe(404)
  })

  it('menolak 401 bila X-Scalev-Hmac-Sha256 salah atau kosong, dan mencatat log tanpa secret', async () => {
    const { api, webhookLogs, rpcCalls } = await setup()
    const res = await postSigned(api, { event: 'business.test_event' }, { secret: 'salah' })
    expect(res.status).toBe(401)
    expect(rpcCalls).toHaveLength(0)
    expect(webhookLogs[0]).toMatchObject({ provider: 'scalev', outcome: 'rejected', error_code: 'INVALID_SIGNATURE' })
    expect(JSON.stringify(webhookLogs)).not.toContain(SIGNING_SECRET)
  })

  it('menerima business.test_event dengan 200 OK dan memperbarui last_received_at', async () => {
    const { api, connections, webhookLogs } = await setup()
    const res = await postSigned(api, { event: 'business.test_event', unique_id: 'evt-ping-1', data: {} })
    expect(res.status).toBe(200)
    const body = await readBody<{ ok: true; data: { event: string; acknowledged: boolean } }>(res)
    expect(body.data).toEqual({ event: 'business.test_event', acknowledged: true })
    expect(connections[0]?.['last_received_at']).not.toBeNull()
    expect(webhookLogs[0]).toMatchObject({ provider: 'scalev', outcome: 'accepted' })
  })

  it('menjalankan alur two-stage order.created → payment.received → duplicate retry', async () => {
    const { api, rpcCalls, webhookLogs } = await setup()

    // Tahap 1: order.created dengan kode Format 1 pada variant_sku (fallback parser)
    const res1 = await postSigned(api, {
      event: 'order.created',
      unique_id: 'evt-001',
      data: {
        id: 'uuid-order-1',
        order_id: '250130JQHFZG',
        status: 'pending',
        payment_method: 'bank_transfer',
        gross_revenue: '300000.00',
        product_price: '300000.00',
        destination_address: { name: 'Budi', phone: '62812345678', email: 'budi@example.com' },
        orderlines: [
          {
            quantity: 1,
            product_name: 'Seminar Kuliner',
            variant_unique_id: 'variant_abc',
            variant_sku: 'KM01SO392 - S1 - Solo',
          },
        ],
      },
    })
    expect(res1.status).toBe(200)
    expect((await readBody<{ data: Record<string, unknown> }>(res1)).data).toEqual({
      order_id: 'SCV1-250130JQHFZG',
      action: 'inserted',
      duplicate: false,
    })

    const firstPayload = rpcCalls[0]?.args['p_payload'] as Record<string, unknown>
    expect(firstPayload['productRaw']).toBe('KM01SO392 - S1 - Solo')
    expect(firstPayload['parse']).toMatchObject({
      status: 'valid',
      productCode: 'KM',
      advertiserCode: '01',
      eventType: 'Seminar Offline',
      batch: '392',
      session: 'S1',
      city: 'Solo',
    })

    // Tahap 2: payment.received tanpa orderlines — payload RPC tidak boleh membawa `parse` / `productRaw`
    const res2 = await postSigned(api, {
      event: 'payment.received',
      unique_id: 'evt-002',
      data: {
        id: 'uuid-order-1',
        order_id: '250130JQHFZG',
        payment_status: 'paid',
        payment_method: 'va_bca',
        paid_time: '2025-01-29T20:30:14Z',
        financial_entity: { code: 'bca', name: 'Bank Central Asia' },
      },
    })
    expect(res2.status).toBe(200)
    const upsertCalls = rpcCalls.filter((call) => call.name === 'upsert_scalev_order')
    const secondPayload = upsertCalls[1]?.args['p_payload'] as Record<string, unknown>
    expect(secondPayload['appStatus']).toBe('Paid')
    expect(secondPayload['paymentMethod']).toBe('va_bca')
    expect(secondPayload['productRaw']).toBeNull()
    expect(secondPayload['parse']).toBeUndefined()

    // Retry duplicate unique_id
    const res3 = await postSigned(api, {
      event: 'payment.received',
      unique_id: 'evt-002',
      data: { id: 'uuid-order-1', order_id: '250130JQHFZG', payment_status: 'paid', payment_method: 'va_bca' },
    })
    expect(res3.status).toBe(200)
    expect((await readBody<{ data: Record<string, unknown> }>(res3)).data['duplicate']).toBe(true)
    expect(webhookLogs.at(-1)?.['outcome']).toBe('duplicate')
    // A113: otomasi WA dipicu pada order_created dan payment_confirmed, tidak pada duplicate retry.
    const waCalls = rpcCalls.filter((call) => call.name === 'customer_wa_enqueue_for_order')
    expect(waCalls.map((call) => call.args['p_event'])).toEqual(['order_created', 'payment_confirmed'])
  })

  it('memprioritaskan lookup variant_unique_id di scalev_variant_mappings sebelum parser fallback', async () => {
    const { api, rpcCalls, webhookLogs } = await setup({
      variantMappings: [
        { variant_unique_id: 'variant_mapped_99', variant_code: 'BM01WO12 - ST - Zoom', active: true },
      ],
    })

    const res = await postSigned(api, {
      event: 'order.created',
      unique_id: 'evt-mapped-1',
      data: {
        id: 'uuid-mapped-1',
        order_id: '250130MAP001',
        status: 'pending',
        gross_revenue: 150000,
        orderlines: [
          {
            quantity: 1,
            product_name: 'Nama Bebas Tidak Terformat',
            variant_unique_id: 'variant_mapped_99',
            variant_sku: 'SKU-BEBAS',
          },
        ],
      },
    })
    expect(res.status).toBe(200)
    const payload = rpcCalls[0]?.args['p_payload'] as Record<string, unknown>
    expect(payload['productRaw']).toBe('BM01WO12 - ST - Zoom')
    expect(payload['parse']).toMatchObject({ status: 'valid', productCode: 'BM', eventType: 'Webinar Online', batch: '12' })
    expect((webhookLogs[0]?.['payload_sanitized'] as Record<string, unknown>)['resolution_source']).toBe('variant_mapping')
  })

  it('menolak 422 UNSUPPORTED_ORDER_STATUS untuk status tak dikenal tanpa menebak', async () => {
    const { api, rpcCalls, webhookLogs } = await setup()
    const res = await postSigned(api, {
      event: 'order.status_changed',
      unique_id: 'evt-bad-status',
      data: { id: 'uuid-1', order_id: 'ORD1', status: 'mystery_status' },
    })
    expect(res.status).toBe(422)
    expect(rpcCalls).toHaveLength(0)
    expect(webhookLogs[0]).toMatchObject({ provider: 'scalev', outcome: 'rejected', error_code: 'UNSUPPORTED_ORDER_STATUS' })
  })

  it('akses peserta /access/:slug/:rawOrderId berhasil membuka tiket untuk order Scalev Paid', async () => {
    const { api } = await setup({
      orders: [
        fakeOrder({
          order_id: 'SCV1-250130JQHFZG',
          raw_order_id: '250130JQHFZG',
          provider: 'scalev',
          app_status: 'Paid',
        }),
      ],
    })
    const res = await api(makeRequest({ method: 'GET', path: '/access/SCV1/250130JQHFZG', origin: null }))
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('SCV1-250130JQHFZG')
    expect(html).toContain('/checkin/SCV1-250130JQHFZG')
  })
})
