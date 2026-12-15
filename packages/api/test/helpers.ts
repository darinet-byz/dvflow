import { isMasterAdminRole, type AppRole } from '@dvflow/shared'
import { createApi, type Api } from '../src/router'
import { ROUTES } from '../src/routes'
import { DbError, type Db } from '../src/db/types'
import type { Env } from '../src/env'

/**
 * Perkakas test.
 *
 * PENTING soal cakupan: `Db` di bawah adalah tiruan in-memory. Ia meniru
 * SEMANTIK yang dipakai handler (pencarian sesi aktif, pencabutan, akibat
 * `verify_login`/`change_password`/`admin_create_user`/`upsert_order_webhook`/
 * `checkin_seminar`, dan filter PostgREST yang kami pakai), bukan PostgreSQL.
 *
 * Kebenaran sisi database — RLS, idempotensi, aritmetika tax, unique index, dan
 * RPC itu sendiri — diuji di `supabase/tests/` (pgTAP) dan oleh
 * `test/integration/*` yang berjalan terhadap Supabase lokal.
 *
 * Pembagiannya disengaja: berkas ini menguji perilaku HTTP handler (kode status,
 * bentuk response, cookie, CSRF, batas peran, escaping HTML); berkas lain
 * menguji database.
 */

export type FakeUser = {
  id: string
  username: string
  display_name: string
  role: AppRole
  avatar_emoji: string | null
  active: boolean
  has_all_product_access?: boolean
  /** A20: hanya role advertiser. */
  advertiser_id?: string | null
  /** "Hash" di tiruan ini adalah plaintext; database sungguhan memakai bcrypt. */
  password: string
}

export type FakeSession = {
  id: string
  user_id: string
  token_hash: string
  expires_at: string
  revoked_at: string | null
  last_used_at: string | null
}

export type FakeConfigRows = {
  products: Array<Record<string, unknown>>
  advertisers: Array<Record<string, unknown>>
  eventTypes: Array<Record<string, unknown>>
  sessions: Array<Record<string, unknown>>
  feeRules: Array<Record<string, unknown>>
}

export const DEFAULT_ROLES = [
  { id: 'developer', name: 'Developer', description: 'Akses teknis sistem', is_system: true, created_at: '2026-10-13T08:00:00Z', updated_at: '2026-10-13T08:00:00Z' },
  { id: 'owner', name: 'Owner', description: 'Pemilik bisnis', is_system: true, created_at: '2026-10-13T08:00:00Z', updated_at: '2026-10-13T08:00:00Z' },
  { id: 'manajer', name: 'Manajer', description: 'Pengelola operasional', is_system: true, created_at: '2026-10-13T08:00:00Z', updated_at: '2026-10-13T08:00:00Z' },
  { id: 'admin', name: 'Admin', description: 'Administrasi harian acara', is_system: true, created_at: '2026-10-13T08:00:00Z', updated_at: '2026-10-13T08:00:00Z' },
  { id: 'pimpro', name: 'Pimpro', description: 'Pimpinan proyek produk', is_system: true, created_at: '2026-10-13T08:00:00Z', updated_at: '2026-10-13T08:00:00Z' },
  { id: 'member', name: 'Member', description: 'Operator registrasi', is_system: true, created_at: '2026-10-13T08:00:00Z', updated_at: '2026-10-13T08:00:00Z' },
  { id: 'advertiser', name: 'Advertiser', description: 'Pengiklan', is_system: true, created_at: '2026-10-16T08:00:00Z', updated_at: '2026-10-16T08:00:00Z' },
]

export const DEFAULT_PERMISSIONS = [
  { key: 'ui.field_app', name: 'Tampilan Apps Lapangan', module: 'tampilan', description: 'Tampilan aplikasi lapangan di HP', sort_order: 50 },
  { key: 'operasional.scan_qr', name: 'Scan QR Tiket', module: 'operasional', description: 'Memindai QR tiket', sort_order: 1 },
  { key: 'operasional.dashboard', name: 'Dashboard Resume', module: 'operasional', description: 'Melihat dashboard', sort_order: 2 },
  { key: 'operasional.order', name: 'Data Order', module: 'operasional', description: 'Melihat order', sort_order: 3 },
  { key: 'operasional.presensi', name: 'Presensi Acara', module: 'operasional', description: 'Melihat presensi', sort_order: 4 },
  { key: 'operasional.generator', name: 'Product Name Generator', module: 'operasional', description: 'Generator nama produk', sort_order: 5 },
  { key: 'operasional.chat', name: 'Chat Internal', module: 'operasional', description: 'Membuka panel chat', sort_order: 8 },
  { key: 'operasional.event_calendar', name: 'Kalender Event', module: 'operasional', description: 'Melihat jadwal event', sort_order: 9 },
  { key: 'config.produk', name: 'Konfigurasi Produk', module: 'konfigurasi', description: 'Kelola produk', sort_order: 10 },
  { key: 'config.tax', name: 'Konfigurasi Tax & Fee', module: 'konfigurasi', description: 'Kelola tax fee', sort_order: 11 },
  { key: 'config.report_tax', name: 'Report Tax', module: 'konfigurasi', description: 'Laporan pajak', sort_order: 12 },
  { key: 'config.zoom', name: 'Konfigurasi Link Zoom', module: 'konfigurasi', description: 'Kelola link zoom', sort_order: 13 },
  { key: 'config.tiket', name: 'Konfigurasi Tiket Seminar', module: 'konfigurasi', description: 'Kelola tiket', sort_order: 14 },
  { key: 'config.integrasi', name: 'API & Webhook', module: 'konfigurasi', description: 'Kelola integrasi', sort_order: 15 },
  { key: 'config.roles', name: 'Konfigurasi Role & Permission', module: 'konfigurasi', description: 'Kelola role & permissions', sort_order: 16 },
  { key: 'team.manage', name: 'Manajemen Tim', module: 'team', description: 'Kelola tim', sort_order: 20 },
  { key: 'account.profile', name: 'Profil & Password', module: 'account', description: 'Kelola profil', sort_order: 30 },
  { key: 'action.export_data', name: 'Export Data Order & Presensi', module: 'aksi', description: 'Export data', sort_order: 40 },
  { key: 'action.manual_checkin', name: 'Manual Check-in', module: 'aksi', description: 'Check-in manual', sort_order: 41 },
  { key: 'action.delete_master', name: 'Hapus Data Master', module: 'aksi', description: 'Hapus master', sort_order: 42 },
  { key: 'action.send_chat', name: 'Kirim Chat', module: 'aksi', description: 'Kirim pesan chat', sort_order: 44 },
  { key: 'action.manage_event_calendar', name: 'Kelola Kalender Event', module: 'aksi', description: 'Kelola jadwal event', sort_order: 46 },
  { key: 'action.manage_ad_calendar', name: 'Kelola Kalender Iklan', module: 'aksi', description: 'Kelola deadline tayang iklan per batch', sort_order: 47 },
]

export const DEFAULT_ROLE_PERMISSIONS: Array<{ role_id: string; permission_key: string }> = [
  ...DEFAULT_PERMISSIONS.flatMap((p) => [
    { role_id: 'developer', permission_key: p.key },
    { role_id: 'owner', permission_key: p.key },
  ]),
  ...[
    'operasional.scan_qr', 'operasional.dashboard', 'operasional.order', 'operasional.presensi', 'operasional.generator',
    'config.produk', 'config.zoom', 'config.tiket',
    'account.profile', 'action.export_data', 'action.manual_checkin'
  ].map((key) => ({ role_id: 'manajer', permission_key: key })),
  ...[
    'operasional.scan_qr', 'operasional.dashboard', 'operasional.order', 'operasional.presensi', 'operasional.generator',
    'config.zoom', 'config.tiket',
    'account.profile', 'action.export_data', 'action.manual_checkin'
  ].map((key) => ({ role_id: 'admin', permission_key: key })),
  ...[
    'operasional.scan_qr', 'operasional.dashboard', 'operasional.order', 'operasional.presensi', 'operasional.generator',
    'account.profile', 'action.export_data', 'action.manual_checkin'
  ].map((key) => ({ role_id: 'pimpro', permission_key: key })),
  ...[
    'operasional.scan_qr', 'operasional.presensi', 'account.profile', 'action.manual_checkin'
  ].map((key) => ({ role_id: 'member', permission_key: key })),
  ...['manajer', 'admin', 'pimpro', 'advertiser', 'member'].flatMap((role_id) =>
    ['operasional.chat', 'action.send_chat', 'operasional.event_calendar'].map((permission_key) => ({ role_id, permission_key })),
  ),
  ...['manajer', 'admin'].map((role_id) => ({ role_id, permission_key: 'action.manage_event_calendar' })),
  ...['manajer', 'admin'].map((role_id) => ({ role_id, permission_key: 'action.manage_ad_calendar' })),
]

export type FakeState = {
  users: FakeUser[]
  sessions: FakeSession[]
  config: FakeConfigRows
  orders: Array<Record<string, unknown>>
  attendanceEvents: Array<Record<string, unknown>>
  appSettings: Array<Record<string, unknown>>
  webhookLogs: Array<Record<string, unknown>>
  roles: Array<Record<string, unknown>>
  permissions: Array<Record<string, unknown>>
  rolePermissions: Array<Record<string, unknown>>
  userProductAccess: Array<Record<string, unknown>>
  orderonlineConnections: Array<Record<string, unknown>>
  scalevConnections: Array<Record<string, unknown>>
  productAliases: Array<Record<string, unknown>>
  /** Fitur 3.0: WA Admin Bot. */
  waBotSettings: Array<Record<string, unknown>>
  waReminderGroups: Array<Record<string, unknown>>
  waProductGroups: Array<Record<string, unknown>>
  productAdvertisers: Array<Record<string, unknown>>
  waReminderTemplates: Array<Record<string, unknown>>
  waReminderSchedules: Array<Record<string, unknown>>
  waReminderLogs: Array<Record<string, unknown>>
  /** A76: template Follow Up per produk x jenis acara + penanda bubble per order. */
  followUpTemplates: Array<Record<string, unknown>>
  orderFollowUpMarks: Array<Record<string, unknown>>
  /** Task yang dikembalikan tiruan `wa_reminder_claim`. */
  waClaimTasks?: Array<Record<string, unknown>>
  /** Override hasil `wa_reminder_preview` bila test perlu bentuk tertentu. */
  waPreview?: Record<string, unknown>
  /** A79: chat internal. */
  chatThreads: Array<Record<string, unknown>>
  chatMessages: Array<Record<string, unknown>>
  /** A79: kalender event. */
  eventCalendar: Array<Record<string, unknown>>
  /** A80: kalender iklan + report spend untuk tanggal tayang turunan. */
  adCalendar: Array<Record<string, unknown>>
  adSpendReports: Array<Record<string, unknown>>
  /** A87: card report iklan (header; baris budget tetap di adSpendReports). */
  adSpendCards: Array<Record<string, unknown>>
  /** A82: Citta AI. */
  aiSettings: Array<Record<string, unknown>>
  aiDrafts: Array<Record<string, unknown>>
  aiRuns: Array<Record<string, unknown>>
  waAiInbox: Array<Record<string, unknown>>
  /** A83: KPI tiket global per bulan. */
  performanceKpiTargets: Array<Record<string, unknown>>
  /** Semua panggilan RPC, untuk memastikan handler tidak melewati database. */
  rpcCalls: Array<{ name: string; args: Record<string, unknown> }>
}

