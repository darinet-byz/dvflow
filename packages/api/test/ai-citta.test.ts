import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createFakeState,
  createTestApi,
  fakeUser,
  loginAndGetToken,
  makeRequest,
  readBody,
  sampleConfig,
} from './helpers'

const ENCRYPTION_KEY = btoa('0123456789abcdef0123456789abcdef')
const PRODUCT_ID = '22222222-2222-2222-2222-222222222222'
const GROUP_ID = '111@g.us'
const WEBHOOK_SECRET = 'webhook-rahasia-citta'

const ADD_AI_REPLY = {
  items: [
    {
      category: null,
      event_date: '2026-11-30',
      start_time: '09:00',
      city: 'Pekalongan',
      location: 'Hotel Aston Pekalongan',
    },
  ],
  issues: [],
}

const DELETE_AI_REPLY = {
  match: {
    event_date: '2026-11-30',
    start_time: null,
    city: 'Pekalongan',
    location: null,
  },
  issues: [],
}

async function setup(options: { now?: () => Date } = {}) {
  const state = createFakeState({
    users: [fakeUser({ role: 'owner', username: 'owner1' })],
    config: sampleConfig(),
  })
  state.waProductGroups.push({
    id: 'group-1',
    product_id: PRODUCT_ID,
    fonnte_group_id: GROUP_ID,
    is_active: true,
    ai_enabled: true,
  })
  state.productAdvertisers.push({
    product_id: PRODUCT_ID,
    advertiser_id: '33333333-3333-3333-3333-333333333333',
  })

  const { api } = await createTestApi(state, {
    env: {
      INTEGRATION_ENCRYPTION_KEY: ENCRYPTION_KEY,
      WA_FONNTE_BASE_URL: 'https://fonnte.test',
      FONNTE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    },
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const { accessToken } = await loginAndGetToken(api, 'owner1')
  const request = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT', path: string, body?: unknown) =>
    api(makeRequest({
      method,
      path,
      headers: { authorization: `Bearer ${accessToken}` },
      ...(body === undefined ? {} : { body }),
    }))

  await request('PUT', '/api/wa-bot/settings', { fonnte_token: 'fonnte-token-12345678' })
  await request('PUT', '/api/ai/settings', {
    enabled: true,
    base_url: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    api_key: 'sk-test-key-12345678',
  })

  return { state, api, request }
}

function webhook(api: Awaited<ReturnType<typeof setup>>['api'], body: Record<string, unknown>, secret = WEBHOOK_SECRET) {
  return api(makeRequest({
    method: 'POST',
    path: `/api/webhooks/fonnte/${secret}`,
    body,
    origin: null,
  }))
}

type Captured = { url: string; body: string }

function stubAi(aiReply: unknown, options: { fail?: boolean } = {}) {
  const calls: Captured[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const body = typeof init?.body === 'string' ? init.body : ''
    calls.push({ url, body })

    if (url.endsWith('/chat/completions')) {
      if (options.fail === true) {
        return new Response(JSON.stringify({ error: { message: 'invalid api key' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({
        model: 'deepseek-flash',
        choices: [{ message: { content: JSON.stringify(aiReply) } }],
        usage: { prompt_tokens: 120, completion_tokens: 40 },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }

    if (url.endsWith('/send')) {
      return new Response(JSON.stringify({ status: true, id: ['fonnte-1'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, calls }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('A82/A84/A86/A102: Citta AI', () => {
  it('tanpa //add atau //delete tidak memanggil AI dan tidak menulis apa pun', async () => {
    const { api, state } = await setup()
    const { fetchMock } = stubAi(ADD_AI_REPLY)

    const response = await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: 'halo, ini cuma obrolan biasa',
      inboxid: 'biasa-1',
    })

    expect(response.status).toBe(200)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(state.aiDrafts).toHaveLength(0)
    expect(state.waAiInbox).toHaveLength(0)
    expect(state.aiRuns).toHaveLength(0)
  })

  it('secret webhook salah ditolak 404', async () => {
    const { api } = await setup()
    const response = await webhook(api, { sender: GROUP_ID, message: '//add x' }, 'salah')
    expect(response.status).toBe(404)
  })

  it('//add membuat preview dari produk grup, lalu //ya menyimpan dengan kota', async () => {
    const { api, state } = await setup()
    const { calls } = stubAi(ADD_AI_REPLY)

    const added = await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//add jadwal terbaru\nPEKALONGAN\n30 Nov 2026\n09.00 WIB\nHotel Aston Pekalongan',
      inboxid: 'add-1',
    })
    expect(added.status).toBe(200)
    expect(state.aiDrafts).toHaveLength(1)
    expect(state.aiDrafts[0]?.['status']).toBe('pending')
    expect(state.aiRuns).toHaveLength(1)

    const payload = state.aiDrafts[0]?.['payload'] as { items: Array<Record<string, unknown>> }
    expect(payload.items[0]).toMatchObject({
      category: 'Seminar',
      category_source: 'location',
      event_date: '2026-11-30',
      start_time: '09:00',
      city: 'Pekalongan',
      location: 'Hotel Aston Pekalongan',
      valid: true,
    })

    const preview = new URLSearchParams(calls.find((call) => call.url.endsWith('/send'))?.body ?? '').get('message') ?? ''
    expect(preview).toContain('Cek dulu')
    expect(preview).toContain('Hotel Aston Pekalongan')
    expect(preview).toContain('Kota: Pekalongan')
    expect(preview).toContain('Seminar')
    expect(preview).toContain('*//ya*')
    expect(preview).toContain('*//batal*')

    const confirmed = await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//ya',
      inboxid: 'add-2',
    })
    expect(confirmed.status).toBe(200)
    expect(state.eventCalendar).toHaveLength(1)
    expect(state.eventCalendar[0]).toMatchObject({
      product_code: 'BM',
      category: 'Seminar',
      event_date: '2026-11-30',
      city: 'Pekalongan',
      source: 'ai',
    })
    expect(state.aiDrafts[0]?.['status']).toBe('confirmed')
  })

  it('webhook yang sama (inboxid sama) tidak membuat draft kedua', async () => {
    const { api, state } = await setup()
    stubAi(ADD_AI_REPLY)
    const body = {
      sender: GROUP_ID,
      member: '628111',
      message: '//add 30 Nov 2026 09.00 Hotel Aston Pekalongan',
      inboxid: 'same-inbox',
    }

    await webhook(api, body)
    await webhook(api, body)

    expect(state.aiDrafts).toHaveLength(1)
    expect(state.waAiInbox).toHaveLength(1)
  })

  it('grup tanpa ai_enabled diabaikan', async () => {
    const { api, state } = await setup()
    state.waProductGroups[0]!['ai_enabled'] = false
    const { fetchMock } = stubAi(ADD_AI_REPLY)

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//add 30 Nov 2026 09.00 Hotel',
      inboxid: 'off-1',
    })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(state.aiDrafts).toHaveLength(0)
  })

  it('//delete menampilkan kandidat produk grup, lalu //ya menghapus dan menyimpan snapshot', async () => {
    const { api, state } = await setup()
    state.eventCalendar.push({
      id: 'event-1',
      product_code: 'BM',
      category: 'Seminar',
      event_date: '2026-11-30',
      start_time: '09:00:00',
      location: 'Hotel Aston Pekalongan',
      city: 'Pekalongan',
      source: 'manual',
    })
    stubAi(DELETE_AI_REPLY)

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//delete 30 Nov 2026 Pekalongan',
      inboxid: 'del-1',
    })
    expect(state.aiDrafts).toHaveLength(1)
    const payload = state.aiDrafts[0]?.['payload'] as { candidates: Array<Record<string, unknown>> }
    expect(payload.candidates[0]?.['id']).toBe('event-1')

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//ya',
      inboxid: 'del-2',
    })

    expect(state.eventCalendar).toHaveLength(0)
    expect(state.aiDrafts[0]?.['status']).toBe('confirmed')
    const snapshot = state.aiDrafts[0]?.['deleted_snapshot'] as Array<Record<string, unknown>>
    expect(snapshot[0]?.['id']).toBe('event-1')
  })

  it('event yang punya deadline iklan tidak dibuatkan draft hapus', async () => {
    const { api, state } = await setup()
    state.eventCalendar.push({
      id: 'event-2',
      product_code: 'BM',
      category: 'Seminar',
      event_date: '2026-11-30',
      start_time: '09:00:00',
      location: 'Hotel Aston Pekalongan',
      city: 'Pekalongan',
    })
    state.adCalendar.push({
      id: 'ad-1',
      event_id: 'event-2',
      advertiser_id: '33333333-3333-3333-3333-333333333333',
      product_code: 'BM',
      batch: '12',
      deadline_date: '2026-11-20',
      source: 'manual',
    })
    const { calls } = stubAi(DELETE_AI_REPLY)

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//delete 30 Nov 2026',
      inboxid: 'del-ad-1',
    })

    expect(state.eventCalendar).toHaveLength(1)
    expect(state.aiDrafts).toHaveLength(0)
    expect(calls.some((call) => call.url.endsWith('/send') && call.body.includes('deadline+iklan'))).toBe(true)
  })

  it('A84: event dengan deadline otomatis AI tetap bisa dihapus', async () => {
    const { api, state } = await setup()
    state.eventCalendar.push({
      id: 'event-3',
      product_code: 'BM',
      category: 'Seminar',
      event_date: '2026-11-30',
      start_time: '09:00:00',
      location: 'Hotel Aston Pekalongan',
      city: 'Pekalongan',
    })
    state.adCalendar.push({
      id: 'ad-2',
      event_id: 'event-3',
      advertiser_id: null,
      product_code: 'BM',
      batch: '?',
      deadline_date: '2026-11-16',
      source: 'ai',
    })
    stubAi(DELETE_AI_REPLY)

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//delete 30 Nov 2026',
      inboxid: 'del-ad-ai',
    })

    expect(state.aiDrafts).toHaveLength(1)
    const payload = state.aiDrafts[0]?.['payload'] as { candidates: Array<Record<string, unknown>> }
    expect(payload.candidates[0]?.['id']).toBe('event-3')
    expect(payload.candidates[0]?.['blocked']).toBe(false)
  })

  it('API key ditolak -> tidak ada draft, kegagalan dicatat', async () => {
    const { api, state } = await setup()
    stubAi({}, { fail: true })

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//add 30 Nov 2026 09.00 Hotel Aston Pekalongan',
      inboxid: 'fail-1',
    })

    expect(state.aiDrafts).toHaveLength(0)
    expect(state.aiRuns[0]?.['status']).toBe('failed')
  })

  it('settings hanya bisa dibuka pemegang config.ai_citta dan key tidak dikembalikan', async () => {
    const state = createFakeState({
      users: [fakeUser({ role: 'admin', username: 'admin1' })],
      config: sampleConfig(),
      rolePermissions: [{ role_id: 'admin', permission_key: 'config.wa_bot' }],
    })
    const { api } = await createTestApi(state, { env: { INTEGRATION_ENCRYPTION_KEY: ENCRYPTION_KEY } })
    const { accessToken } = await loginAndGetToken(api, 'admin1')
    const request = (method: 'GET' | 'PUT', path: string, body?: unknown) =>
      api(makeRequest({ method, path, headers: { authorization: `Bearer ${accessToken}` }, ...(body === undefined ? {} : { body }) }))

    expect((await request('GET', '/api/ai/settings')).status).toBe(403)
    expect((await request('PUT', '/api/ai/settings', { api_key: 'sk-test-key-12345678' })).status).toBe(403)

    const owner = await setup()
    const response = await owner.request('GET', '/api/ai/settings')
    expect(response.status).toBe(200)
    const body = await readBody<{ data: { enabled: boolean; has_key: boolean } }>(response)
    expect(body.data).toMatchObject({ enabled: true, has_key: true })
    expect(JSON.stringify(body)).not.toContain('sk-test-key')
    expect(JSON.stringify(body)).not.toContain('api_key_encrypted')
  })

  it('tes koneksi mengembalikan hasil provider tanpa membocorkan key', async () => {
    const { request } = await setup()
    const { calls } = stubAi(ADD_AI_REPLY)

    const response = await request('POST', '/api/ai/settings/test', {})
    expect(response.status).toBe(200)
    const body = await readBody<{ data: { ok: boolean; model: string; reply: string | null } }>(response)
    expect(body.data.ok).toBe(true)
    expect(body.data.model).toBe('deepseek-flash')
    expect(String(body.data.reply)).toContain('"items"')
    expect(JSON.stringify(body)).not.toContain('sk-test-key')

    const call = calls.find((item) => item.url.endsWith('/chat/completions'))
    expect(call?.body).not.toContain('sk-test-key-12345678')
  })

  it('grup yang terhubung ke dua produk ditolak dengan pesan', async () => {
    const { api, state } = await setup()
    state.waProductGroups.push({
      id: 'group-2',
      product_id: '11111111-1111-1111-1111-111111111111',
      fonnte_group_id: GROUP_ID,
      is_active: true,
      ai_enabled: true,
    })
    const { calls } = stubAi(ADD_AI_REPLY)

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//add 30 Nov 2026 09.00 Hotel',
      inboxid: 'amb-1',
    })

    expect(state.aiDrafts).toHaveLength(0)
    expect(calls.some((call) => call.url.endsWith('/send') && call.body.includes('lebih+dari+satu+produk'))).toBe(true)
  })

  it('A84: konfirmasi //add membuat deadline iklan H-21 dari event paling awal', async () => {
    const { api, state } = await setup()
    stubAi({
      batch: '61',
      advertiser_codes: ['01'],
      items: [
        { category: 'Seminar', event_date: '2026-12-01', start_time: '09:00', city: 'Tegal', location: 'Hotel Prime Tegal' },
        { category: 'Seminar', event_date: '2026-12-02', start_time: '09:00', city: 'Purwakarta', location: 'Hotel Harper Purwakarta' },
      ],
      issues: [],
    })

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//add batch 61 untuk Zul',
      inboxid: 'ads-1',
    })
    expect(state.aiDrafts).toHaveLength(1)
    expect(state.aiDrafts[0]?.['payload']).toMatchObject({ batch: '61', advertiser_codes: ['01'] })

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//ya',
      inboxid: 'ads-2',
    })

    expect(state.eventCalendar).toHaveLength(2)
    expect(state.adCalendar).toHaveLength(1)
    expect(state.adCalendar[0]).toMatchObject({
      advertiser_id: '33333333-3333-3333-3333-333333333333',
      product_code: 'BM',
      batch: '61',
      deadline_date: '2026-11-10',
      source: 'ai',
    })
  })

  it('A84: batch/pengiklan tidak disebut tetap disimpan dengan tanda belum lengkap', async () => {
    const { api, state } = await setup()
    stubAi({
      items: [
        { category: 'Seminar', event_date: '2026-12-03', start_time: '09:00', city: 'Garut', location: 'Hotel Fave Garut' },
      ],
      issues: [],
    })

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//add jadwal Garut',
      inboxid: 'inc-1',
    })
    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//ya',
      inboxid: 'inc-2',
    })

    expect(state.eventCalendar).toHaveLength(1)
    expect(state.adCalendar).toHaveLength(1)
    expect(state.adCalendar[0]).toMatchObject({
      advertiser_id: null,
      batch: '?',
      source: 'ai',
    })
  })

  it('A84: konfirmasi dari dashboard menyimpan draft dan mengirim ringkasan ke grup', async () => {
    const { api, state, request } = await setup()
    const { calls } = stubAi({
      batch: '61',
      advertiser_codes: ['01'],
      items: [
        { category: 'Seminar', event_date: '2026-12-04', start_time: '09:00', city: 'Bandung', location: 'Hotel Fave Bandung' },
      ],
      issues: [],
    })

    await webhook(api, {
      sender: GROUP_ID,
      member: '628111',
      message: '//add batch 61 untuk Zul',
      inboxid: 'dash-1',
    })
    const draftId = String(state.aiDrafts[0]?.['id'])

    const response = await request('POST', `/api/ai/drafts/${draftId}/confirm`)
    expect(response.status).toBe(200)
    const body = await readBody<{ data: { status: string; saved: number; ad_calendar_saved: number; group_message_sent: boolean } }>(response)
    expect(body.data).toMatchObject({ status: 'CONFIRMED', saved: 1, ad_calendar_saved: 1, group_message_sent: true })
    expect(state.adCalendar).toHaveLength(1)
    expect(calls.some((call) => call.url.endsWith('/send'))).toBe(true)
  })

  it('A86/A102: inboxid numerik positif membuat //ya berulang tetap diproses', async () => {
    const { api, state } = await setup()
    stubAi(ADD_AI_REPLY)

    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add 30 Nov 2026 09.00 Hotel Aston Pekalongan', inboxid: 7001, timestamp: 1795000000 })
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//ya', inboxid: 7002, timestamp: 1795000005 })

    stubAi({
      items: [
        { category: 'Seminar', event_date: '2026-12-01', start_time: '09:00', city: 'Tegal', location: 'Hotel Prime Biz Tegal' },
      ],
      issues: [],
    })
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add 1 Des 2026 09.00 Hotel Prime Biz Tegal', inboxid: 7003, timestamp: 1795000060 })
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//ya', inboxid: 7004, timestamp: 1795000065 })

    expect(state.waAiInbox.map((row) => row['inbox_id'])).toEqual([
      'inbox:7001',
      'inbox:7002',
      'inbox:7003',
      'inbox:7004',
    ])
    expect(state.aiDrafts).toHaveLength(2)
    expect(state.aiDrafts.every((draft) => draft['status'] === 'confirmed')).toBe(true)
  })

  it('A102: inboxid=0 dan "0" TIDAK menghasilkan inbox:0 sehingga //add lalu //ya dan perintah berikutnya tetap jalan', async () => {
    const { api, state } = await setup()
    stubAi(ADD_AI_REPLY)

    await webhook(api, { sender: GROUP_ID, member: '164669213913286@lid', message: '//add 30 Nov 2026 09.00 Hotel Aston Pekalongan', inboxid: 0, timestamp: 1795000000 })
    await webhook(api, { sender: GROUP_ID, member: '164669213913286@lid', message: '//ya', inboxid: 0, timestamp: 1795000005 })

    stubAi({
      items: [
        { category: 'Seminar', event_date: '2026-12-01', start_time: '09:00', city: 'Tegal', location: 'Hotel Prime Biz Tegal' },
      ],
      issues: [],
    })
    await webhook(api, { sender: GROUP_ID, member: '164669213913286@lid', message: '//add 1 Des 2026 09.00 Hotel Prime Biz Tegal', inboxid: '0', timestamp: 1795000060 })
    await webhook(api, { sender: GROUP_ID, member: '164669213913286@lid', message: '//ya', inboxid: '0', timestamp: 1795000065 })

    const keys = state.waAiInbox.map((row) => String(row['inbox_id']))
    expect(keys).toHaveLength(4)
    expect(keys.includes('inbox:0')).toBe(false)
    expect(keys.every((key) => key.startsWith('hash:'))).toBe(true)
    expect(state.eventCalendar).toHaveLength(2)
    expect(state.aiDrafts.every((draft) => draft['status'] === 'confirmed')).toBe(true)
  })

  it('A102: timestamp=0 dan inboxid=0 diabaikan lalu jatuh aman ke jendela 60 detik + draftId', async () => {
    let now = new Date('2026-10-13T08:00:10.000Z')
    const { api, state } = await setup({ now: () => now })
    stubAi(ADD_AI_REPLY)

    // Draft 1 + konfirmasi //ya (keduanya inboxid: 0, timestamp: 0)
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add 30 Nov 2026 09.00 Hotel Aston Pekalongan', inboxid: 0, timestamp: 0 })
    const confirm1 = await webhook(api, { sender: GROUP_ID, member: '628111', message: '//ya', inboxid: 0, timestamp: 0 })
    expect((await readBody<{ data: { status?: string } }>(confirm1)).data.status).toBe('CONFIRMED')

    // Retry //add yang persis sama dalam menit yang sama ditahan sebagai duplikat
    const retryAdd = await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add 30 Nov 2026 09.00 Hotel Aston Pekalongan', inboxid: 0, timestamp: 0 })
    expect((await readBody<{ data: { duplicate?: boolean } }>(retryAdd)).data.duplicate).toBe(true)

    // Draft 2 + konfirmasi //ya dalam menit yang SAMA tetap diproses karena draftId berbeda
    stubAi({
      items: [
        { category: 'Seminar', event_date: '2026-12-01', start_time: '09:00', city: 'Tegal', location: 'Hotel Prime Biz Tegal' },
      ],
      issues: [],
    })
    now = new Date('2026-10-13T08:00:25.000Z')
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add 1 Des 2026 09.00 Hotel Prime Biz Tegal', inboxid: 0, timestamp: '0' })
    const confirm2 = await webhook(api, { sender: GROUP_ID, member: '628111', message: '//ya', inboxid: 0, timestamp: '0' })
    expect((await readBody<{ data: { status?: string } }>(confirm2)).data.status).toBe('CONFIRMED')
    expect(state.eventCalendar).toHaveLength(2)

    // Setelah jendela 60 detik lewat, perintah teks sama bisa diproses lagi
    now = new Date('2026-10-13T08:01:30.000Z')
    const afterWindow = await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add 30 Nov 2026 09.00 Hotel Aston Pekalongan', inboxid: 0, timestamp: 0 })
    expect((await readBody<{ data: { duplicate?: boolean } }>(afterWindow)).data.duplicate).toBeUndefined()
  })

  it('A102: //ya dan //batal tanpa draft pending diabaikan total (tidak menulis wa_ai_inbox dan tidak membalas)', async () => {
    const { api, state } = await setup()
    const { fetchMock } = stubAi(ADD_AI_REPLY)

    const resYa = await webhook(api, { sender: GROUP_ID, member: '628111', message: '//ya', inboxid: 0 })
    const resBatal = await webhook(api, { sender: GROUP_ID, member: '628111', message: '//batal', inboxid: 0 })

    expect((await readBody<{ data: { ignored?: boolean; reason?: string } }>(resYa)).data).toMatchObject({ ignored: true, reason: 'NO_DRAFT' })
    expect((await readBody<{ data: { ignored?: boolean; reason?: string } }>(resBatal)).data).toMatchObject({ ignored: true, reason: 'NO_DRAFT' })
    expect(state.waAiInbox).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('A102: URL, protocol-relative URL, single-slash lama, dan kata YA polos semua diabaikan (0 query/call)', async () => {
    const { api, state } = await setup()
    const { fetchMock } = stubAi(ADD_AI_REPLY)

    const nonCommands = [
      'https://add.com/jadwal',
      'http://ya.id',
      'cek https://example.com/delete',
      '//add.example.com/path',
      '//add/test',
      '//delete.php',
      '//ya.com',
      '//ya/ok',
      '//ya nanti aja',
      '//batal.id',
      'halo //add 30 Nov 2026',
      '/add 30 Nov 2026 09.00 Hotel Aston',
      '/delete 30 Nov 2026',
      '/ya',
      'ya',
      'YA',
      'BATAL',
    ]

    for (const message of nonCommands) {
      const response = await webhook(api, { sender: GROUP_ID, member: '628111', message, inboxid: 0 })
      expect((await readBody<{ data: { ignored?: boolean } }>(response)).data.ignored).toBe(true)
    }

    expect(fetchMock).not.toHaveBeenCalled()
    expect(state.waAiInbox).toHaveLength(0)
    expect(state.aiDrafts).toHaveLength(0)
  })

  it('A102: variasi *//ya*, //Ya., //YA!, *//ya 2*, dan *//batal* bekerja saat ada draft pending', async () => {
    const { api, state } = await setup()
    stubAi({
      items: [
        { category: 'Seminar', event_date: '2026-12-01', start_time: '09:00', city: 'Tegal', location: 'Hotel Prime Tegal' },
        { category: 'Seminar', event_date: '2026-12-02', start_time: '09:00', city: 'Solo', location: 'Hotel Swiss Solo' },
      ],
      issues: [],
    })

    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add dua jadwal', inboxid: 8001 })
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '*//ya 2*', inboxid: 8002 })
    expect(state.eventCalendar).toHaveLength(1)
    expect(state.eventCalendar[0]).toMatchObject({ city: 'Solo', location: 'Hotel Swiss Solo' })

    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add lagi', inboxid: 8003 })
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '*//batal*.', inboxid: 8004 })
    expect(state.aiDrafts[1]?.['status']).toBe('cancelled')

    stubAi({
      items: [
        { category: 'Seminar', event_date: '2026-12-05', start_time: '09:00', city: 'Jogja', location: 'Hotel Tentrem Jogja' },
      ],
      issues: [],
    })
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add Jogja', inboxid: 8005 })
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//Ya!', inboxid: 8006 })
    expect(state.eventCalendar).toHaveLength(2)
  })

  it('A102: payload Fonnte dengan field group terpisah tetap dikenali dan dibalas ke group', async () => {
    const { api, state } = await setup()
    const { calls } = stubAi(ADD_AI_REPLY)

    await webhook(api, {
      group: GROUP_ID,
      sender: '628111',
      member: '628111',
      message: '//add 30 Nov 2026 09.00 Hotel Aston Pekalongan',
      inboxid: 9001,
    })

    expect(state.aiDrafts).toHaveLength(1)
    const sendBody = new URLSearchParams(calls.find((call) => call.url.endsWith('/send'))?.body ?? '')
    expect(sendBody.get('target')).toBe(GROUP_ID)
  })

  it('A102: //add dan //delete kosong tidak memanggil AI dan membalas panduan singkat', async () => {
    const { api, state } = await setup()
    const { fetchMock, calls } = stubAi(ADD_AI_REPLY)

    const emptyAdd = await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add', inboxid: 9101 })
    const emptyDel = await webhook(api, { sender: GROUP_ID, member: '628111', message: '//delete   ', inboxid: 9102 })

    expect((await readBody<{ data: { reason?: string } }>(emptyAdd)).data.reason).toBe('EMPTY_TEXT')
    expect((await readBody<{ data: { reason?: string } }>(emptyDel)).data.reason).toBe('EMPTY_TEXT')
    expect(state.aiRuns).toHaveLength(0)
    expect(state.aiDrafts).toHaveLength(0)
    expect(calls.filter((call) => call.url.endsWith('/chat/completions'))).toHaveLength(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const hints = calls.map((call) => new URLSearchParams(call.body).get('message') ?? '')
    expect(hints[0]).toContain('//add')
    expect(hints[1]).toContain('//delete')
  })

  it('A86: pesan chat memuat nama hari dan label Workshop', async () => {
    const { api } = await setup()
    const { calls } = stubAi({
      items: [
        { category: 'Workshop', event_date: '2026-11-30', start_time: '09:00', city: 'Pekalongan', location: 'Hotel Aston Pekalongan' },
      ],
      issues: [],
    })

    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//add workshop Pekalongan', inboxid: 'fmt-1' })
    await webhook(api, { sender: GROUP_ID, member: '628111', message: '//ya', inboxid: 'fmt-2' })

    const messages = calls
      .filter((call) => call.url.endsWith('/send'))
      .map((call) => new URLSearchParams(call.body).get('message') ?? '')
    expect(messages[0]).toContain('Senin, 30 Nov 2026')
    expect(messages[0]).toContain('Workshop')
    expect(messages[1]).toContain('Senin, 30 Nov 2026')
    expect(messages[1]).toContain('Workshop •')
  })
})
