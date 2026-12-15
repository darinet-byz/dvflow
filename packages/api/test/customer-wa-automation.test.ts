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

const ENC_KEY = btoa('0123456789abcdef0123456789abcdef')
const PROD_MTIX_ID = '33333333-3333-4333-8333-333333333333'
const PROD_OTHER_ID = '44444444-4444-4444-8444-444444444444'
const CS_DEVICE_ID = '55555555-5555-4555-8555-555555555555'
const RULE_ID = '66666666-6666-4666-8666-666666666666'
const JOB_ID = '77777777-7777-4777-8777-777777777777'

type TableStore = Record<string, Array<Record<string, unknown>>>

async function signToken(user: FakeUser, env: Awaited<ReturnType<typeof createTestEnv>>): Promise<string> {
  const signer = await createJwtSigner(env)
  return signer.mint({ userId: user.id, appRole: user.role, now: new Date('2026-12-15T08:00:00Z') })
}

function createCustomerWaDb(initial: Partial<TableStore> = {}) {
  const store: TableStore = {
    users: [],
    app_role_permissions: [...DEFAULT_ROLE_PERMISSIONS],
    user_product_access: [],
    products: [
      { id: PROD_MTIX_ID, code: 'MTIX', name: 'Marketing AI X', active: true },
      { id: PROD_OTHER_ID, code: 'KLSN', name: 'Kelas N', active: true },
    ],
    event_types: [
      { id: 'et-so', code: 'SO', name: 'Seminar Offline', kind: 'seminar', active: true },
      { id: 'et-wo', code: 'WO', name: 'Webinar Online', kind: 'webinar', active: true },
    ],
    fonnte_devices: [],
    product_fonnte_devices: [],
    customer_wa_rules: [],
    customer_wa_jobs: [],
    orders: [],
    ...initial,
  }

  let seq = 1
  const nextUuid = () => `bbbbbbbb-bbbb-4bbb-8bbb-${String(seq++).padStart(12, '0')}`
  const rpcCalls: Array<{ name: string; params: Record<string, unknown> }> = []
  let claimResponse: Record<string, unknown> = { jobs: [], auto_cancelled: 0, in_quiet_hours: false }

  function matchesFilter(row: Record<string, unknown>, query: Record<string, string>): boolean {
    for (const [key, cond] of Object.entries(query)) {
      if (key === 'order' || key === 'limit' || key === 'offset') continue
      if (cond.startsWith('eq.')) {
        if (String(row[key] ?? '') !== cond.slice(3)) return false
      } else if (cond.startsWith('is.')) {
        if (Boolean(row[key]) !== (cond.slice(3) === 'true')) return false
      } else if (cond.startsWith('ilike.*') && cond.endsWith('*')) {
        const needle = cond.slice(7, -1).toLowerCase()
        if (!String(row[key] ?? '').toLowerCase().includes(needle)) return false
      } else if (cond.startsWith('in.(') && cond.endsWith(')')) {
        const list = cond.slice(4, -1).split(',').map((s) => s.replace(/^"|"$/g, ''))
        if (!list.includes(String(row[key] ?? ''))) return false
      }
    }
    return true
  }

  const db: Db = {
    async rpc<T>(name: string, params: Record<string, unknown> = {}): Promise<T> {
      rpcCalls.push({ name, params })
      if (name === 'customer_wa_plan_event_jobs') return { planned: 1 } as T
      if (name === 'customer_wa_claim') return claimResponse as T
      if (name === 'customer_wa_mark') return { id: params['p_job_id'], status: params['p_status'], attempts: 1 } as T
      if (name === 'purge_expired_customer_wa_jobs') return 0 as T
      return {} as T
    },
    async selectRows<T>(table: string, query: Record<string, string> = {}): Promise<T[]> {
      const rows = (store[table] ?? []).filter((r) => matchesFilter(r, query))
      const offset = Number(query['offset'] ?? 0)
      const limit = Number(query['limit'] ?? rows.length)
      return rows.slice(offset, offset + limit) as T[]
    },
    async countRows(table: string, query: Record<string, string> = {}): Promise<number> {
      return (store[table] ?? []).filter((r) => matchesFilter(r, query)).length
    },
    async insertRow<T>(table: string, row: Record<string, unknown>): Promise<T> {
      const created = {
        id: nextUuid(),
        created_at: '2026-12-15T08:00:00Z',
        updated_at: '2026-12-15T08:00:00Z',
        ...row,
      }
      store[table] = store[table] ?? []
      store[table]!.push(created)
      return created as T
    },
    async updateRows(table: string, query: Record<string, string>, patch: Record<string, unknown>): Promise<void> {
      for (const row of store[table] ?? []) {
        if (matchesFilter(row, query)) Object.assign(row, patch)
      }
    },
    async deleteRows(table: string, query: Record<string, string>): Promise<void> {
      store[table] = (store[table] ?? []).filter((r) => !matchesFilter(r, query))
    },
  }

  return {
    db,
    store,
    rpcCalls,
    setClaimResponse(next: Record<string, unknown>) {
      claimResponse = next
    },
  }
}

