import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../src/db/types'
import type { RouteContext } from '../src/router'
import {
  deleteScalevCoTemplate,
  deleteScalevConnection,
  listScalevCoTemplates,
  listScalevConnections,
  saveScalevCoTemplate,
  saveScalevConnection,
  scalevConnectionWebhook,
  testScalevConnectionHandler,
} from '../src/scalev/connections'

function setup() {
  const scalevRows: Record<string, unknown>[] = []
  const ooRows: Record<string, unknown>[] = []
  const templateRows: Record<string, unknown>[] = []
  const products = [{ id: '11111111-1111-4111-8111-111111111111', code: 'MTIX', name: 'Master Tiktok', active: true }]
  const eventTypes = [{ code: 'SO', name: 'Seminar Offline', active: true }]
  const user = { id: 'admin-1', role: 'admin', active: true }
  const perms = ['config.integrasi', 'action.delete_master']

  const db = {
    selectRows: vi.fn(async (table: string, query: Record<string, string>) => {
      if (table === 'users') return [user]
      if (table === 'app_role_permissions') {
        return user.role === 'admin' ? perms.map((permission_key) => ({ permission_key })) : []
      }
      if (table === 'orderonline_connections') {
        return ooRows.filter((row) => !query.slug || `eq.${row.slug}` === query.slug)
      }
      if (table === 'scalev_connections') {
        return scalevRows.filter(
          (row) =>
            (!query.id || `eq.${row.id}` === query.id) &&
            (!query.slug || `eq.${row.slug}` === query.slug),
        )
      }
      if (table === 'scalev_co_templates') {
        return templateRows.filter(
          (row) =>
            (!query.product_id || `eq.${row.product_id}` === query.product_id) &&
            (!query.event_type_code || `eq.${row.event_type_code}` === query.event_type_code),
        )
      }
      if (table === 'products') return products
      if (table === 'event_types') return eventTypes
      return []
    }),
    insertRow: vi.fn(async (table: string, row: Record<string, unknown>) => {
      const value = { id: crypto.randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...row }
      if (table === 'scalev_connections') scalevRows.push(value)
      if (table === 'scalev_co_templates') templateRows.push(value)
      return value
    }),
    updateRows: vi.fn(async (table: string, query: Record<string, string>, patch: Record<string, unknown>) => {
      const target = table === 'scalev_co_templates' ? templateRows : scalevRows
      const found = target.find((row) => `eq.${row.id}` === query.id)
      if (found) Object.assign(found, patch)
    }),
    deleteRows: vi.fn(async (table: string, query: Record<string, string>) => {
      const target = table === 'scalev_co_templates' ? templateRows : scalevRows
      const idx = target.findIndex((row) => `eq.${row.id}` === query.id)
      if (idx !== -1) target.splice(idx, 1)
    }),
    rpc: vi.fn(),
  } as unknown as Db

  const context = {
    db,
    env: { INTEGRATION_ENCRYPTION_KEY: btoa('k'.repeat(32)) },
    claims: { sub: 'admin-1' },
    url: new URL('https://dvflow.test'),
    params: {},
    now: new Date('2026-12-15T06:00:00Z'),
  } as unknown as RouteContext

  function body(value: unknown) {
    context.request = new Request('https://dvflow.test', { method: 'POST', body: JSON.stringify(value) })
  }

  return { context, scalevRows, ooRows, templateRows, user, products, body }
}

afterEach(() => vi.unstubAllGlobals())