export function createFakeState(
  seed: {
    users?: FakeUser[]
    sessions?: FakeSession[]
    config?: Partial<FakeConfigRows>
    orders?: Array<Record<string, unknown>>
    attendanceEvents?: Array<Record<string, unknown>>
    appSettings?: Array<Record<string, unknown>>
    roles?: Array<Record<string, unknown>>
    permissions?: Array<Record<string, unknown>>
    rolePermissions?: Array<Record<string, unknown>>
    userProductAccess?: Array<Record<string, unknown>>
  } = {},
): FakeState {
  return {
    users: seed.users ?? [],
    sessions: seed.sessions ?? [],
    config: {
      products: seed.config?.products ?? [],
      advertisers: seed.config?.advertisers ?? [],
      eventTypes: seed.config?.eventTypes ?? [],
      sessions: seed.config?.sessions ?? [],
      feeRules: seed.config?.feeRules ?? [],
    },
    orders: seed.orders ?? [],
    attendanceEvents: seed.attendanceEvents ?? [],
    appSettings: seed.appSettings ?? [],
    webhookLogs: [],
    roles: seed.roles ?? [...DEFAULT_ROLES],
    permissions: seed.permissions ?? [...DEFAULT_PERMISSIONS],
    rolePermissions: seed.rolePermissions ?? [...DEFAULT_ROLE_PERMISSIONS],
    userProductAccess: seed.userProductAccess ?? [],
    orderonlineConnections: [],
    scalevConnections: [],
    productAliases: [],
    waBotSettings: [],
    waReminderGroups: [],
    waProductGroups: [],
    productAdvertisers: [],
    waReminderTemplates: [],
    waReminderSchedules: [],
    waReminderLogs: [],
    followUpTemplates: [],
    orderFollowUpMarks: [],
    chatThreads: [],
    chatMessages: [],
    eventCalendar: [],
    adCalendar: [],
    adSpendReports: [],
    adSpendCards: [],
    aiSettings: [],
    aiDrafts: [],
    aiRuns: [],
    waAiInbox: [],
    performanceKpiTargets: [],
    rpcCalls: [],
  }
}

/**
 * Konfigurasi contoh yang membuat `KM01SO392 - S1 - Solo` terbaca.
 *
 * Salah satu produknya sengaja NONAKTIF: parser harus tetap memakainya
 * (STATE.md K8 — menonaktifkan produk tidak boleh mencabut akses order lama).
 */
/** UUID deterministik untuk fixture (id konfigurasi harus berbentuk UUID). */
function fixtureUuid(n: number): string {
  const digit = String(n)
  return `${digit.repeat(8)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(12)}`
}

/** UUID deterministik untuk baris yang dibuat tiruan; tidak bertabrakan dengan fixture. */
function generatedUuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
}

export function sampleConfig(): FakeConfigRows {
  return {
    products: [
      { id: fixtureUuid(1), name: 'Kuliner Masteri', code: 'KM', active: false },
      { id: fixtureUuid(2), name: 'Bisnis Masteri', code: 'BM', active: true },
    ],
    advertisers: [{ id: fixtureUuid(3), name: 'Zul', code: '01', active: true }],
    eventTypes: [
      { id: fixtureUuid(4), name: 'Seminar Offline', code: 'SO', kind: 'seminar', active: true },
      { id: fixtureUuid(5), name: 'Webinar Online', code: 'WO', kind: 'webinar', active: true },
    ],
    sessions: [
      { id: fixtureUuid(6), name: 'Sesi 1', code: 'S1', active: true },
      { id: fixtureUuid(7), name: 'Sesi Tunggal', code: 'ST', active: true },
      { id: fixtureUuid(10), name: 'Sesi 2', code: 'S2', active: true },
    ],
    feeRules: [
      { id: fixtureUuid(8), name: 'Admin Bank Transfer', identifier: 'bank_transfer', fee_type: 'flat', fee_value: 4000, active: true },
      { id: fixtureUuid(9), name: 'Fee QRIS 0.7%', identifier: 'qris', fee_type: 'percentage', fee_value: 0.7, active: true },
    ],
  }
}

/** Baris order siap pakai untuk menguji rute peserta/scanner. */
export function fakeOrder(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'order-uuid-1',
    order_id: '283033796',
    name: 'Ahmad',
    phone: '+628111',
    app_status: 'Paid',
    event_type: 'Seminar Offline',
    product_raw: 'KM01SO392 - S1 - Solo',
    product_parse_status: 'valid',
    product_code: 'KM',
    product_name: 'Kuliner Masteri',
    advertiser_code: '01',
    advertiser_name: 'Zul',
    batch: '392',
    session: 'S1',
    city: 'Solo',
    gross_amount: 300000,
    quantity: 1,
    tax_amount: 4000,
    net_amount: 296000,
    ...overrides,
  }
}

const USER_DISABLED = 'DF005'
const INVALID_CREDENTIALS = 'DF004'
const WEAK_PASSWORD = 'DF007'
const MASTER_ADMIN_CREATE_FORBIDDEN = 'DF008'
const USERNAME_TAKEN = 'DF009'
const PASSWORD_MISMATCH = 'DF010'
const FORBIDDEN = 'DF006'