describe('Customer WA Automation API & Dispatcher (A113)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('creates, lists, updates, and deletes rules while honoring product scope', async () => {
    const admin = fakeUser({ id: 'u-admin', role: 'admin', has_all_product_access: true })
    const pimpro = fakeUser({ id: 'u-pimpro', role: 'pimpro', has_all_product_access: false })
    const { db, store } = createCustomerWaDb({
      users: [admin, pimpro],
      user_product_access: [{ user_id: pimpro.id, product_code: 'MTIX' }],
    })
    const env = await createTestEnv({ INTEGRATION_ENCRYPTION_KEY: ENC_KEY })
    const api = createApi({ routes: ROUTES, env, db, now: () => new Date('2026-12-15T08:00:00Z') })
    const adminToken = await signToken(admin, env)
    const pimproToken = await signToken(pimpro, env)

    // Create rule
    const createRes = await api(makeRequest({
      method: 'POST',
      path: '/api/customer-wa/rules',
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        product_code: 'MTIX',
        event_type_code: 'SO',
        name: 'Tagihan Instan',
        trigger_type: 'order_created_pending',
        offset_minutes: 0,
        respect_quiet_hours: false,
        allowed_providers: ['scalev', 'orderonline'],
        message_template: 'Halo {nama}, bayar di {link_bayar}',
      },
    }))
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { ok: true; data: { rule: { id: string } } }
    expect(store['customer_wa_rules']).toHaveLength(1)

    // Pimpro with MTIX scope can read MTIX rules, blocked on KLSN
    const okList = await api(makeRequest({
      method: 'GET',
      path: '/api/customer-wa/rules?product=MTIX',
      headers: { authorization: `Bearer ${pimproToken}` },
    }))
    expect(okList.status).toBe(200)

    const blockedList = await api(makeRequest({
      method: 'GET',
      path: '/api/customer-wa/rules?product=KLSN',
      headers: { authorization: `Bearer ${pimproToken}` },
    }))
    expect(blockedList.status).toBe(403)

    // Update & delete
    const patchRes = await api(makeRequest({
      method: 'PATCH',
      path: `/api/customer-wa/rules/${created.data.rule.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      body: { is_active: false },
    }))
    expect(patchRes.status).toBe(200)
    expect(store['customer_wa_rules']![0]!['is_active']).toBe(false)

    const delRes = await api(makeRequest({
      method: 'DELETE',
      path: `/api/customer-wa/rules/${created.data.rule.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
    }))
    expect(delRes.status).toBe(200)
    expect(store['customer_wa_rules']).toHaveLength(0)
  })

  it('test-send fails closed when product has no CS device, and sends via assigned CS device when configured', async () => {
    const admin = fakeUser({ id: 'u-admin', role: 'admin', has_all_product_access: true })
    const encryptedToken = await encrypt('fonnte-cs-token-mtix', ENC_KEY)
    const { db, store } = createCustomerWaDb({
      users: [admin],
      customer_wa_rules: [{
        id: RULE_ID,
        product_id: PROD_MTIX_ID,
        event_type_code: 'SO',
        name: 'Konfirmasi Bayar',
        is_active: true,
        priority: 10,
        trigger_type: 'payment_confirmed',
        offset_minutes: 0,
        offset_days: 0,
        send_time_wib: null,
        respect_quiet_hours: false,
        allowed_providers: ['scalev'],
        attendance_filter: 'all',
        message_template: 'Halo {nama}, tiket: {link_tiket}',
        media_url: null,
      }],
    })
    const env = await createTestEnv({ INTEGRATION_ENCRYPTION_KEY: ENC_KEY })
    const api = createApi({ routes: ROUTES, env, db, now: () => new Date('2026-12-15T08:00:00Z') })
    const token = await signToken(admin, env)

    // Without assigned CS device -> 409 WA_DEVICE_NOT_CONFIGURED_FOR_PRODUCT
    const failRes = await api(makeRequest({
      method: 'POST',
      path: `/api/customer-wa/rules/${RULE_ID}/test-send`,
      headers: { authorization: `Bearer ${token}` },
      body: { target_phone: '081234567890' },
    }))
    expect(failRes.status).toBe(409)
    const failBody = (await failRes.json()) as { error: { code: string } }
    expect(failBody.error.code).toBe('WA_DEVICE_NOT_CONFIGURED_FOR_PRODUCT')

    // Assign CS device
    store['fonnte_devices']!.push({
      id: CS_DEVICE_ID,
      name: 'CS MTIX',
      purpose: 'cs',
      phone_number: '628111222333',
      token_encrypted: encryptedToken,
      is_active: true,
      last_status: 'connect',
    })
    store['product_fonnte_devices']!.push({ product_id: PROD_MTIX_ID, fonnte_device_id: CS_DEVICE_ID })

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: true, id: ['msg-test-1'] }), { status: 200 }),
    )

    const okRes = await api(makeRequest({
      method: 'POST',
      path: `/api/customer-wa/rules/${RULE_ID}/test-send`,
      headers: { authorization: `Bearer ${token}` },
      body: { target_phone: '081234567890' },
    }))
    expect(okRes.status).toBe(200)
    const okBody = (await okRes.json()) as { data: { sent: boolean; message_id: string; device_name: string } }
    expect(okBody.data.sent).toBe(true)
    expect(okBody.data.message_id).toBe('msg-test-1')
    expect(okBody.data.device_name).toBe('CS MTIX')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('dispatcher enforces X-WA-Cron-Secret, strict 1 Product = 1 CS Device, typing & random delay', async () => {
    const encryptedToken = await encrypt('cs-token-123', ENC_KEY)
    const { db, rpcCalls, setClaimResponse } = createCustomerWaDb({
      fonnte_devices: [{
        id: CS_DEVICE_ID,
        name: 'CS MTIX',
        purpose: 'cs',
        phone_number: '628111222333',
        token_encrypted: encryptedToken,
        is_active: true,
        last_status: 'connect',
      }],
      product_fonnte_devices: [{ product_id: PROD_MTIX_ID, fonnte_device_id: CS_DEVICE_ID }],
    })

    setClaimResponse({
      jobs: [
        {
          job_id: JOB_ID,
          order_id: 'SCV-1001',
          rule_id: RULE_ID,
          rule_name: 'Tiket',
          product_id: PROD_MTIX_ID,
          product_code: 'MTIX',
          product_name: 'Marketing AI X',
          trigger_type: 'payment_confirmed',
          target_phone: '081234567890',
          attempts: 1,
          max_attempts: 3,
          message_template: 'Halo {nama}, tiket: {link_tiket}',
          preset_message: null,
          media_url: null,
          customer_name: 'Rina',
          event_type: 'Seminar Offline',
          effective_batch: '60',
          effective_session: 'S1',
          effective_city: 'Jakarta',
          payment_link_url: null,
          order_source: 'orderonline',
          event_date: '2026-12-20',
          start_time: '09:00:00',
          event_location: 'Jakarta',
        },
        {
          job_id: '88888888-8888-4888-8888-888888888888',
          order_id: 'SCV-2002',
          rule_id: RULE_ID,
          rule_name: 'Tiket Lain',
          product_id: PROD_OTHER_ID, // NO CS DEVICE -> must fail closed!
          product_code: 'KLSN',
          product_name: 'Kelas N',
          trigger_type: 'payment_confirmed',
          target_phone: '081299990000',
          attempts: 1,
          max_attempts: 3,
          message_template: 'Halo {nama}',
          preset_message: null,
          media_url: null,
          customer_name: 'Budi',
          event_type: 'Seminar Offline',
          effective_batch: '1',
          effective_session: 'S1',
          effective_city: 'Bandung',
          payment_link_url: null,
          order_source: 'orderonline',
          event_date: null,
          start_time: null,
          event_location: null,
        },
      ],
      auto_cancelled: 0,
      in_quiet_hours: false,
    })

    const env = await createTestEnv({
      INTEGRATION_ENCRYPTION_KEY: ENC_KEY,
      WA_CRON_SECRET: 'super-cron-secret',
    })
    const api = createApi({ routes: ROUTES, env, db, now: () => new Date('2026-12-15T08:00:00Z') })

    // Missing secret -> 404
    const unauthRes = await api(makeRequest({ method: 'POST', path: '/api/internal/customer-wa/run' }))
    expect(unauthRes.status).toBe(404)

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: true, id: ['fonnte-999'] }), { status: 200 }),
    )

    const runRes = await api(makeRequest({
      method: 'POST',
      path: '/api/internal/customer-wa/run',
      headers: { 'x-wa-cron-secret': 'super-cron-secret' },
    }))
    expect(runRes.status).toBe(200)
    const summary = (await runRes.json()) as { data: { sent: number; failed: number } }
    expect(summary.data.sent).toBe(1)
    expect(summary.data.failed).toBe(1)

    // Verify Fonnte call used typing=true & delay=5-15 & rendered ticket URL
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const sentBody = String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)
    expect(sentBody).toContain('typing=true')
    expect(sentBody).toContain('delay=5-15')
    expect(sentBody).toContain('access%2FSCV%2F1001')

    // Verify fail-closed mark for KLSN (no retry spam)
    const failMark = rpcCalls.find(
      (c) => c.name === 'customer_wa_mark' && c.params['p_job_id'] === '88888888-8888-4888-8888-888888888888',
    )
    expect(failMark?.params['p_status']).toBe('failed')
    expect(failMark?.params['p_next_retry_at']).toBeNull()
  })

  it('cancels queued jobs, retries failed jobs, and returns order WA history', async () => {
    const admin = fakeUser({ id: 'u-admin', role: 'admin', has_all_product_access: true })
    const { db, store } = createCustomerWaDb({
      users: [admin],
      orders: [{
        order_id: 'SCV-1001',
        source: 'orderonline',
        provider: 'scalev',
        app_status: 'Paid',
        name: 'Rina',
        phone: '081234567890',
        product_code: 'MTIX',
        product_name: 'Marketing AI X',
        advertiser_code: '01',
      }],
      customer_wa_jobs: [{
        id: JOB_ID,
        order_id: 'SCV-1001',
        rule_id: null,
        product_id: PROD_MTIX_ID,
        trigger_type: 'event_reminder',
        sequence_key: '0',
        target_phone: '6281234567890',
        fonnte_device_id: null,
        scheduled_at: '2026-12-16T02:00:00Z',
        status: 'queued',
        attempts: 0,
        max_attempts: 3,
      }],
    })
    const env = await createTestEnv({ INTEGRATION_ENCRYPTION_KEY: ENC_KEY })
    const api = createApi({ routes: ROUTES, env, db, now: () => new Date('2026-12-15T08:00:00Z') })
    const token = await signToken(admin, env)

    const cancelRes = await api(makeRequest({
      method: 'POST',
      path: `/api/customer-wa/jobs/${JOB_ID}/cancel`,
      headers: { authorization: `Bearer ${token}` },
    }))
    expect(cancelRes.status).toBe(200)
    expect(store['customer_wa_jobs']![0]!['status']).toBe('cancelled')

    const retryRes = await api(makeRequest({
      method: 'POST',
      path: `/api/customer-wa/jobs/${JOB_ID}/retry`,
      headers: { authorization: `Bearer ${token}` },
    }))
    expect(retryRes.status).toBe(200)
    expect(store['customer_wa_jobs']![0]!['status']).toBe('queued')

    const histRes = await api(makeRequest({
      method: 'GET',
      path: '/api/customer-wa/orders/SCV-1001/history',
      headers: { authorization: `Bearer ${token}` },
    }))
    expect(histRes.status).toBe(200)
    const histBody = (await histRes.json()) as { data: { items: unknown[] } }
    expect(histBody.data.items).toHaveLength(1)
  })
})