describe('Scalev connections & CO templates (Fase 1)', () => {
  it('encrypts sk_/sfpk_/signing secret, masks list output, validates cross-provider slug & rejects OTS', async () => {
    const { context, scalevRows, ooRows, body } = setup()
    ooRows.push({ id: 'oo-1', slug: 'SOLO' })

    // Tolak slug OTS
    body({ name: 'Bad', slug: 'OTS', active: true })
    await expect(saveScalevConnection(context)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })

    // Tolak tabrakan slug dengan OrderOnline
    body({ name: 'Clash', slug: 'SOLO', active: true })
    await expect(saveScalevConnection(context)).rejects.toMatchObject({ code: 'CODE_TAKEN' })

    // Simpan koneksi valid
    body({
      name: 'Scalev Utama',
      slug: 'SC1',
      active: true,
      api_key: 'sk_live_secret_123',
      storefront_key: 'sfpk_pub_456',
      platform_fee_percent: 1.5,
      allowed_origins: ['https://brandA.com/', 'https://brandB.com'],
    })
    const created = await saveScalevConnection(context)
    expect(created.status).toBe(201)
    expect(scalevRows).toHaveLength(1)
    expect(JSON.stringify(scalevRows)).not.toContain('sk_live_secret_123')
    expect(JSON.stringify(scalevRows)).not.toContain('sfpk_pub_456')

    const listText = await (await listScalevConnections(context)).text()
    expect(listText).toContain('"has_api_key":true')
    expect(listText).toContain('"has_storefront_key":true')
    expect(listText).toContain('"platform_fee_percent":1.5')
    expect(listText).not.toContain('encrypted')
    expect(listText).not.toContain('webhook_secret')

    // Edit tanpa mengubah key mempertahankan ciphertext & menolak perubahan slug
    const savedId = String(scalevRows[0]!.id)
    const encryptedApiKey = scalevRows[0]!.api_key_encrypted
    context.params = { id: savedId }
    body({ name: 'Scalev Utama', slug: 'SC2', active: true })
    await expect(saveScalevConnection(context)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })

    body({ name: 'Scalev Utama Rev', slug: 'SC1', active: true, api_key: '', platform_fee_percent: 2 })
    expect((await saveScalevConnection(context)).status).toBe(200)
    expect(scalevRows[0]!.api_key_encrypted).toBe(encryptedApiKey)

    // Webhook info mengembalikan URL + redirectUrl + signing_secret dengan Cache-Control: no-store
    const webhookRes = await scalevConnectionWebhook(context)
    expect(webhookRes.headers.get('cache-control')).toBe('no-store')
    const webhookData = ((await webhookRes.json()) as { data: { url: string; redirectUrl: string; signing_secret: string } }).data
    expect(webhookData.url).toBe(`https://dvflow.test/api/webhooks/scalev/${savedId}`)
    expect(webhookData.redirectUrl).toBe('https://dvflow.test/access/SC1/{{order_id}}')
    expect(webhookData.signing_secret.length).toBeGreaterThanOrEqual(32)
  })

  it('tests Scalev API Key against /v3/stores/simplified and auto-fills store metadata without leaking secret', async () => {
    const { context, scalevRows, body } = setup()
    body({ name: 'Scalev Tes', slug: 'SC2', active: true, api_key: 'sk_test_xyz' })
    await saveScalevConnection(context)
    context.params = { id: String(scalevRows[0]!.id) }

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: 88, unique_id: 'store_abc123', name: 'Toko Utama', domain: 'utama.scalev.id' }] })),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await testScalevConnectionHandler(context)
    const text = await res.text()
    expect(text).toContain('"connected":true')
    expect(text).not.toContain('sk_test_xyz')
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.scalev.com/v3/stores/simplified')
    expect(fetchMock.mock.calls[0]![1].headers.Authorization).toBe('Bearer sk_test_xyz')
    expect(scalevRows[0]!.store_unique_id).toBe('store_abc123')
    expect(scalevRows[0]!.store_domain).toBe('utama.scalev.id')

    // 401 ditangani bersih
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ message: 'Invalid API key' }), { status: 401 }))
    const failed = (await (await testScalevConnectionHandler(context)).json()) as { data: { connected: boolean } }
    expect(failed.data.connected).toBe(false)
  })

  it('manages CO Page templates per product x event_type and enforces RBAC', async () => {
    const { context, scalevRows, templateRows, products, user, body } = setup()
    body({ name: 'Scalev CO', slug: 'SC3', active: true })
    await saveScalevConnection(context)
    const connId = String(scalevRows[0]!.id)

    body({
      product_id: products[0]!.id,
      event_type_code: 'SO',
      scalev_connection_id: connId,
      name: 'CO Seminar MTIX',
      default_price: 150000,
      html_template: '<div>Checkout {{kota}}</div>',
      active: true,
    })
    expect((await saveScalevCoTemplate(context)).status).toBe(201)
    expect(templateRows).toHaveLength(1)

    // Upsert untuk product_id + event_type_code yang sama mengupdate baris yang ada
    body({
      product_id: products[0]!.id,
      event_type_code: 'SO',
      scalev_connection_id: connId,
      name: 'CO Seminar MTIX v2',
      default_price: 175000,
      html_template: '<div>Checkout v2</div>',
      active: true,
    })
    expect((await saveScalevCoTemplate(context)).status).toBe(200)
    expect(templateRows).toHaveLength(1)
    expect(templateRows[0]!.default_price).toBe(175000)

    const listed = (await (await listScalevCoTemplates(context)).json()) as { data: { rows: unknown[] } }
    expect(listed.data.rows).toHaveLength(1)

    context.params = { id: String(templateRows[0]!.id) }
    expect((await deleteScalevCoTemplate(context)).status).toBe(200)
    expect(templateRows).toHaveLength(0)

    context.params = { id: connId }
    expect((await deleteScalevConnection(context)).status).toBe(200)

    // Non-admin ditolak
    user.role = 'member'
    await expect(listScalevConnections(context)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