export function createFakeDb(state: FakeState): Db {
  const normalizeUsername = (value: string): string => value.trim().toLowerCase()
  let nextId = state.users.length + state.sessions.length + state.orders.length + 1

  return {
    async rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
      state.rpcCalls.push({ name, args })

      if (name === 'save_role_permissions') {
        const keys = args['p_permissions'] as string[]
        if (keys.some(key => !state.permissions.some(p => p['key'] === key))) throw new DbError('DF011', 'invalid permission')
        let role = state.roles.find(r => r['id'] === args['p_role'])
        if (args['p_create']) {
          role = { id: args['p_role'], name: args['p_name'], description: args['p_description'], is_system: false }
          state.roles.push(role)
        }
        if (!role) throw new DbError('DF011', 'role not found')
        state.rolePermissions = state.rolePermissions.filter(p => p['role_id'] !== args['p_role'])
        state.rolePermissions.push(...keys.map(key => ({ role_id: args['p_role'], permission_key: key })))
        return role as T
      }
      if (name === 'master_is_used') {
        // Tiruan 0048: cukup untuk guard nama produk (A75) di level HTTP.
        const normalize = (value: unknown): string => String(value ?? '').trim().toUpperCase()
        const code = normalize(args['p_code'])
        const resource = String(args['p_resource'])
        const used = resource === 'products'
          ? state.orders.some(row => normalize(row['product_code']) === code)
            || state.userProductAccess.some(row => normalize(row['product_code']) === code)
            || state.productAliases.some(row => normalize(row['canonical_target']).startsWith(code))
            || state.appSettings.some(row => normalize(row['key']).includes(code))
          : resource === 'advertisers'
            ? state.orders.some(row => normalize(row['advertiser_code']) === code)
            : resource === 'sessions'
              ? state.orders.some(row => normalize(row['session']) === code)
              : false
        return used as T
      }
      if (name === 'save_follow_up_templates') {
        // A76: simpan 4 slot; body kosong menghapus baris.
        const productCode = String(args['p_product_code'] ?? '').trim().toUpperCase()
        const eventCode = String(args['p_event_type_code'] ?? '').trim().toUpperCase()
        const product = state.config.products.find(row => String(row['code'] ?? '').toUpperCase() === productCode)
        const event = state.config.eventTypes.find(row => String(row['code'] ?? '').toUpperCase() === eventCode)
        if (!product || !event) throw new DbError('DF011', 'fake: product/event type tidak dikenal')
        const slots = (args['p_slots'] ?? {}) as Record<string, unknown>
        const now = new Date().toISOString()
        for (let slot = 1; slot <= 4; slot += 1) {
          const body = String(slots[String(slot)] ?? '').trim()
          state.followUpTemplates = state.followUpTemplates.filter(row => !(
            row['product_id'] === product['id'] && row['event_type_id'] === event['id'] && Number(row['slot']) === slot
          ))
          if (body !== '') {
            state.followUpTemplates.push({
              product_id: product['id'],
              event_type_id: event['id'],
              slot,
              body,
              updated_by: args['p_actor'],
              updated_at: now,
            })
          }
        }
        return { saved: true } as T
      }
      if (name === 'mark_order_follow_up') {
        const orderId = String(args['p_order_id'] ?? '')
        const slot = Number(args['p_slot'] ?? 0)
        const order = state.orders.find(row => row['order_id'] === orderId)
        if (!order) throw new DbError('DF001', 'fake: order tidak dikenal')
        const actor = state.users.find(user => user.id === args['p_actor'])
        const code = String(order['product_code'] ?? '').toUpperCase()
        const allowed = actor !== undefined && (
          ['developer', 'owner'].includes(actor.role)
          || actor.has_all_product_access === true
          || state.userProductAccess.some(row => row['user_id'] === actor.id && String(row['product_code'] ?? '').toUpperCase() === code)
        )
        if (!allowed) throw new DbError('DF006', 'fake: FORBIDDEN')
        if (!Number.isInteger(slot) || slot < 1 || slot > 4) throw new DbError('DF011', 'fake: slot tidak valid')
        const usedAt = new Date().toISOString()
        state.orderFollowUpMarks = state.orderFollowUpMarks.filter(row => !(row['order_id'] === orderId && Number(row['slot']) === slot))
        state.orderFollowUpMarks.push({
          order_id: orderId,
          slot,
          used_at: usedAt,
          used_by: actor.id,
          used_by_name: actor.display_name,
        })
        return { order_id: orderId, slot, used_at: usedAt, used_by_name: actor.display_name } as T
      }
      if (name === 'delete_config_master') {
        const table = String(args['p_resource']).replace('event-types','event_types').replace('sessions','sessions_config').replace('payment-fee-rules','payment_fee_rules')
        const rows = rowsOf(state, table)
        const index = rows.findIndex(r => r['id'] === args['p_id'])
        if (index >= 0) rows.splice(index,1)
        return undefined as T
      }
      if (name === 'admin_delete_user') {
        // Meniru 0029/0047: role penuh hanya dapat dihapus Developer; sesi ikut terhapus.
        const full = ['developer', 'owner']
        const actor = state.users.find((u) => u.id === args['p_actor'])
        const target = state.users.find((u) => u.id === args['p_target'])
        if (!actor || !full.includes(actor.role) || actor.id === args['p_target']) throw new DbError('DF006', 'FORBIDDEN')
        if (!target) throw new DbError('DF005', 'USER_NOT_FOUND')
        if (full.includes(target.role) && actor.role !== 'developer') throw new DbError('DF006', 'FORBIDDEN')
        const hasData = target.advertiser_id != null
          || state.attendanceEvents.some((row) => row['scanner_user_id'] === target.id)
          || state.productAliases.some((row) => row['created_by'] === target.id)
          || state.appSettings.some((row) => row['updated_by'] === target.id)
        if (hasData) throw new DbError('DF018', 'USER_HAS_DATA')
        state.users.splice(state.users.indexOf(target), 1)
        for (let i = state.sessions.length - 1; i >= 0; i--) if (state.sessions[i]?.user_id === target.id) state.sessions.splice(i, 1)
        return undefined as T
      }
      if (name === 'verify_login') {
        const username = normalizeUsername(String(args['p_username'] ?? ''))
        const password = String(args['p_password'] ?? '')
        const user = state.users.find((candidate) => normalizeUsername(candidate.username) === username)

        // Pesan gagal selalu sama untuk user tidak dikenal dan password salah.
        if (user === undefined || user.password !== password) throw new DbError(INVALID_CREDENTIALS, 'fake')
        if (!user.active) throw new DbError(USER_DISABLED, 'fake')

        return {
          user_id: user.id,
          username: user.username,
          display_name: user.display_name,
          role: user.role,
          avatar_emoji: user.avatar_emoji,
        } as T
      }

      // A79: tiruan RPC chat internal (aturan lengkap diuji pgTAP 42_chat.sql).
      if (name === 'chat_recipients') {
        const actorId = String(args['p_actor'] ?? '')
        const canChat = (role: string): boolean => role === 'developer' || role === 'owner' ||
          state.rolePermissions.some((row) => row['role_id'] === role && row['permission_key'] === 'operasional.chat')
        const roles = state.roles
          .filter((role) => role['id'] === 'developer' || role['id'] === 'owner' || canChat(String(role['id'])))
          .map((role) => ({
            id: role['id'],
            name: role['name'],
            users: state.users
              .filter((user) => user.active && user.id !== actorId && user.role === role['id'] && canChat(user.role))
              .map((user) => {
                const advertiser = user.advertiser_id
                  ? state.config.advertisers.find((row) => row['id'] === user.advertiser_id)
                  : undefined
                return {
                  id: user.id,
                  display_name: advertiser ? String(advertiser['name']) : user.display_name,
                  account_name: user.display_name,
                  is_advertiser: advertiser !== undefined,
                  advertiser_name: advertiser ? String(advertiser['name']) : null,
                }
              })
              .sort((left, right) => left.display_name.localeCompare(right.display_name, 'id')),
          }))
          .filter((role) => role.users.length > 0)
          .sort((left, right) => String(left.name).localeCompare(String(right.name), 'id'))
        return { roles } as T
      }

      if (name === 'chat_threads_page') {
        const actorId = String(args['p_actor'] ?? '')
        const threads = state.chatThreads
          .filter((thread) => thread['user_a'] === actorId || thread['user_b'] === actorId)
          .map((thread) => {
            const otherId = String(thread['user_a'] === actorId ? thread['user_b'] : thread['user_a'])
            const other = state.users.find((user) => user.id === otherId)
            const advertiser = other?.advertiser_id
              ? state.config.advertisers.find((row) => row['id'] === other.advertiser_id)
              : undefined
            const role = state.roles.find((row) => row['id'] === other?.role)
            const messages = state.chatMessages
              .filter((message) => message['thread_id'] === thread['id'])
              .sort((left, right) => String(left['created_at']).localeCompare(String(right['created_at'])))
            const last = messages[messages.length - 1]
            return {
              id: thread['id'],
              other_user_id: otherId,
              other_name: advertiser ? String(advertiser['name']) : (other?.display_name ?? '-'),
              other_account_name: other?.display_name ?? '-',
              other_role: other?.role ?? '',
              other_role_name: role?.['name'] ?? other?.role ?? '',
              other_advertiser_name: advertiser ? String(advertiser['name']) : null,
              last_message: last?.['body'] ?? null,
              last_sender_id: last?.['sender_id'] ?? null,
              last_message_at: thread['last_message_at'],
              unread: messages.filter((message) => message['sender_id'] !== actorId && !message['read_at']).length,
            }
          })
          .sort((left, right) => String(right.last_message_at).localeCompare(String(left.last_message_at)))
        return {
          threads,
          unread_total: threads.reduce((total, thread) => total + thread.unread, 0),
        } as T
      }

      if (name === 'chat_messages_page') {
        const actorId = String(args['p_actor'] ?? '')
        const thread = state.chatThreads.find((row) =>
          row['id'] === args['p_thread_id'] && (row['user_a'] === actorId || row['user_b'] === actorId))
        if (!thread) throw new DbError('DF024', 'THREAD_NOT_FOUND')
        const otherId = String(thread['user_a'] === actorId ? thread['user_b'] : thread['user_a'])
        const other = state.users.find((user) => user.id === otherId)
        const advertiser = other?.advertiser_id
          ? state.config.advertisers.find((row) => row['id'] === other.advertiser_id)
          : undefined
        const role = state.roles.find((row) => row['id'] === other?.role)
        const now = new Date().toISOString()
        for (const message of state.chatMessages) {
          if (message['thread_id'] === thread['id'] && message['sender_id'] !== actorId && !message['read_at']) {
            message['read_at'] = now
          }
        }
        const messages = state.chatMessages
          .filter((message) => message['thread_id'] === thread['id'])
          .sort((left, right) => String(left['created_at']).localeCompare(String(right['created_at'])))
          .map((message) => ({
            id: message['id'],
            sender_id: message['sender_id'],
            body: message['body'],
            created_at: message['created_at'],
            mine: message['sender_id'] === actorId,
          }))
        return {
          thread: {
            id: thread['id'],
            other_user_id: otherId,
            other_name: advertiser ? String(advertiser['name']) : (other?.display_name ?? '-'),
            other_account_name: other?.display_name ?? '-',
            other_role: other?.role ?? '',
            other_role_name: role?.['name'] ?? other?.role ?? '',
            other_advertiser_name: advertiser ? String(advertiser['name']) : null,
          },
          messages,
        } as T
      }

      if (name === 'send_chat_message') {
        const actorId = String(args['p_actor'] ?? '')
        const actor = state.users.find((user) => user.id === actorId)
        const granted = actor !== undefined && (isMasterAdminRole(actor.role) ||
          state.rolePermissions.some((row) => row['role_id'] === actor.role && row['permission_key'] === 'action.send_chat'))
        if (!granted) throw new DbError(FORBIDDEN, 'fake')
        const body = String(args['p_body'] ?? '').trim()
        if (body === '' || body.length > 2000) throw new DbError('DF011', 'INVALID_MESSAGE')
        const roleId = String(args['p_role_id'] ?? '')
        if (!state.roles.some((role) => role['id'] === roleId)) throw new DbError('DF011', 'INVALID_ROLE')
        const canChat = (role: string): boolean => role === 'developer' || role === 'owner' ||
          state.rolePermissions.some((row) => row['role_id'] === role && row['permission_key'] === 'operasional.chat')
        let recipients: FakeUser[]
        if (args['p_all'] === true) {
          recipients = state.users.filter((user) => user.active && user.id !== actorId && user.role === roleId && canChat(user.role))
        } else {
          const recipientId = String(args['p_recipient_id'] ?? '')
          const target = state.users.find((user) => user.id === recipientId && user.active && user.id !== actorId && user.role === roleId && canChat(user.role))
          if (!target) throw new DbError('DF011', 'INVALID_RECIPIENT')
          recipients = [target]
        }
        const now = new Date().toISOString()
        const threadIds: string[] = []
        for (const recipient of recipients) {
          const [userA, userB] = [actorId, recipient.id].sort()
          let thread = state.chatThreads.find((row) => row['user_a'] === userA && row['user_b'] === userB)
          if (!thread) {
            nextId += 1
            thread = {
              id: generatedUuid(nextId),
              user_a: userA,
              user_b: userB,
              created_at: now,
              last_message_at: now,
            }
            state.chatThreads.push(thread)
          }
          nextId += 1
          state.chatMessages.push({
            id: generatedUuid(nextId),
            thread_id: thread['id'],
            sender_id: actorId,
            body,
            created_at: now,
            read_at: null,
          })
          thread['last_message_at'] = now
          threadIds.push(String(thread['id']))
        }
        return { sent: recipients.length, thread_ids: threadIds } as T
      }

      if (name === 'ots_finance_report') {
        return {
          summary: { transactions: 0, tickets: 0, gross_amount: 0, avg_ticket: null, tunai: 0, transfer: 0, qris: 0, checked_in_tickets: 0 },
          batches: [],
          sessions: [],
        } as T
      }

      if (name === 'ots_registrations_page' || name === 'ots_duplicate_candidates') {
        const f = (args['p_filters'] ?? {}) as Record<string, string | number | null>
        const actor = state.users.find(user => user.id === args['p_actor'])
        const accessible = state.orders.filter(row => actor?.has_all_product_access || isMasterAdminRole(actor?.role ?? '') || state.userProductAccess.some(access => access['user_id'] === actor?.id && access['product_code'] === row['product_code']))
        if (name === 'ots_duplicate_candidates') {
          const phoneKey = (value: unknown) => String(value ?? '').replace(/[^0-9]/g, '').replace(/^(62|0)/, '')
          const rows = accessible.filter(row => phoneKey(row['phone']) === phoneKey(args['p_phone']) && ['product_code', 'batch', 'session', 'city'].every(key => String(row[key] ?? '').toLowerCase() === String(args[`p_${key}`] ?? '').toLowerCase()))
          return { rows } as T
        }
        const rows = accessible.filter(row => row['source'] === 'ots'
          && (!f.from || String(row['created_at']) >= new Date(`${f.from}T00:00:00+07:00`).toISOString())
          && (!f.to || String(row['created_at']) < new Date(new Date(`${f.to}T00:00:00+07:00`).getTime() + 86400000).toISOString())
          && (!f.q || [row['name'], row['phone'], row['order_id']].some(value => String(value ?? '').toLowerCase().includes(String(f.q).toLowerCase())))
          && ['product_code', 'batch', 'session', 'city'].every(key => !f[key] || String(row[key]).toLowerCase() === String(f[key]).toLowerCase())
          && (!f.method || row['payment_method'] === f.method) && (!f.collector || row['ots_collected_by'] === f.collector))
        const paid = rows.filter(row => row['app_status'] === 'Paid')
        const summary = { transactions: rows.length, tickets: paid.reduce((n, row) => n + Number(row['quantity'] ?? 1), 0), gross_amount: paid.reduce((n, row) => n + Number(row['gross_amount']), 0), ...Object.fromEntries(['ots_tunai', 'ots_transfer', 'ots_qris'].map(method => [method, paid.filter(row => row['payment_method'] === method).reduce((n, row) => n + Number(row['gross_amount']), 0)])) }
        const start = (Number(f.page) - 1) * Number(f.pageSize)
        return { rows: rows.slice(start, start + Number(f.pageSize)).map(row => ({ ...row, collected_by: state.users.find(user => user.id === row['ots_collected_by'])?.display_name ?? null })), total: rows.length, summary, collectors: [], page: f.page, pageSize: f.pageSize } as T
      }

      if (name === 'save_webinar_destination') {
        const key = 'webinar_destination::' + String(args['p_product_raw'])
        const row = { key, value_text: args['p_destination'], updated_by: args['p_actor'] }
        const existing = state.appSettings.find(item => item['key'] === key)
        if (existing) Object.assign(existing, row)
        else state.appSettings.push(row)
        return undefined as T
      }

      if (name === 'save_seminar_ticket') {
        const key = 'seminar_ticket::' + String(args['p_scope_key'])
        const row = { key, value_text: args['p_value_json'], updated_by: args['p_actor'] }
        const existing = state.appSettings.find(item => item['key'] === key)
        if (existing) Object.assign(existing, row)
        else state.appSettings.push(row)
        return undefined as T
      }

      if (name === 'upsert_order_webhook') {
        const payload = args['p_payload']
        if (!isFakeObject(payload)) throw new DbError('DF014', 'fake: payload bukan objek')

        const orderId = payload['orderId']
        if (typeof orderId !== 'string' || orderId === '') throw new DbError('DF014', 'fake: orderId kosong')
        if (typeof payload['appStatus'] !== 'string') throw new DbError('DF014', 'fake: appStatus kosong')
        // Kontrak 0017: productRaw hanya boleh dikirim bersama blok parse.
        if (payload['productRaw'] !== null && payload['productRaw'] !== undefined && !isFakeObject(payload['parse'])) {
          throw new DbError('DF014', 'fake: productRaw tanpa blok parse')
        }

        const existing = state.orders.find((row) => row['order_id'] === orderId)
        const incomingParse = isFakeObject(payload['parse']) ? payload['parse'] : null
        // Meniru 0034 (A17): parse invalid untuk nama produk yang sama tidak menghapus pemetaan valid.
        const sameRaw = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()
        const mappingKept = existing !== undefined && incomingParse !== null && incomingParse['status'] !== 'valid' &&
          existing['product_parse_status'] === 'valid' && sameRaw(payload['productRaw'], existing['product_raw'])
        const parse = mappingKept ? {
          status: 'valid', productCode: existing['product_code'], productName: existing['product_name'],
          advertiserCode: existing['advertiser_code'], advertiserName: existing['advertiser_name'], eventType: existing['event_type'],
          batch: existing['batch'], session: existing['session'], city: existing['city'],
        } : incomingParse

        const row: Record<string, unknown> = {
          id: existing?.['id'] ?? generatedUuid((nextId += 1)),
          order_id: orderId,
          name: payload['customerName'] ?? existing?.['name'] ?? null,
          phone: payload['phone'] ?? existing?.['phone'] ?? null,
          app_status: payload['appStatus'],
          raw_status: payload['rawStatus'],
          product_raw: payload['productRaw'] ?? existing?.['product_raw'] ?? null,
          product_parse_status: parse === null ? (existing?.['product_parse_status'] ?? 'invalid') : parse['status'],
          product_code: parse?.['productCode'] ?? null,
          product_name: parse?.['productName'] ?? null,
          advertiser_code: parse?.['advertiserCode'] ?? null,
          advertiser_name: parse?.['advertiserName'] ?? null,
          event_type: parse?.['eventType'] ?? null,
          batch: parse?.['batch'] ?? null,
          session: parse?.['session'] ?? null,
          city: parse?.['city'] ?? null,
          payment_method: payload['paymentMethod'] ?? existing?.['payment_method'] ?? null,
          payment_provider: payload['paymentProvider'] ?? null,
          payment_identifier: payload['paymentIdentifier'] ?? existing?.['payment_identifier'] ?? null,
          gross_amount: payload['grossAmount'] ?? 0,
          quantity: payload['quantity'] ?? existing?.['quantity'] ?? 1,
          tax_amount: existing?.['tax_amount'] ?? 0,
          net_amount: existing?.['net_amount'] ?? payload['grossAmount'] ?? 0,
        }

        if (existing === undefined) state.orders.push(row)
        else Object.assign(existing, row)

        return { order_id: orderId, action: existing === undefined ? 'inserted' : 'updated', mapping_kept: mappingKept } as T
      }

      // A29: tiruan save/delete_ots_registration (aturan lengkap diuji pgTAP 19_ots.sql).
      if (name === 'save_ots_registration') {
        const actorId = String(args['p_actor'] ?? '')
        const actor = state.users.find((candidate) => candidate.id === actorId)
        const granted = actor !== undefined && (isMasterAdminRole(actor.role) ||
          state.rolePermissions.some((row) => row.role_id === actor.role && row.permission_key === 'action.ots'))
        if (!granted) throw new DbError(FORBIDDEN, 'fake')
        const existingId = args['p_order_id'] as string | null
        const quantity = Number(args['p_quantity'] ?? 1)
        const unitPrice = args['p_unit_price'] === null || args['p_unit_price'] === undefined ? null : Number(args['p_unit_price'])
        const gross = unitPrice === null ? Number(args['p_amount']) : Math.round(unitPrice * quantity * 100) / 100
        const fields = {
          name: args['p_name'], phone: args['p_phone'] ?? null, product_code: String(args['p_product_code']).toUpperCase(),
          batch: args['p_batch'] ?? null, session: args['p_session'] ?? null, city: args['p_city'] ?? null, event_type: args['p_event_type'],
          quantity, gross_amount: gross, net_amount: gross, payment_method: args['p_method'],
        }
        if (existingId) {
          const order = state.orders.find((row) => row['order_id'] === existingId)
          if (order === undefined || order['source'] !== 'ots') throw new DbError('DF001', 'fake')
          Object.assign(order, fields)
          return { order_id: existingId, action: 'updated', quantity, gross_amount: gross, checked_in_at: null } as T
        }
        nextId += 1
        const orderId = 'OTS-' + String(nextId).padStart(6, '0')
        state.orders.push({ order_id: orderId, source: 'ots', app_status: 'Paid', product_parse_status: 'valid',
          ots_collected_by: actorId, created_at: new Date().toISOString(), ...fields })
        const created = insertAttendance(state, { order_id: orderId, attendance_type: 'seminar', source: 'seminar_ots', scanner_user_id: actorId })
        return { order_id: orderId, action: 'created', quantity, gross_amount: gross, checked_in_at: created['clicked_at'] } as T
      }

      // A37: tiruan save/delete_ad_spend_report (aturan lengkap diuji pgTAP 24_ad_spend_reports.sql).
      // Tumpang tindih disederhanakan: produk + batch yang sama pernah disimpan sebelumnya.
      if (name === 'save_ad_spend_report' || name === 'delete_ad_spend_report') {
        const actor = state.users.find((candidate) => candidate.id === String(args['p_actor'] ?? ''))
        if (actor === undefined || actor.role !== 'advertiser') throw new DbError(FORBIDDEN, 'fake')
        if (name === 'delete_ad_spend_report') return { id: args['p_id'], deleted: true } as T
        const earlier = state.rpcCalls.slice(0, -1).some((call) => call.name === name &&
          call.args['p_product_code'] === args['p_product_code'] && call.args['p_batch'] === args['p_batch'] &&
          call.args['p_event_type'] === args['p_event_type'])
        if (earlier && args['p_confirm_overlap'] !== true) throw new DbError('DF016', 'fake')
        nextId += 1
        return { id: `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`, action: args['p_id'] ? 'updated' : 'created',
          product_code: args['p_product_code'], batch: args['p_batch'], event_type: args['p_event_type'],
          date_from: args['p_date_from'], date_to: args['p_date_to'],
          spend: String(args['p_spend']), tax_percent: String(args['p_tax_percent']) } as T
      }

      // A87: tiruan save/delete_ad_spend_card. Aturan penuh (scope, izin, multi-baris) di pgTAP 48.
      if (name === 'save_ad_spend_card' || name === 'delete_ad_spend_card') {
        const actor = state.users.find((candidate) => candidate.id === String(args['p_actor'] ?? ''))
        if (actor === undefined) throw new DbError(FORBIDDEN, 'fake')
        const cardIdArg = args['p_card_id'] === null || args['p_card_id'] === undefined ? null : String(args['p_card_id'])
        if (name === 'delete_ad_spend_card') {
          const index = state.adSpendCards.findIndex((card) => card['id'] === cardIdArg)
          if (index < 0) throw new DbError('DF017', 'fake')
          state.adSpendCards.splice(index, 1)
          return { id: cardIdArg, deleted: true } as T
        }
        const productCode = String(args['p_product_code'] ?? '')
        const batch = String(args['p_batch'] ?? '')
        const eventType = String(args['p_event_type'] ?? '')
        if (cardIdArg === null) {
          const existing = state.adSpendCards.find((card) =>
            card['advertiser_id'] === actor.advertiser_id &&
            card['product_code'] === productCode &&
            card['batch'] === batch &&
            card['event_type'] === eventType)
          if (existing !== undefined) {
            return { action: 'existing', id: existing['id'], name: existing['name'], status: existing['status'] } as T
          }
          nextId += 1
          const created = {
            id: `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`,
            advertiser_id: actor.advertiser_id ?? null,
            product_code: productCode,
            batch,
            event_type: eventType,
            name: args['p_name'] ?? `Card ${batch}`,
            status: 'berjalan',
          }
          state.adSpendCards.push(created)
          return { action: 'created', ...created } as T
        }
        const card = state.adSpendCards.find((item) => item['id'] === cardIdArg)
        if (card === undefined) throw new DbError('DF017', 'fake')
        if (args['p_name'] !== null && args['p_name'] !== undefined) card['name'] = args['p_name']
        return { action: 'updated', id: card['id'], name: card['name'], status: card['status'] } as T
      }

      // A88: laporan harian, finish/activate. Aturan penuh di pgTAP 48.
      if (name === 'save_ad_spend_entry' || name === 'delete_ad_spend_entry') {
        const actor = state.users.find((candidate) => candidate.id === String(args['p_actor'] ?? ''))
        if (actor === undefined) throw new DbError(FORBIDDEN, 'fake')
        if (name === 'delete_ad_spend_entry') {
          return { id: args['p_entry_id'], deleted: true } as T
        }
        nextId += 1
        return {
          action: args['p_entry_id'] ? 'updated' : 'created',
          id: args['p_entry_id'] ?? `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`,
          card_id: args['p_card_id'],
          date_from: args['p_date_from'],
          date_to: args['p_date_to'],
          spends: (args['p_spends'] as unknown[]).length,
        } as T
      }

      if (name === 'finish_ad_spend_card' || name === 'activate_ad_spend_card') {
        const card = state.adSpendCards.find((item) => item['id'] === String(args['p_card_id'] ?? ''))
        if (card === undefined) throw new DbError('DF017', 'fake')
        card['status'] = name === 'finish_ad_spend_card' ? 'selesai' : 'berjalan'
        return { action: name === 'finish_ad_spend_card' ? 'finished' : 'activated', id: card['id'], status: card['status'] } as T
      }

      if (name === 'delete_ots_registration') {
        const actor = state.users.find((candidate) => candidate.id === String(args['p_actor'] ?? ''))
        if (actor === undefined || !isMasterAdminRole(actor.role)) throw new DbError(FORBIDDEN, 'fake')
        const index = state.orders.findIndex((row) => row['order_id'] === args['p_order_id'] && row['source'] === 'ots')
        if (index < 0) throw new DbError('DF001', 'fake')
        state.orders.splice(index, 1)
        return { order_id: args['p_order_id'], deleted: true } as T
      }

      if (name === 'checkin_seminar') {
        const orderId = String(args['p_order_id'] ?? '')
        const order = state.orders.find((row) => row['order_id'] === orderId)

        if (order === undefined) throw new DbError('DF001', 'fake')
        if (order['app_status'] !== 'Paid') throw new DbError('DF002', 'fake')
        if (order['event_type'] !== 'Seminar Offline' && order['event_type'] !== 'Hybrid') throw new DbError('DF003', 'fake')

        const quantity = Math.max(Number(order['quantity'] ?? 1), 1)
        const existing = state.attendanceEvents.filter(
          (event) => event['order_id'] === orderId && event['attendance_type'] === 'seminar',
        )
        const present = Math.min(existing.length, quantity)
        const remaining = Math.max(quantity - present, 0)

        if (remaining === 0) {
          const last = existing[existing.length - 1]
          return {
            order_id: orderId,
            state: 'ALREADY_CHECKED_IN',
            attendance_id: last?.['id'] ?? null,
            clicked_at: last?.['clicked_at'] ?? null,
            first_clicked_at: existing[0]?.['clicked_at'] ?? null,
            scanner_user_id: last?.['scanner_user_id'] ?? null,
            quantity,
            checked_in_tickets: present,
            remaining_tickets: 0,
            tickets_confirmed: 0,
          } as T
        }

        const requested = args['p_tickets']
        if (requested === -1 && remaining > 1) {
          return {
            order_id: orderId,
            state: 'NEEDS_QUANTITY',
            attendance_id: null,
            clicked_at: null,
            first_clicked_at: existing[0]?.['clicked_at'] ?? null,
            scanner_user_id: args['p_scanner_user_id'],
            quantity,
            checked_in_tickets: present,
            remaining_tickets: remaining,
            tickets_confirmed: 0,
          } as T
        }

        // NULL = pemanggil lama (seluruh sisa); -1 = probe (sampai sini berarti sisa 1).
        const want =
          requested === null || requested === undefined
            ? remaining
            : requested === -1
              ? 1
              : Math.min(Number(requested), remaining)
        let created: Record<string, unknown> | null = null
        for (let index = 1; index <= want; index += 1) {
          created = insertAttendance(state, {
            order_id: orderId,
            attendance_type: 'seminar',
            source: args['p_source'],
            scanner_user_id: args['p_scanner_user_id'],
            ticket_no: present + index,
          })
        }

        return {
          order_id: orderId,
          state: 'CHECKIN_SUCCESS',
          attendance_id: created?.['id'] ?? null,
          clicked_at: created?.['clicked_at'] ?? null,
          first_clicked_at: existing[0]?.['clicked_at'] ?? created?.['clicked_at'] ?? null,
          scanner_user_id: created?.['scanner_user_id'] ?? null,
          quantity,
          checked_in_tickets: present + want,
          remaining_tickets: remaining - want,
          tickets_confirmed: want,
        } as T
      }

      if (name === 'reset_presensi') {
        const orderId = String(args['p_order_id'] ?? '')
        const order = state.orders.find((row) => row['order_id'] === orderId)

        if (order === undefined) throw new DbError('DF001', 'fake')
        if (order['app_status'] !== 'Paid') throw new DbError('DF002', 'fake')
        if (order['event_type'] !== 'Seminar Offline' && order['event_type'] !== 'Hybrid') throw new DbError('DF003', 'fake')

        const quantity = Math.max(Number(order['quantity'] ?? 1), 1)
        const rows = state.attendanceEvents
          .map((event, index) => ({ event, index }))
          .filter(({ event }) => event['order_id'] === orderId && event['attendance_type'] === 'seminar')
          .sort((left, right) => {
            const byTime = String(right.event['clicked_at'] ?? '').localeCompare(String(left.event['clicked_at'] ?? ''))
            if (byTime !== 0) return byTime
            return Number(right.event['ticket_no'] ?? 0) - Number(left.event['ticket_no'] ?? 0)
          })

        const requested = args['p_tickets']
        const remove = requested === null || requested === undefined
          ? rows.length
          : Math.min(Number(requested), rows.length)

        for (const { index } of [...rows.slice(0, remove)].sort((left, right) => right.index - left.index)) {
          state.attendanceEvents.splice(index, 1)
        }

        return {
          order_id: orderId,
          removed_tickets: remove,
          quantity,
          checked_in_tickets: rows.length - remove,
          remaining_tickets: quantity - (rows.length - remove),
        } as T
      }

      if (name === 'change_password') {
        const userId = String(args['p_user_id'] ?? '')
        const currentPassword = String(args['p_current_password'] ?? '')
        const newPassword = String(args['p_new_password'] ?? '')
        const confirmation = String(args['p_new_password_confirmation'] ?? '')

        if (newPassword !== confirmation) throw new DbError(PASSWORD_MISMATCH, 'fake')
        if (newPassword.length < 8) throw new DbError(WEAK_PASSWORD, 'fake')

        const user = state.users.find((candidate) => candidate.id === userId)
        if (user === undefined) throw new DbError(FORBIDDEN, 'fake')
        if (user.password !== currentPassword) throw new DbError(INVALID_CREDENTIALS, 'fake')

        user.password = newPassword
        let revoked = 0
        for (const session of state.sessions) {
          if (session.user_id === userId && session.revoked_at === null) {
            session.revoked_at = new Date().toISOString()
            revoked += 1
          }
        }
        return { user_id: userId, revoked_sessions: revoked } as T
      }

      if (name === 'admin_create_user') {
        const actorId = String(args['p_actor_user_id'] ?? '')
        const actor = state.users.find((candidate) => candidate.id === actorId)
        if (actor === undefined || !actor.active) throw new DbError(FORBIDDEN, 'fake')

        const actorPerms = new Set(
          state.rolePermissions
            .filter((row) => row['role_id'] === actor.role)
            .map((row) => String(row['permission_key'])),
        )
        const master = isMasterAdminRole(actor.role)
        if (!master && !actorPerms.has('team.manage')) throw new DbError(FORBIDDEN, 'fake')

        const role = String(args['p_role'] ?? '')
        if (!master) {
          if (['developer', 'owner', 'manajer', 'admin'].includes(role)) throw new DbError(FORBIDDEN, 'fake')
          const targetPerms = state.rolePermissions
            .filter((row) => row['role_id'] === role)
            .map((row) => String(row['permission_key']))
          if (targetPerms.some((key) => key === 'config.roles' || key === 'team.manage')) {
            throw new DbError(FORBIDDEN, 'fake')
          }
          if (targetPerms.some((key) => !['ui.field_app', 'action.input_spend'].includes(key) && !actorPerms.has(key))) {
            throw new DbError(FORBIDDEN, 'fake')
          }
          const hasAll = args['p_has_all_product_access'] !== false
          if (hasAll && actor.has_all_product_access !== true) throw new DbError(FORBIDDEN, 'fake')
          const codes = Array.isArray(args['p_product_codes'])
            ? (args['p_product_codes'] as unknown[]).map((code) => String(code))
            : []
          const access = new Set(
            state.userProductAccess
              .filter((row) => row['user_id'] === actor.id)
              .map((row) => String(row['product_code'])),
          )
          if (!hasAll && codes.some((code) => !access.has(code))) throw new DbError(FORBIDDEN, 'fake')
        }

        if (isMasterAdminRole(role) && args['p_allow_master'] !== true) {
          throw new DbError(MASTER_ADMIN_CREATE_FORBIDDEN, 'fake')
        }

        const username = String(args['p_username'] ?? '')
        if (state.users.some((candidate) => normalizeUsername(candidate.username) === normalizeUsername(username))) {
          throw new DbError(USERNAME_TAKEN, 'fake')
        }

        const password = String(args['p_initial_password'] ?? '')
        if (password.length < 8) throw new DbError(WEAK_PASSWORD, 'fake')

        nextId += 1
        const hasAll = args['p_has_all_product_access'] !== false
        const created: FakeUser = {
          id: `user-${nextId}`,
          username,
          display_name: String(args['p_display_name'] ?? ''),
          role: role as AppRole,
          avatar_emoji: (args['p_avatar_emoji'] as string | null) ?? null,
          active: true,
          has_all_product_access: hasAll,
          advertiser_id: (args['p_advertiser_id'] as string | null | undefined) ?? null,
          password,
        }
        state.users.push(created)

        if (!hasAll && Array.isArray(args['p_product_codes'])) {
          for (const pc of args['p_product_codes']) {
            state.userProductAccess.push({ user_id: created.id, product_code: String(pc) })
          }
        }

        return {
          user_id: created.id,
          username: created.username,
          display_name: created.display_name,
          role: created.role,
          avatar_emoji: created.avatar_emoji,
          active: true,
          has_all_product_access: hasAll,
        } as T
      }

      if (name === 'admin_update_user') {
        const actorId = String(args['p_actor_user_id'] ?? '')
        const targetId = String(args['p_target_user_id'] ?? '')
        const actor = state.users.find((candidate) => candidate.id === actorId)
        if (actor === undefined || !actor.active || !isMasterAdminRole(actor.role)) {
          throw new DbError(FORBIDDEN, 'fake')
        }

        const target = state.users.find((candidate) => candidate.id === targetId)
        if (target === undefined) throw new DbError('DF011', 'fake')

        const role = String(args['p_role'] ?? '')
        const active = Boolean(args['p_active'])
        if (actorId === targetId && (!active || !isMasterAdminRole(role))) {
          throw new DbError(FORBIDDEN, 'fake')
        }
        if (isMasterAdminRole(role) && !isMasterAdminRole(target.role) && args['p_allow_master'] !== true) {
          throw new DbError(MASTER_ADMIN_CREATE_FORBIDDEN, 'fake')
        }

        const newPassword = args['p_new_password']
        if (typeof newPassword === 'string' && newPassword !== '') {
          if (newPassword.length < 8) throw new DbError(WEAK_PASSWORD, 'fake')
          target.password = newPassword
          for (const session of state.sessions) {
            if (session.user_id === target.id && session.revoked_at === null) {
              session.revoked_at = new Date().toISOString()
            }
          }
        } else if (!active) {
          for (const session of state.sessions) {
            if (session.user_id === target.id && session.revoked_at === null) {
              session.revoked_at = new Date().toISOString()
            }
          }
        }

        target.display_name = String(args['p_display_name'] ?? target.display_name)
        target.role = role as AppRole
        target.active = active
        const hasAll = args['p_has_all_product_access'] !== false
        target.has_all_product_access = hasAll
        target.advertiser_id = (args['p_advertiser_id'] as string | null | undefined) ?? null

        for (let i = state.userProductAccess.length - 1; i >= 0; i--) {
          if (state.userProductAccess[i]?.user_id === target.id) {
            state.userProductAccess.splice(i, 1)
          }
        }
        if (!hasAll && Array.isArray(args['p_product_codes'])) {
          for (const pc of args['p_product_codes']) {
            state.userProductAccess.push({ user_id: target.id, product_code: String(pc) })
          }
        }

        return {
          id: target.id,
          user_id: target.id,
          username: target.username,
          display_name: target.display_name,
          role: target.role,
          avatar_emoji: target.avatar_emoji,
          active: target.active,
          has_all_product_access: hasAll,
        } as T
      }

      if (name === 'reschedule_order' || name === 'refund_order' || name === 'cancel_refund') {
        const order = state.orders.find((row) => row['order_id'] === String(args['p_order_id'] ?? ''))
        if (order === undefined) throw new DbError('DF001', 'ORDER_NOT_FOUND')
        if (name === 'reschedule_order') {
          return {
            order_id: order['order_id'],
            from_batch: order['batch'] ?? null,
            from_session: order['session'] ?? null,
            from_city: order['city'] ?? null,
            batch: args['p_batch'] ?? order['batch'] ?? null,
            session: args['p_session'] ?? order['session'] ?? null,
            city: args['p_city'] ?? order['city'] ?? null,
            rescheduled: true,
          } as T
        }
        if (name === 'refund_order') {
          return {
            order_id: order['order_id'],
            refund_id: 'refund-fake',
            status: 'Refund',
            amount: order['gross_amount'] ?? 0,
            refunded_at: new Date().toISOString(),
          } as T
        }
        return {
          order_id: order['order_id'],
          refund_id: 'refund-fake',
          status: order['previous_status'] ?? 'Paid',
          reverted_at: new Date().toISOString(),
        } as T
      }

      if (name === 'wa_reminder_claim') {
        const tasks = (state.waClaimTasks ?? []).map((task) => ({ ...task }))
        for (const task of tasks) {
          state.waReminderLogs.push({
            id: task['log_id'],
            advertiser_id: task['advertiser_id'],
            advertiser_name: task['advertiser_name'],
            product_code: task['product_code'],
            product_name: task['product_name'],
            group_id: task['group_id'],
            event_type: task['event_type'] ?? null,
            message: task['message'],
            status: 'queued',
            attempts: 1,
            claimed_at: args['p_now'],
            created_at: args['p_now'],
            reminder_date: String(args['p_now']).slice(0, 10),
          })
        }
        return tasks as T
      }

      if (name === 'wa_reminder_mark') {
        const log = state.waReminderLogs.find((row) => row['id'] === args['p_id'])
        if (log === undefined || log['status'] !== 'queued') return { updated: false } as T
        log['status'] = args['p_status']
        log['fonnte_message_id'] = args['p_fonnte_message_id'] ?? null
        log['error'] = args['p_error'] ?? null
        log['sent_at'] = args['p_status'] === 'sent' ? '2026-10-13T08:00:00.000Z' : null
        return { updated: true } as T
      }

      if (name === 'wa_reminder_preview') {
        if (state.waPreview !== undefined) return { ...state.waPreview } as T
        const product = state.config.products.find((row) => String(row['code']).toUpperCase() === String(args['p_product_code']).toUpperCase())
        const template = state.waReminderTemplates.find((row) => row['id'] === args['p_template_id'])
        if (!product || !template) {
          return { found: false, reason: !product ? 'PRODUCT_NOT_FOUND' : 'TEMPLATE_NOT_FOUND' } as T
        }
        const group = state.waProductGroups.find(
          (row) => row['product_id'] === product['id'] && row['is_active'] !== false,
        )
        if (!group) return { found: false, reason: 'GROUP_NOT_FOUND' } as T
        const assignedIds = state.productAdvertisers
          .filter((link) => link['product_id'] === product['id'])
          .map((link) => link['advertiser_id'])
        const advertisers = state.config.advertisers
          .filter((row) => assignedIds.includes(row['id']) && row['active'] !== false)
          .map((row) => ({ code: String(row['code']), name: String(row['name']), salutation: row['salutation'] === undefined ? null : String(row['salutation'] ?? '') }))
          .sort((left, right) => left.name.localeCompare(right.name, 'id') || left.code.localeCompare(right.code, 'id'))
        if (advertisers.length === 0) return { found: false, reason: 'EVENT_TYPE_NOT_FOUND' } as T
        const eventType = String(args['p_event_type'] ?? '') === '' ? 'Seminar Offline' : String(args['p_event_type'])
        const mentionScope = args['p_mention_scope'] === 'missing'
          ? 'missing'
          : args['p_mention_scope'] === 'assigned' ? 'assigned' : 'all'
        const labels = advertisers.map((row) => `${row.salutation === null || row.salutation.trim() === '' ? '' : `${row.salutation.trim()} `}${row.name}`)
        const codes = advertisers.map((row) => row.code)
        const reportUrl = `${args['p_base_url']}/report-spend?productCode=${product['code']}&eventType=${eventType.replaceAll(' ', '%20')}`
        return {
          found: true,
          group_id: group['fonnte_group_id'],
          mention_scope: mentionScope,
          message: String(template['message_content'])
            .replaceAll('{{mention}}', labels.join(', '))
            .replaceAll('{{advertiser_name}}', labels.join(', '))
            .replaceAll('{{store_name}}', labels.join(', '))
            .replaceAll('{{advertiser_code}}', codes.join(', '))
            .replaceAll('{{product_name}}', String(product['name']))
            .replaceAll('{{product_code}}', String(product['code']))
            .replaceAll('{{event_type}}', eventType)
            .replaceAll('{{date}}', '2026-11-10')
            .replaceAll('{{leads}}', '5')
            .replaceAll('{{paid}}', '2')
            .replaceAll('{{report_url}}', reportUrl),
          leads: 5,
          paid: 2,
          advertisers,
          product_code: product['code'],
          product_name: product['name'],
          event_type: eventType,
          reminder_date: String(args['p_now']).slice(0, 10),
        } as T
      }

      if (name === 'ad_calendar_page') {
        const from = args['p_from'] === null || args['p_from'] === undefined ? null : String(args['p_from'])
        const to = args['p_to'] === null || args['p_to'] === undefined ? null : String(args['p_to'])
        const today = new Date().toISOString().slice(0, 10)
        const rows = state.adCalendar
          .filter((row) => {
            const deadline = String(row['deadline_date'] ?? '')
            return (from === null || deadline >= from) && (to === null || deadline <= to)
          })
          .map((row) => {
            const product = state.config.products.find(
              (item) => String(item['code'] ?? '').toUpperCase() === String(row['product_code'] ?? '').toUpperCase(),
            )
            const advertiser = state.config.advertisers.find((item) => item['id'] === row['advertiser_id'])
            const event = state.eventCalendar.find((item) => item['id'] === row['event_id'])
            const batch = String(row['batch'] ?? '')
            const orderDates = state.orders
              .filter((order) => {
                const productCode = String(order['product_code'] ?? '').toUpperCase()
                const advertiserCode = String(order['advertiser_code'] ?? '').toUpperCase()
                return productCode === String(row['product_code'] ?? '').toUpperCase()
                  && advertiserCode === String(advertiser?.['code'] ?? '').toUpperCase()
                  && String(order['batch'] ?? '') === batch
                  && order['source'] !== 'ots'
                  && order['product_parse_status'] !== 'invalid'
              })
              .map((order) => String(order['source_created_at'] ?? order['created_at'] ?? '').slice(0, 10))
              .filter((value) => value !== '')
              .sort()
            const reportDates = state.adSpendReports
              .filter((report) => report['advertiser_id'] === row['advertiser_id']
                && (report['product_id'] === product?.['id'] || report['product_code'] === row['product_code'])
                && String(report['batch'] ?? '') === batch)
              .map((report) => String(report['date_from'] ?? '').slice(0, 10))
              .filter((value) => value !== '')
              .sort()
            const publishDate = orderDates[0] ?? reportDates[0] ?? null
            const publishSource = orderDates[0] !== undefined ? 'order' : reportDates[0] !== undefined ? 'report' : null
            const deadline = String(row['deadline_date'] ?? '')
            const daysLate = publishDate === null ? null : Math.round((Date.parse(`${publishDate}T00:00:00Z`) - Date.parse(`${deadline}T00:00:00Z`)) / 86_400_000)
            const upcoming = publishDate === null && deadline > today
            const score = upcoming ? null
              : publishDate === null ? 0
              : daysLate !== null && daysLate <= 0 ? 10
              : daysLate !== null && daysLate <= 3 ? 8
              : daysLate !== null && daysLate <= 7 ? 6
              : daysLate !== null && daysLate <= 14 ? 4
              : daysLate !== null && daysLate <= 30 ? 2
              : 0
            const status = upcoming ? 'upcoming'
              : publishDate === null ? 'unpublished'
              : daysLate !== null && daysLate <= 0 ? 'on_time'
              : 'late'
            return {
              id: row['id'],
              event_id: row['event_id'],
              event_date: event?.['event_date'] ?? null,
              category: event?.['category'] ?? null,
              start_time: event?.['start_time'] ?? null,
              location: event?.['location'] ?? null,
              product_code: row['product_code'],
              product_name: product?.['name'] ?? row['product_code'],
              advertiser_code: advertiser?.['code'] ?? null,
              advertiser_name: advertiser?.['name'] ?? null,
              batch: row['batch'],
              deadline_date: row['deadline_date'],
              publish_date: publishDate,
              publish_source: publishSource,
              days_late: daysLate,
              score,
              status,
              incomplete: row['advertiser_id'] === null || row['batch'] === '?',
              source: row['source'] ?? 'manual',
            }
          })
        return {
          rows,
          products: state.config.products.filter((row) => row['active'] !== false).map((row) => ({ code: row['code'], name: row['name'] })),
          advertisers: state.config.advertisers.filter((row) => row['active'] !== false).map((row) => ({ code: row['code'], name: row['name'] })),
          events: state.eventCalendar.map((event) => {
            const product = state.config.products.find((row) => row['code'] === event['product_code'])
            return { ...event, product_name: product?.['name'] ?? event['product_code'] }
          }),
        } as T
      }

      if (name === 'ai_cancel_draft') {
        const draft = state.aiDrafts.find((row) => row['id'] === args['p_draft_id'])
        if (!draft) return { status: 'NOT_FOUND' } as T
        if (draft['wa_group_id'] !== args['p_group_id']) return { status: 'WRONG_GROUP' } as T
        if (draft['status'] !== 'pending') return { status: 'NOT_PENDING' } as T
        draft['status'] = 'cancelled'
        return { status: 'CANCELLED' } as T
      }

      if (name === 'ai_confirm_draft') {
        const draft = state.aiDrafts.find((row) => row['id'] === args['p_draft_id'])
        if (!draft) return { status: 'NOT_FOUND' } as T
        if (draft['wa_group_id'] !== args['p_group_id']) return { status: 'WRONG_GROUP' } as T
        if (draft['status'] !== 'pending') return { status: 'NOT_PENDING' } as T
        if (Date.parse(String(draft['expires_at'])) <= Date.parse('2026-10-13T08:00:00.000Z')) {
          draft['status'] = 'expired'
          return { status: 'EXPIRED' } as T
        }

        const selection = Array.isArray(args['p_selection']) ? (args['p_selection'] as number[]) : null
        const chosen = (index: number): boolean => selection === null || selection.length === 0 || selection.includes(index)
        const product = state.config.products.find((row) => row['code'] === draft['product_code'])
        if (!product || product['active'] === false) {
          draft['status'] = 'failed'
          return { status: 'FAILED', reason: 'PRODUCT_INACTIVE' } as T
        }

        const created: string[] = []
        const deleted: string[] = []
        let skipped = 0
        let firstEventId: string | null = null
        let firstDate: string | null = null
        let firstTime: string | null = null
        let adSaved = 0
        let adSkipped = 0
        let adIncomplete = false
        let adBatch: string | null = null
        let adDeadline: string | null = null
        let adRule: string | null = null
        const addDays = (date: string, days: number): string => {
          const value = new Date(`${date}T00:00:00Z`)
          value.setUTCDate(value.getUTCDate() + days)
          return value.toISOString().slice(0, 10)
        }

        if (draft['command'] === 'add') {
          const payload = draft['payload'] as { items?: Array<Record<string, unknown>>; batch?: string | null; advertiser_codes?: string[] }
          const items = payload.items ?? []
          items.forEach((item, index) => {
            if (!chosen(index + 1)) return
            if (item['valid'] !== true) { skipped += 1; return }
            const duplicate = state.eventCalendar.some((row) =>
              row['product_code'] === draft['product_code']
              && row['event_date'] === item['event_date']
              && String(row['start_time'] ?? '').slice(0, 5) === item['start_time']
              && String(row['location'] ?? '').toLowerCase() === String(item['location'] ?? '').toLowerCase())
            if (duplicate) { skipped += 1; return }
            const id = generatedUuid(state.eventCalendar.length + 5000)
            state.eventCalendar.push({
              id,
              product_code: draft['product_code'],
              category: item['category'],
              event_date: item['event_date'],
              start_time: `${String(item['start_time'])}:00`,
              location: item['location'],
              city: item['city'] ?? null,
              source: 'ai',
              ai_draft_id: draft['id'],
              created_by: args['p_actor'],
              updated_by: args['p_actor'],
            })
            created.push(id)
            const eventDate = String(item['event_date'] ?? '')
            const eventTime = String(item['start_time'] ?? '')
            if (firstDate === null || eventDate < firstDate || (eventDate === firstDate && eventTime < (firstTime ?? '99:99'))) {
              firstDate = eventDate
              firstTime = eventTime
              firstEventId = id
            }
          })

          if (firstDate !== null && firstEventId !== null) {
            adBatch = (payload.batch ?? '').trim() === '' ? '?' : String(payload.batch).trim()
            const h21 = addDays(firstDate, -21)
            if (h21 >= '2026-10-13') {
              adDeadline = h21
              adRule = 'H-21'
            } else {
              adDeadline = addDays(firstDate, -14)
              adRule = 'H-14'
            }

            const codes = payload.advertiser_codes ?? []
            const linkedIds = state.productAdvertisers
              .filter((link) => link['product_id'] === product['id'])
              .map((link) => String(link['advertiser_id']))
            const advertisers = state.config.advertisers.filter((advertiser) =>
              advertiser['active'] !== false
              && linkedIds.includes(String(advertiser['id']))
              && codes.includes(String(advertiser['code'])),
            )
            const targets: Array<string | null> = advertisers.length > 0
              ? advertisers.map((advertiser) => String(advertiser['id']))
              : [null]
            adIncomplete = adBatch === '?' || advertisers.length === 0

            for (const advertiserId of targets) {
              const existing = state.adCalendar.find((row) =>
                row['advertiser_id'] === advertiserId
                && row['product_code'] === draft['product_code']
                && row['batch'] === adBatch
                && (advertiserId !== null || row['event_id'] === firstEventId),
              )
              if (advertiserId !== null && existing !== undefined && existing['source'] === 'manual') {
                adSkipped += 1
                continue
              }
              if (existing !== undefined) {
                existing['event_id'] = firstEventId
                existing['deadline_date'] = adDeadline
                existing['source'] = 'ai'
                existing['ai_draft_id'] = draft['id']
                existing['updated_by'] = args['p_actor']
              } else {
                state.adCalendar.push({
                  id: generatedUuid(state.adCalendar.length + 9000),
                  event_id: firstEventId,
                  advertiser_id: advertiserId,
                  product_code: draft['product_code'],
                  batch: adBatch,
                  deadline_date: adDeadline,
                  source: 'ai',
                  ai_draft_id: draft['id'],
                  created_by: args['p_actor'],
                  updated_by: args['p_actor'],
                })
              }
              adSaved += 1
            }
          }
        } else {
          const payload = draft['payload'] as { candidates?: Array<Record<string, unknown>> }
          const candidates = payload.candidates ?? []
          candidates.forEach((candidate, index) => {
            if (!chosen(index + 1)) return
            const eventIndex = state.eventCalendar.findIndex((row) => row['id'] === candidate['id'])
            if (eventIndex === -1) { skipped += 1; return }
            const event = state.eventCalendar[eventIndex] as Record<string, unknown>
            if (event['product_code'] !== draft['product_code']) { skipped += 1; return }
            if (state.adCalendar.some((row) => row['event_id'] === event['id'])) { skipped += 1; return }
            const snapshot = Array.isArray(draft['deleted_snapshot']) ? draft['deleted_snapshot'] as unknown[] : []
            draft['deleted_snapshot'] = [...snapshot, { ...event }]
            state.eventCalendar.splice(eventIndex, 1)
            deleted.push(String(event['id']))
          })
        }

        draft['status'] = created.length + deleted.length > 0 ? 'confirmed' : 'failed'
        draft['created_ids'] = created
        draft['deleted_ids'] = deleted
        draft['confirmed_at'] = '2026-10-13T08:00:00.000Z'
        draft['error'] = created.length + deleted.length === 0 ? 'NO_ROW_SAVED' : null
        return {
          status: created.length + deleted.length > 0 ? 'CONFIRMED' : 'FAILED',
          saved: created.length + deleted.length,
          skipped,
          created_ids: created,
          deleted_ids: deleted,
          ad_calendar_saved: adSaved,
          ad_calendar_skipped: adSkipped,
          ad_calendar_incomplete: adIncomplete,
          ad_batch: adBatch,
          ad_deadline_date: adDeadline,
          ad_deadline_rule: adRule,
        } as T
      }

      throw new Error(`RPC tidak dikenal di tiruan: ${name}`)
    },

    async selectRows<T>(table: string, query: Record<string, string>, columns: string): Promise<T[]> {
      const rows = rowsOf(state, table)
      const matched = rows.filter((row) => matchesQuery(row, query))
      const offset = Number(query['offset'] ?? 0)
      const end = query['limit'] === undefined ? undefined : offset + Number(query['limit'])
      return matched.slice(offset, end).map((row) => project(row, columns) as T)
    },

    async countRows(table: string, query: Record<string, string>): Promise<number> {
      return rowsOf(state, table).filter((row) => matchesQuery(row, query)).length
    },

    async insertRow<T>(table: string, row: Record<string, unknown>, columns = '*'): Promise<T> {
      nextId += 1

      if (table === 'app_sessions') {
        const session: FakeSession = {
          id: `session-${nextId}`,
          user_id: String(row['user_id']),
          token_hash: String(row['token_hash']),
          expires_at: String(row['expires_at']),
          revoked_at: null,
          last_used_at: null,
        }
        state.sessions.push(session)
        return project(session as unknown as Record<string, unknown>, columns) as T
      }

      if (table === 'attendance_events') {
        return project(insertAttendance(state, row), columns) as T
      }

      if (table === 'users') {
        const user: FakeUser = { ...(row as unknown as FakeUser), id: `user-${nextId}` }
        state.users.push(user)
        return project(user as unknown as Record<string, unknown>, columns) as T
      }

      if (table === 'webhook_logs') {
        state.webhookLogs.push({ id: `log-${nextId}`, ...row })
        return project(row, columns) as T
      }

      // Tabel konfigurasi atau tabel dinamis lainnya.
      const configRows = rowsOf(state, table)
      const created = { id: row['id'] ?? generatedUuid(nextId), active: true, ...row }
      assertFakeUnique(table, configRows, created)
      configRows.push(created)
      return project(created, columns) as T
    },

    async updateRows(table: string, query: Record<string, string>, patch: Record<string, unknown>): Promise<void> {
      const rows = rowsOf(state, table)

      for (const row of rows) {
        if (!matchesQuery(row, query)) continue
        // Perubahan kode tetap melewati aturan unik, seperti di database.
        assertFakeUnique(table, rows, { ...row, ...patch })
        Object.assign(row, patch)
      }
    },

    async deleteRows(table: string, query: Record<string, string>): Promise<void> {
      const rows = rowsOf(state, table)
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        const row = rows[i]
        if (row !== undefined && matchesQuery(row, query)) {
          rows.splice(i, 1)
        }
      }
    },
  }
}

