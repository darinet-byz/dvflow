import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../src/db/types'
import type { RouteContext } from '../src/router'
import {
  checkFonnteDeviceStatus,
  deleteFonnteDevice,
  fonnteDeviceWebhook,
  listFonnteDevices,
  resolveCsWaDeviceForProduct,
  saveFonnteDevice,
  saveProductFonnteDevice,
} from '../src/fonnte/devices'

function setup() {
  const devices: Record<string, unknown>[] = []
  const assignments: { product_id: string; fonnte_device_id: string; updated_by?: string }[] = []
  const waBotSettings: Record<string, unknown>[] = [{ id: 1, fonnte_token_encrypted: null }]
  const products = [
    { id: '11111111-1111-4111-8111-111111111111', code: 'MTIX', name: 'Master Tiktok', active: true },
    { id: '22222222-2222-4222-8222-222222222222', code: 'DIGI', name: 'Digital Bisnis', active: true },
  ]
  const user = { id: 'admin-1', role: 'admin', active: true }
  let perms = ['config.wa_bot', 'action.delete_master']

  const db = {
    selectRows: vi.fn(async (table: string, query: Record<string, string>) => {
      if (table === 'users') return [user]
      if (table === 'app_role_permissions') {
        return user.role === 'admin' ? perms.map((permission_key) => ({ permission_key })) : []
      }
      if (table === 'fonnte_devices') {
        return devices.filter(
          (row) =>
            (!query.id || `eq.${row.id}` === query.id) &&
            (!query.purpose || `eq.${row.purpose}` === query.purpose) &&
            (!query.is_active || (query.is_active === 'is.true' ? row.is_active === true : true)),
        )
      }
      if (table === 'product_fonnte_devices') {
        return assignments.filter(
          (row) =>
            (!query.product_id || `eq.${row.product_id}` === query.product_id) &&
            (!query.fonnte_device_id || `eq.${row.fonnte_device_id}` === query.fonnte_device_id),
        )
      }
      if (table === 'products') return products
      return []
    }),
    insertRow: vi.fn(async (table: string, row: Record<string, unknown>) => {
      if (table === 'product_fonnte_devices') {
        assignments.push(row as { product_id: string; fonnte_device_id: string })
        return row
      }
      const value = {
        id: crypto.randomUUID(),
        last_status: 'unknown',
        last_device_name: null,
        last_checked_at: null,
        created_at: new Date().toISOString(),
        ...row,
      }
      if (table === 'fonnte_devices') devices.push(value)
      return value
    }),
    updateRows: vi.fn(async (table: string, query: Record<string, string>, patch: Record<string, unknown>) => {
      if (table === 'wa_bot_settings') {
        Object.assign(waBotSettings[0]!, patch)
        return
      }
      if (table === 'product_fonnte_devices') {
        const found = assignments.find((row) => `eq.${row.product_id}` === query.product_id)
        if (found) Object.assign(found, patch)
        return
      }
      const found = devices.find((row) => `eq.${row.id}` === query.id)
      if (found) Object.assign(found, patch)
    }),
    deleteRows: vi.fn(async (table: string, query: Record<string, string>) => {
      if (table === 'product_fonnte_devices') {
        const idx = assignments.findIndex((row) => `eq.${row.product_id}` === query.product_id)
        if (idx !== -1) assignments.splice(idx, 1)
        return
      }
      const idx = devices.findIndex((row) => `eq.${row.id}` === query.id)
      if (idx !== -1) devices.splice(idx, 1)
    }),
    rpc: vi.fn(),
  } as unknown as Db

  const encryptionKey = btoa('f'.repeat(32))
  const context = {
    db,
    env: { INTEGRATION_ENCRYPTION_KEY: encryptionKey },
    claims: { sub: 'admin-1' },
    url: new URL('https://dvflow.test'),
    params: {},
    now: new Date('2026-12-15T06:00:00Z'),
  } as unknown as RouteContext

  function body(value: unknown) {
    context.request = new Request('https://dvflow.test', { method: 'POST', body: JSON.stringify(value) })
  }

  return {
    context,
    db,
    encryptionKey,
    devices,
    assignments,
    waBotSettings,
    products,
    user,
    setPerms: (next: string[]) => {
      perms = next
    },
    body,
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('Fonnte Device Registry & Fail-Closed Product Isolation (Fase 1)', () => {
  it('syncs active admin_bot token to wa_bot_settings, enforces single active admin_bot, and never exposes tokens', async () => {
    const { context, devices, waBotSettings, body } = setup()

    body({ name: 'Bot Citta Utama', purpose: 'admin_bot', phone_number: '081234567890', token: 'fonnte-bot-token', is_active: true })
    expect((await saveFonnteDevice(context)).status).toBe(201)
    expect(devices[0]!.phone_number).toBe('6281234567890')
    expect(waBotSettings[0]!.fonnte_token_encrypted).toBe(devices[0]!.token_encrypted)

    // Tolak admin_bot aktif kedua
    body({ name: 'Bot Kedua', purpose: 'admin_bot', token: 'another', is_active: true })
    await expect(saveFonnteDevice(context)).rejects.toMatchObject({ code: 'CODE_TAKEN' })

    // Daftar tidak membocorkan token terenkripsi maupun plaintext
    const listText = await (await listFonnteDevices(context)).text()
    expect(listText).toContain('"has_token":true')
    expect(listText).not.toContain('fonnte-bot-token')
    expect(listText).not.toContain('token_encrypted')
  })

  it('enforces strict 1-product = 1-CS-device isolation (fail-closed, zero cross-product fallback)', async () => {
    const { context, db, encryptionKey, devices, products, body } = setup()

    body({ name: 'Bot Internal', purpose: 'admin_bot', token: 'bot-secret', is_active: true })
    await saveFonnteDevice(context)
    const botId = String(devices[0]!.id)

    body({ name: 'CS MTIX', purpose: 'cs', phone_number: '628111222333', token: 'cs-mtix-secret', is_active: true })
    await saveFonnteDevice(context)
    const csMtixId = String(devices[1]!.id)

    // Tolak menugaskan device admin_bot ke produk
    context.params = { productId: products[0]!.id }
    body({ fonnte_device_id: botId })
    await expect(saveProductFonnteDevice(context)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })

    // Tugaskan CS MTIX ke produk MTIX
    body({ fonnte_device_id: csMtixId })
    expect((await saveProductFonnteDevice(context)).status).toBe(200)

    // Tidak boleh ubah CS MTIX jadi admin_bot saat masih ditugaskan
    context.params = { id: csMtixId }
    body({ name: 'CS MTIX', purpose: 'admin_bot', is_active: true })
    await expect(saveFonnteDevice(context)).rejects.toMatchObject({ code: 'MASTER_IN_USE' })

    // Resolver fail-closed:
    // 1. Produk MTIX berhasil resolve token CS-nya
    const resolved = await resolveCsWaDeviceForProduct(db, encryptionKey, products[0]!.id)
    expect(resolved.deviceId).toBe(csMtixId)
    expect(resolved.token).toBe('cs-mtix-secret')

    // 2. Produk DIGI belum punya nomor CS -> TOLAK KERAS (zero fallback ke CS MTIX maupun admin_bot!)
    await expect(resolveCsWaDeviceForProduct(db, encryptionKey, products[1]!.id)).rejects.toMatchObject({
      code: 'WA_DEVICE_NOT_CONFIGURED_FOR_PRODUCT',
    })

    // 3. Memaksa deviceId lain untuk produk MTIX -> 403 WA_DEVICE_PRODUCT_MISMATCH
    await expect(resolveCsWaDeviceForProduct(db, encryptionKey, products[0]!.id, botId)).rejects.toMatchObject({
      code: 'WA_DEVICE_PRODUCT_MISMATCH',
    })
  })

  it('checks Fonnte status read-only (/device) and returns webhook status/connect URLs', async () => {
    const { context, devices, body } = setup()
    body({ name: 'CS Cek', purpose: 'cs', token: 'cs-token-check', is_active: true })
    await saveFonnteDevice(context)
    const id = String(devices[0]!.id)
    context.params = { id }

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: true, device: '628999000111', name: 'HP CS 1', device_status: 'connect', quota: '990' })),
    )
    vi.stubGlobal('fetch', fetchMock)

    const checkRes = (await (await checkFonnteDeviceStatus(context)).json()) as { data: { status: string; device: { name: string } } }
    expect(checkRes.data.status).toBe('connect')
    expect(checkRes.data.device.name).toBe('HP CS 1')
    expect(devices[0]!.last_status).toBe('connect')
    expect(devices[0]!.phone_number).toBe('628999000111')

    const webhookRes = await fonnteDeviceWebhook(context)
    expect(webhookRes.headers.get('cache-control')).toBe('no-store')
    const webhookData = ((await webhookRes.json()) as { data: { statusUrl: string; connectUrl: string } }).data
    expect(webhookData.statusUrl).toContain(`/api/webhooks/fonnte/status/${id}/`)
    expect(webhookData.connectUrl).toContain(`/api/webhooks/fonnte/connect/${id}/`)

    expect((await deleteFonnteDevice(context)).status).toBe(200)
    expect(devices).toHaveLength(0)
  })
})
