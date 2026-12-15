import { afterEach, describe, expect, it, vi } from 'vitest'
import { encrypt, hash } from '../src/integrations/crypto'
import type { Db } from '../src/db/types'
import { createApi } from '../src/router'
import { ROUTES } from '../src/routes'
import { createTestEnv, makeRequest } from './helpers'

const ENC_KEY = btoa('0123456789abcdef0123456789abcdef')
const DEVICE_ID = '55555555-5555-4555-8555-555555555555'
const JOB_ID = '77777777-7777-4777-8777-777777777777'
const WEBHOOK_SECRET = 'aabbccddeeff00112233445566778899'

function createWebhookDb(store: Record<string, Array<Record<string, unknown>>>): Db {
  function matches(row: Record<string, unknown>, query: Record<string, string>): boolean {
    for (const [key, cond] of Object.entries(query)) {
      if (key === 'order' || key === 'limit' || key === 'offset') continue
      if (cond.startsWith('eq.') && String(row[key] ?? '') !== cond.slice(3)) return false
      if (cond.startsWith('is.') && Boolean(row[key]) !== (cond.slice(3) === 'true')) return false
    }
    return true
  }
  return {
    async rpc<T>(): Promise<T> { return {} as T },
    async selectRows<T>(table: string, query: Record<string, string> = {}): Promise<T[]> {
      return (store[table] ?? []).filter((r) => matches(r, query)) as T[]
    },
    async countRows(table: string, query: Record<string, string> = {}): Promise<number> {
      return (store[table] ?? []).filter((r) => matches(r, query)).length
    },
    async insertRow<T>(table: string, row: Record<string, unknown>): Promise<T> {
      store[table] = store[table] ?? []
      store[table]!.push(row)
      return row as T
    },
    async updateRows(table: string, query: Record<string, string>, patch: Record<string, unknown>): Promise<void> {
      for (const row of store[table] ?? []) {
        if (matches(row, query)) Object.assign(row, patch)
      }
    },
    async deleteRows(): Promise<void> {},
  }
}

describe('Fonnte Status & Connect Webhooks (A113)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('rejects invalid secret with 404 and updates delivery status monotonically', async () => {
    const secretHash = await hash(WEBHOOK_SECRET)
    const store: Record<string, Array<Record<string, unknown>>> = {
      fonnte_devices: [{
        id: DEVICE_ID,
        name: 'CS MTIX',
        purpose: 'cs',
        phone_number: '628111222333',
        webhook_secret_hash: secretHash,
        last_status: 'connect',
      }],
      customer_wa_jobs: [{
        id: JOB_ID,
        status: 'sent',
        fonnte_device_id: DEVICE_ID,
        fonnte_message_id: 'msg-101',
        sent_at: '2026-12-15T08:00:00Z',
        delivered_at: null,
        read_at: null,
      }],
    }
    const env = await createTestEnv({ INTEGRATION_ENCRYPTION_KEY: ENC_KEY })
    const api = createApi({ routes: ROUTES, env, db: createWebhookDb(store), now: () => new Date('2026-12-15T08:05:00Z') })

    // Wrong secret -> 404
    const badRes = await api(makeRequest({
      method: 'POST',
      path: `/api/webhooks/fonnte/status/${DEVICE_ID}/wrong-secret`,
      body: { id: 'msg-101', status: 'delivered' },
    }))
    expect(badRes.status).toBe(404)

    // Delivered
    const delivRes = await api(makeRequest({
      method: 'POST',
      path: `/api/webhooks/fonnte/status/${DEVICE_ID}/${WEBHOOK_SECRET}`,
      body: { id: 'msg-101', status: 'delivered' },
    }))
    expect(delivRes.status).toBe(200)
    expect(store['customer_wa_jobs']![0]!['status']).toBe('delivered')
    expect(store['customer_wa_jobs']![0]!['delivered_at']).toBe('2026-12-15T08:05:00.000Z')

    // Read
    const readRes = await api(makeRequest({
      method: 'POST',
      path: `/api/webhooks/fonnte/status/${DEVICE_ID}/${WEBHOOK_SECRET}`,
      body: { id: 'msg-101', status: 'read' },
    }))
    expect(readRes.status).toBe(200)
    expect(store['customer_wa_jobs']![0]!['status']).toBe('read')
    expect(store['customer_wa_jobs']![0]!['read_at']).toBe('2026-12-15T08:05:00.000Z')

    // Late out-of-order 'delivered' must NOT downgrade 'read'
    const lateRes = await api(makeRequest({
      method: 'POST',
      path: `/api/webhooks/fonnte/status/${DEVICE_ID}/${WEBHOOK_SECRET}`,
      body: { id: 'msg-101', status: 'delivered' },
    }))
    expect(lateRes.status).toBe(200)
    expect(store['customer_wa_jobs']![0]!['status']).toBe('read')
  })

  it('updates device connection status and alerts admin WA group on disconnect', async () => {
    const secretHash = await hash(WEBHOOK_SECRET)
    const botTokenEncrypted = await encrypt('admin-bot-token', ENC_KEY)
    const store: Record<string, Array<Record<string, unknown>>> = {
      fonnte_devices: [{
        id: DEVICE_ID,
        name: 'CS MTIX',
        purpose: 'cs',
        phone_number: '628111222333',
        webhook_secret_hash: secretHash,
        last_status: 'connect',
      }],
      wa_bot_settings: [{ id: 1, fonnte_token_encrypted: botTokenEncrypted }],
      wa_product_groups: [{ fonnte_group_id: '1203630001@g.us', is_active: true }],
    }
    const env = await createTestEnv({ INTEGRATION_ENCRYPTION_KEY: ENC_KEY })
    const api = createApi({ routes: ROUTES, env, db: createWebhookDb(store), now: () => new Date('2026-12-15T08:10:00Z') })

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: true, id: ['alert-1'] }), { status: 200 }),
    )

    const res = await api(makeRequest({
      method: 'POST',
      path: `/api/webhooks/fonnte/connect/${DEVICE_ID}/${WEBHOOK_SECRET}`,
      body: { status: 'disconnect', reason: 'logout from phone' },
    }))
    expect(res.status).toBe(200)
    expect(store['fonnte_devices']![0]!['last_status']).toBe('disconnect')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const sentBody = String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)
    expect(sentBody).toContain('Scan+QR+ulang')
  })
})