function insertAttendance(state: FakeState, row: Record<string, unknown>): Record<string, unknown> {
  const created: Record<string, unknown> = {
    id: generatedUuid(state.attendanceEvents.length + 100),
    clicked_at: '2026-10-13T08:00:00.000Z',
    scanner_user_id: null,
    ...row,
  }
  state.attendanceEvents.push(created)
  return created
}

function isFakeObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rowsOf(state: FakeState, table: string): Array<Record<string, unknown>> {
  switch (table) {
    case 'users':
      return state.users as unknown as Array<Record<string, unknown>>
    case 'app_sessions':
      return state.sessions as unknown as Array<Record<string, unknown>>
    case 'orders':
      return state.orders
    case 'attendance_events':
      return state.attendanceEvents
    case 'app_settings':
      return state.appSettings
    case 'products':
      return state.config.products
    case 'advertisers':
      return state.config.advertisers
    case 'event_types':
      return state.config.eventTypes
    case 'sessions_config':
      return state.config.sessions
    case 'payment_fee_rules':
      return state.config.feeRules
    case 'app_roles':
      return state.roles
    case 'app_permissions':
      return state.permissions
    case 'app_role_permissions':
      return state.rolePermissions
    case 'orderonline_connections':
      return state.orderonlineConnections
    case 'scalev_connections':
      return state.scalevConnections
    case 'product_aliases':
      return state.productAliases
    case 'user_product_access':
      return state.userProductAccess
    case 'wa_bot_settings':
      return state.waBotSettings
    case 'wa_reminder_groups':
      return state.waReminderGroups
    case 'wa_product_groups':
      return state.waProductGroups
    case 'product_advertisers':
      return state.productAdvertisers
    case 'wa_reminder_templates':
      return state.waReminderTemplates
    case 'wa_reminder_schedules':
      return state.waReminderSchedules
    case 'wa_reminder_logs':
      return state.waReminderLogs
    case 'follow_up_templates':
      return state.followUpTemplates
    case 'order_follow_up_marks':
      return state.orderFollowUpMarks
    case 'chat_threads':
      return state.chatThreads
    case 'chat_messages':
      return state.chatMessages
    case 'event_calendar':
      return state.eventCalendar
    case 'ad_calendar':
      return state.adCalendar
    case 'ad_spend_reports':
      return state.adSpendReports
    case 'ad_spend_cards':
      return state.adSpendCards
    case 'ai_settings':
      return state.aiSettings
    case 'ai_drafts':
      return state.aiDrafts
    case 'ai_runs':
      return state.aiRuns
    case 'wa_ai_inbox':
      return state.waAiInbox
    case 'performance_kpi_targets':
      return state.performanceKpiTargets
    default:
      throw new Error(`tabel tidak dikenal di tiruan: ${table}`)
  }
}

const CONFIG_TABLES = ['products', 'advertisers', 'event_types', 'sessions_config', 'payment_fee_rules']

/** Unik `code_normalized` (atau `identifier_normalized` untuk fee rule) — meniru index unik database. */
function assertFakeUnique(table: string, rows: Array<Record<string, unknown>>, row: Record<string, unknown>): void {
  if (!CONFIG_TABLES.includes(table)) return

  const isFeeRule = table === 'payment_fee_rules'
  const field = isFeeRule ? 'identifier' : 'code'
  const key = isFeeRule
    ? normalizeFakeIdentifier(String(row[field] ?? ''))
    : normalizeFakeCode(String(row[field] ?? ''))

  const clash = rows.some((existing) => {
    // Baris yang sedang diubah tidak dibandingkan dengan dirinya sendiri.
    if (existing['id'] !== undefined && existing['id'] === row['id']) return false
    const existingKey = isFeeRule
      ? normalizeFakeIdentifier(String(existing[field] ?? ''))
      : normalizeFakeCode(String(existing[field] ?? ''))
    if (existingKey !== key) return false
    // Pada fee rule, yang unik hanyalah rule AKTIF (index parsial di 0008).
    if (isFeeRule) return (row['active'] ?? true) === true && (existing['active'] ?? true) === true
    return true
  })

  if (clash) throw new DbError('23505', `fake: ${field} ${key} sudah ada`)
}

function normalizeFakeCode(value: string): string {
  return value.trim().toUpperCase()
}

function normalizeFakeIdentifier(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Filter PostgREST seperlunya.
 *
 * Mendukung `eq.`, `is.null`, `is.true`, `gt.`, `in.(...)`, `ilike.<pola>` dengan
 * `*` sebagai wildcard, dan `or=(...)`. Cukup untuk filter yang benar-benar
 * dipakai handler; bukan implementasi PostgREST yang lengkap.
 */
function matchesQuery(row: Record<string, unknown>, query: Record<string, string>): boolean {
  return Object.entries(query).every(([key, expression]) => {
    if (['order', 'offset', 'limit'].includes(key)) return true
    if (expression.startsWith('like.')) return String(row[key] ?? '').startsWith(expression.slice(5).replace(/\*$/, ''))
    if (key === 'or') return matchesOrExpression(row, expression)
    if (key === 'and') return matchesAndExpression(row, expression)

    const value = row[key]

    if (expression === 'is.null') return value === null || value === undefined
    if (expression === 'is.true') return value === true
    if (expression === 'is.false') return value === false || value === undefined
    if (expression.startsWith('gte.')) return typeof value === 'string' && value >= expression.slice(4)
    if (expression.startsWith('gt.')) return typeof value === 'string' && value > expression.slice(3)
    if (expression.startsWith('eq.')) return String(value ?? '') === expression.slice(3)
    if (expression.startsWith('in.')) {
      // PostgREST membuang tanda kutip ganda di sekitar nilai daftar.
      const list = expression.slice(3).replace(/^\(|\)$/g, '').split(',').map((item) => item.replace(/^"|"$/g, ''))
      return list.includes(String(value ?? ''))
    }
    if (expression.startsWith('ilike.')) return matchesIlike(value, expression.slice(6))

    throw new Error(`operator filter tidak dikenal di tiruan: ${expression}`)
  })
}

function matchesAndExpression(row: Record<string, unknown>, expression: string): boolean {
  const inner = expression.replace(/^\(|\)$/g, '')
  return inner.split(',').every((clause) => {
    const separator = clause.indexOf('.')
    if (separator === -1) return false
    const column = clause.slice(0, separator)
    const operator = clause.slice(separator + 1)
    const value = row[column]
    const operand = (text: string): string => text.replace(/^"|"$/g, '')
    if (operator.startsWith('gte.')) return typeof value === 'string' && value >= operand(operator.slice(4))
    if (operator.startsWith('lt.')) return typeof value === 'string' && value < operand(operator.slice(3))
    if (operator.startsWith('lte.')) return typeof value === 'string' && value <= operand(operator.slice(4))
    if (operator.startsWith('gt.')) return typeof value === 'string' && value > operand(operator.slice(3))
    throw new Error(`and: operator tidak didukung: ${operator}`)
  })
}

function matchesOrExpression(row: Record<string, unknown>, expression: string): boolean {
  const inner = expression.replace(/^\(|\)$/g, '')
  return inner.split(',').some((clause) => {
    const separator = clause.indexOf('.')
    if (separator === -1) return false
    const column = clause.slice(0, separator)
    const operator = clause.slice(separator + 1)
    if (!operator.startsWith('ilike.')) throw new Error(`or: operator tidak didukung: ${operator}`)
    return matchesIlike(row[column], operator.slice(6))
  })
}

function matchesIlike(value: unknown, pattern: string): boolean {
  const text = String(value ?? '').toLowerCase()
  const needle = pattern.replace(/^\*|\*$/g, '').toLowerCase()
  return text.includes(needle)
}

function project(row: Record<string, unknown>, columns: string): Record<string, unknown> {
  if (columns === '*') return { ...row }
  const selected: Record<string, unknown> = {}
  for (const column of columns.split(',').map((value) => value.trim())) {
    if (column in row) selected[column] = row[column]
  }
  return selected
}

/** Base64 standar (bukan base64url) untuk badan PEM. */
function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function toPem(der: ArrayBuffer, label: string): string {
  const base64 = toBase64(new Uint8Array(der))
  const lines = base64.match(/.{1,64}/g) ?? []
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----`
}

/** Pasangan kunci ES256 baru, dalam bentuk yang diterima `Env`. */
export async function createTestKeyPair(): Promise<{ privatePem: string; keyId: string }> {
  const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
  return { privatePem: toPem(pkcs8, 'PRIVATE KEY'), keyId: 'test-key-1' }
}

export async function createTestEnv(overrides: Partial<Env> = {}): Promise<Env> {
  const { privatePem, keyId } = await createTestKeyPair()
  return {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_SECRET_KEY: 'service-key-yang-tidak-boleh-bocor',
    APP_JWT_PRIVATE_KEY: privatePem,
    APP_JWT_KEY_ID: keyId,
    ...overrides,
  }
}

export const TEST_ORIGIN = 'https://app.example.com'

export function makeRequest(options: {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT'
  path: string
  /** Body yang akan di-JSON-stringify. */
  body?: unknown
  /** Body mentah, untuk menguji payload yang bukan JSON. */
  rawBody?: string
  headers?: Record<string, string>
  /** `null` berarti header Origin sengaja tidak dikirim. */
  origin?: string | null
}): Request {
  const headers = new Headers(options.headers ?? {})
  const origin = options.origin === undefined ? TEST_ORIGIN : options.origin
  if (origin !== null) headers.set('origin', origin)

  const init: RequestInit = { method: options.method, headers }
  if (options.rawBody !== undefined) {
    init.body = options.rawBody
  } else if (options.body !== undefined) {
    headers.set('content-type', 'application/json')
    init.body = JSON.stringify(options.body)
  }

  return new Request(`${TEST_ORIGIN}${options.path}`, init)
}

export const FIXED_NOW = (): Date => new Date('2026-10-13T08:00:00.000Z')

/**
 * Bangun API dari environment yang SUDAH ada.
 *
 * Dipakai test yang perlu menandatangani token sendiri dengan kunci yang sama
 * dengan yang dipakai handler — kalau env-nya berbeda, token akan ditolak
 * karena `kid`/kunci tidak cocok dan test menjadi tidak bermakna.
 */
export function createApiWithEnv(env: Env, state: FakeState, now: () => Date = FIXED_NOW): Api {
  return createApi({ env, db: createFakeDb(state), routes: ROUTES, now })
}

export async function createTestApi(
  state: FakeState,
  options: { env?: Partial<Env>; now?: () => Date } = {},
): Promise<{ api: Api; env: Env }> {
  const env = await createTestEnv(options.env)
  const api = createApiWithEnv(env, state, options.now ?? FIXED_NOW)
  return { api, env }
}

/** Ekstrak nilai cookie dari header `set-cookie`. */
export function readSetCookie(response: Response, name: string): string | null {
  const header = response.headers.get('set-cookie')
  if (header === null) return null
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return null
}

export async function readBody<T>(response: Response): Promise<T> {
  return (await response.json()) as T
}

/** Pengguna uji standar. */
export function fakeUser(overrides: Partial<FakeUser> = {}): FakeUser {
  return {
    id: 'user-admin',
    username: 'admin1',
    display_name: 'Admin Satu',
    role: 'admin',
    avatar_emoji: null,
    active: true,
    has_all_product_access: true,
    password: 'rahasia123',
    ...overrides,
  }
}

/** Login sebagai user uji dan kembalikan access token-nya. */
export async function loginAndGetToken(
  api: Api,
  username: string,
  password = 'rahasia123',
): Promise<{ accessToken: string; refreshToken: string | null }> {
  const response = await api(
    makeRequest({ method: 'POST', path: '/api/auth/login', body: { username, password } }),
  )
  const body = (await response.json()) as { ok: boolean; data?: { access_token: string } }
  if (!body.ok || body.data === undefined) throw new Error(`login gagal untuk ${username}`)

  return {
    accessToken: body.data.access_token,
    refreshToken: readSetCookie(response, 'dvflow_refresh'),
  }
}
