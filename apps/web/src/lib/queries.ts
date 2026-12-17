import { EVENT_TYPE_NAME_BY_KIND, type EventKind } from '@dvflow/shared'
import { cacheIsFresh, createConfigCache } from './config-cache'
import type { CommonFilters, OrderFilters, PageSize, PresensiDateMode, PresensiFilters, PresensiSummaryFilters } from './filters'
import { toFilterArgs, toOrderArgs, toPresensiArgs, toPresensiSummaryArgs } from './filters'
import { supabaseRpc, supabaseSelect } from './supabase-rest'
export { CONFIG_CACHE_TTL_MS, invalidateConfigCaches } from './config-cache'

/**
 * Akses data halaman baca.
 *
 * Semuanya lewat RPC yang sudah ada di database (SECURITY INVOKER, jadi RLS
 * tetap berlaku) — bukan query PostgREST yang disusun di browser. Alasannya ada
 * di header `0020_orders_page.sql`: satu definisi filter, whitelist sort
 * ditegakkan server, dan ringkasan dihitung dari himpunan yang sama.
 */

export type DashboardSourceRow = {
  paid: number
  paid_tickets: number
  gross_amount: number
  sudah_hadir: number
}

export type DashboardSummary = {
  leads: number
  paid: number
  /** A25: total quantity order Paid (tiket terjual); 1 Order ID bisa 2+ tiket. */
  paid_tickets?: number
  pending: number
  cancelled: number
  conversion_rate: number | null
  gross_amount: number
  tax_amount: number
  epayment_tax_amount?: number
  platform_fee_amount?: number
  net_amount: number
  sudah_hadir: number
  belum_hadir: number
  attendance_rate: number | null
  /** A108: ringkasan per sumber (Via Iklan & OTS) dihitung dalam 1 pass RPC yang sama. */
  by_source?: {
    orderonline: DashboardSourceRow
    ots: DashboardSourceRow
  }
}

/**
 * A23: ringkasan kehadiran halaman Presensi (cukup izin Presensi, tanpa angka keuangan).
 * A61: angkanya dalam TIKET, bukan jumlah order.
 */
export type PresensiSummary = {
  paid_tickets: number
  sudah_hadir: number
  belum_hadir: number
  attendance_rate: number | null
  /** A68: rincian per sumber supaya total tiket + OTS tidak perlu dijumlah manual. */
  paid_tickets_online?: number
  paid_tickets_ots?: number
  sudah_hadir_online?: number
  sudah_hadir_ots?: number
  /** A68: jumlah order yang punya check-in pada rentang tanggal (mode Realtime). */
  attending_orders?: number
}

export type AppStatus = 'Pending' | 'Paid' | 'Cancelled' | 'Refund'
export type EventTypeName = 'Seminar Offline' | 'Webinar Online' | 'Hybrid'
export type AttendanceStatus =
  | 'Hadir'
  | 'Hadir Sebagian'
  | 'Belum Hadir'
  | 'Reschedule'
  | 'Data presensi tidak tersedia'
  | 'Refund'
  | 'Pending'
  | 'Cancelled'

/** Satu baris Master Order (PRD §45 + data snapshot untuk drawer). */
export type OrderProvider = 'orderonline' | 'scalev' | 'ots'

export type OrderRow = {
  source?: 'orderonline' | 'ots'
  /** A111: platform sumber transaksi (`orderonline`, `scalev`, atau `ots`). */
  provider?: OrderProvider
  /** A111: tautan pembayaran (PayLink) bila disediakan platform (mis. Scalev). */
  payment_link_url?: string | null
  id: string
  order_id: string
  name: string | null
  phone: string | null
  email: string | null
  product_raw: string | null
  product_parse_status: 'valid' | 'invalid'
  product_code: string | null
  product_name: string | null
  advertiser_code: string | null
  advertiser_name: string | null
  event_type: EventTypeName | null
  /** Batch/sesi/kota ASAL — dipakai laporan penjualan/iklan (A58). */
  batch: string | null
  session: string | null
  city: string | null
  /** Override acara tujuan reschedule; null bila tidak pernah reschedule. */
  event_batch?: string | null
  event_session?: string | null
  event_city?: string | null
  /** Acara efektif = tujuan bila ada, jika tidak asal. */
  effective_batch?: string | null
  effective_session?: string | null
  effective_city?: string | null
  rescheduled?: boolean
  has_attendance?: boolean
  raw_status: string | null
  app_status: AppStatus
  payment_method: string | null
  payment_provider: string | null
  payment_identifier: string | null
  gross_amount: number
  tax_amount: number
  net_amount: number
  /** A15 (0031): e-payment fee tax dan platform fee. */
  epayment_tax_amount?: number
  platform_fee_amount?: number
  epayment_tax_type_snapshot?: 'flat' | 'percentage' | null
  epayment_tax_value_snapshot?: number | null
  platform_fee_percent_snapshot?: number | null
  tax_mapping_status: 'mapped' | 'unmapped'
  fee_rule_name_snapshot: string | null
  fee_type_snapshot: 'flat' | 'percentage' | null
  fee_value_snapshot: number | null
  source_created_at: string | null
  source_updated_at: string | null
  created_at: string
  paid_at: string | null
  updated_at: string
}

export type OrdersPage = {
  rows: OrderRow[]
  total: number
  summary: { total: number; paid: number; pending: number }
}

export type OrderSortKey =
  | 'order_id'
  | 'name'
  | 'app_status'
  | 'gross_amount'
  | 'tax_amount'
  | 'net_amount'
  | 'created_at'
  | 'paid_at'
  | 'updated_at'

/** Baris presensi (PRD §103). `timestamps` sudah 10 terbaru dari database. */
export type PresensiRow = {
  source?: 'orderonline' | 'ots'
  order_id: string
  name: string | null
  phone: string | null
  product_code: string | null
  product_name: string | null
  advertiser_code: string | null
  advertiser_name: string | null
  event_type: EventTypeName | null
  /** Batch/sesi/kota acara EFEKTIF (tujuan reschedule bila ada). */
  batch: string | null
  session: string | null
  city: string | null
  /** Nilai asal untuk konteks drawer saat sudah reschedule. */
  original_batch?: string | null
  original_session?: string | null
  original_city?: string | null
  rescheduled?: boolean
  product_parse_status: 'valid' | 'invalid'
  app_status: AppStatus
  /** Nominal & jumlah tiket dibutuhkan modal Refund di drawer Presensi. */
  gross_amount: number
  quantity: number
  /** A61: tiket yang sudah hadir sepanjang waktu (0..quantity). */
  checked_in_tickets: number
  /** A68: tiket yang hadir di dalam rentang tanggal yang dipilih (mode Realtime). */
  checked_in_in_range?: number
  /** A62: nama operator yang melakukan check-in (kosong untuk webinar). */
  scanner_names?: string[]
  /** A61: baris presensi sudah terhapus retensi 30 hari. */
  attendance_data_expired: boolean
  attendance_status: AttendanceStatus
  total_activity: number
  latest_activity: string | null
  timestamps: string[] | null
  created_at: string
  paid_at: string | null
  updated_at: string
}

export type PresensiPage = {
  rows: PresensiRow[]
  total: number
  page: number
  page_size: number
}

export type PresensiSortKey =
  | 'order_id'
  | 'name'
  | 'total_activity'
  | 'latest_activity'
  | 'product_name'
  | 'batch'
  | 'session'
  | 'city'

export type SortDirection = 'asc' | 'desc'

/** A58: satu baris halaman Order Refund. Filter tanggal memakai tanggal refund. */
export type RefundRow = {
  order_id: string
  name: string | null
  phone: string | null
  product_code: string | null
  product_name: string | null
  advertiser_code: string | null
  advertiser_name: string | null
  event_type: EventTypeName | null
  batch: string | null
  session: string | null
  city: string | null
  event_batch: string | null
  event_session: string | null
  event_city: string | null
  rescheduled: boolean
  quantity: number
  gross_amount: number
  refund_amount: number
  refund_reason: string
  refunded_at: string
  refunded_by_name: string | null
  previous_status: AppStatus
}

export type RefundPage = {
  rows: RefundRow[]
  total: number
  page: number
  page_size: number
  summary: { total: number; tickets: number; amount: number }
}

export type RefundSortKey =
  | 'order_id'
  | 'name'
  | 'refunded_at'
  | 'amount'
  | 'product_name'
  | 'batch'
  | 'session'
  | 'city'

/** A59: ringkasan tiket Paid per sesi/kota untuk kartu Dashboard. */
export type SessionAdvertiser = {
  advertiser_code: string | null
  advertiser_name: string | null
  ots: boolean
  tickets: number
}

export type SessionSummaryRow = {
  session: string | null
  city: string | null
  event_type: EventTypeName | null
  tickets: number
  advertisers: SessionAdvertiser[]
}

export type SessionSummary = {
  summary: { tickets: number; sessions: number }
  rows: SessionSummaryRow[]
}

/** Riwayat reschedule (append-only), dibaca langsung lewat RLS. */
export type RescheduleHistoryRow = {
  id: string
  from_batch: string | null
  from_session: string | null
  from_city: string | null
  to_batch: string | null
  to_session: string | null
  to_city: string | null
  reason: string | null
  actor_name: string | null
  created_at: string
}

/**
 * PRD §41: Dashboard memakai satu set filter yang sama untuk seluruh KPI.
 * Tidak ada KPI yang boleh memakai filter sendiri.
 */
export async function fetchDashboardSummary(filters: CommonFilters, signal?: AbortSignal): Promise<DashboardSummary> {
  return supabaseRpc<DashboardSummary>('dashboard_summary', toFilterArgs(filters), signal)
}

export async function fetchPresensiSummary(
  filters: PresensiSummaryFilters,
  dateMode: PresensiDateMode = 'order',
  signal?: AbortSignal,
): Promise<PresensiSummary> {
  return supabaseRpc<PresensiSummary>('presensi_summary', toPresensiSummaryArgs(filters, dateMode), signal)
}

export async function fetchOrdersPage(
  filters: OrderFilters,
  options: { sort: OrderSortKey; direction: SortDirection; page: number; pageSize: PageSize; exporting?: boolean },
  signal?: AbortSignal,
): Promise<OrdersPage> {
  return supabaseRpc<OrdersPage>(options.exporting ? 'export_orders_page' : 'orders_page', {
    ...toOrderArgs(filters),
    p_sort: options.sort,
    p_sort_dir: options.direction,
    p_page: options.page,
    p_page_size: options.pageSize,
  }, signal)
}

export async function fetchPresensiPage(
  filters: PresensiFilters,
  options: { sort: PresensiSortKey; direction: SortDirection; page: number; pageSize: PageSize; exporting?: boolean },
  dateMode: PresensiDateMode = 'order',
  signal?: AbortSignal,
): Promise<PresensiPage> {
  return supabaseRpc<PresensiPage>(options.exporting ? 'export_presensi_page' : 'presensi_page', {
    ...toPresensiArgs(filters, dateMode),
    p_sort: options.sort,
    p_sort_dir: options.direction,
    p_page: options.page,
    p_page_size: options.pageSize,
  }, signal)
}

/**
 * A59: data per sesi di Dashboard. Produk + batch wajib diisi; parameter lain
 * mengikuti filter Dashboard yang sama.
 */
export async function fetchDashboardSessionSummary(filters: CommonFilters, signal?: AbortSignal): Promise<SessionSummary> {
  return supabaseRpc<SessionSummary>('dashboard_session_summary', toFilterArgs(filters), signal)
}

export async function fetchRefundPage(
  filters: CommonFilters,
  options: { sort: RefundSortKey; direction: SortDirection; page: number; pageSize: PageSize; exporting?: boolean },
  signal?: AbortSignal,
): Promise<RefundPage> {
  return supabaseRpc<RefundPage>(options.exporting ? 'export_refund_page' : 'refund_page', {
    ...toFilterArgs(filters),
    p_sort: options.sort,
    p_sort_dir: options.direction,
    p_page: options.page,
    p_page_size: options.pageSize,
  }, signal)
}

/**
 * Daftar konfigurasi untuk pilihan filter dan generator.
 *
 * Hanya baris AKTIF yang ditawarkan (05 §D02: "inactive product not offered in
 * selector"). Baris nonaktif tetap dipakai parser untuk order lama (K8) — itu
 * urusan ingestion, bukan urusan selector.
 *
 * Perhatikan `eventTypes` vs `eventTypeNames`: keduanya dibutuhkan dan nilainya
 * BERBEDA.
 *   * Generator butuh **kode** (`SO`), karena nama produk kanonik memakai kode —
 *     dan nama seperti "Seminar Offline" mengandung spasi sehingga selalu
 *     ditolak validator kode (01 §10).
 *   * Filter Order/Presensi butuh **nama** (`Seminar Offline`), karena itulah
 *     isi kolom `orders.event_type` (02 §9, K7).
 * Menukar keduanya adalah bug yang sulit terlihat: generator akan menolak
 * setiap input, dan filter tidak akan pernah cocok.
 */
export type ConfigOption = {
  value: string
  label: string
  /**
   * A75: nama baris konfigurasi tanpa kode (mis. `Master Tiktok Indonesia`).
   * Dipakai generator format berbasis nama produk; `label` tetap untuk tampilan.
   */
  name?: string
}

export type ConfigLists = {
  /** value = KODE produk. */
  products: ConfigOption[]
  /** value = KODE pengiklan. */
  advertisers: ConfigOption[]
  /** value = KODE event type (`SO`/`WO`) — untuk generator. */
  eventTypes: ConfigOption[]
  /** value = NAMA event type (`Seminar Offline`) — untuk filter. */
  eventTypeNames: ConfigOption[]
  /** value = KODE sesi. */
  sessions: ConfigOption[]
  /** Saran payment method dari identifier fee rule yang aktif. */
  paymentMethods: string[]
}

type CodeRow = { code: string; name: string }
type EventTypeRow = { code: string; name: string; kind: EventKind }

/**
 * Cache singkat untuk daftar konfigurasi (A100).
 *
 * Konfigurasi berubah jarang, tetapi filter dibaca di hampir semua halaman.
 * Tanpa cache, setiap halaman yang dipasang (termasuk saat pindah produk)
 * mengirim 5 query yang sama. Cache ini per tab, TTL 5 menit, dan dibersihkan
 * setelah Konfigurasi disimpan/diubah atau user berganti.
 */
const configListsCache = createConfigCache<ConfigLists>()
const productOptionsCache = createConfigCache<ConfigOption[]>()

export async function fetchConfigLists(options: { fresh?: boolean } = {}): Promise<ConfigLists> {
  const fresh = options.fresh === true
  const cached = configListsCache.read()
  if (!fresh && cacheIsFresh(cached)) return cached.value
  const inFlight = configListsCache.readInFlight()
  if (!fresh && inFlight !== null) return inFlight

  const version = configListsCache.nextVersion()
  const request = (async () => {
    const [products, advertisers, eventTypes, sessions, feeRules] = await Promise.all([
      fetchProductOptions({ fresh }),
      supabaseSelect<CodeRow>('advertisers', { active: 'is.true' }, 'code,name'),
      supabaseSelect<EventTypeRow>('event_types', { active: 'is.true' }, 'code,name,kind'),
      supabaseSelect<CodeRow>('sessions_config', { active: 'is.true' }, 'code,name'),
      supabaseSelect<{ identifier: string }>('payment_fee_rules', { active: 'is.true' }, 'identifier'),
    ])

    return {
      products,
      advertisers: toOptions(advertisers),
      eventTypes: toOptions(eventTypes),
      // orders.event_type diturunkan dari kind (Seminar Offline/Webinar Online/Hybrid), bukan
      // dari nama baris konfigurasi — filter harus memakai nilai turunan itu agar cocok.
      eventTypeNames: [...new Set(eventTypes.map((row) => EVENT_TYPE_NAME_BY_KIND[row.kind]).filter(Boolean))]
        .map((name) => ({ value: name, label: name }))
        .sort((left, right) => left.label.localeCompare(right.label, 'id')),
      sessions: toOptions(sessions),
      paymentMethods: [...new Set(feeRules.map((row) => row.identifier))].sort(),
    }
  })()

  configListsCache.writeInFlight(request)
  try {
    const value = await request
    if (version === configListsCache.currentVersion()) configListsCache.write(value)
    return value
  } finally {
    if (configListsCache.readInFlight() === request) configListsCache.writeInFlight(null)
  }
}

/**
 * Daftar produk aktif untuk pemilih produk global (A97).
 *
 * Dipisah dari `fetchConfigLists` supaya shell tidak perlu membaca tabel
 * konfigurasi lain hanya untuk mengisi satu dropdown. RLS `products` sudah
 * membatasi hasil ke produk yang boleh diakses user.
 */
export async function fetchProductOptions(options: { fresh?: boolean } = {}): Promise<ConfigOption[]> {
  const fresh = options.fresh === true
  const cached = productOptionsCache.read()
  if (!fresh && cacheIsFresh(cached)) return cached.value
  const inFlight = productOptionsCache.readInFlight()
  if (!fresh && inFlight !== null) return inFlight

  const version = productOptionsCache.nextVersion()
  const request = (async () => {
    const rows = await supabaseSelect<CodeRow>('products', { active: 'is.true', order: 'code.asc' }, 'code,name')
    return toOptions(rows)
  })()

  productOptionsCache.writeInFlight(request)
  try {
    const value = await request
    if (version === productOptionsCache.currentVersion()) productOptionsCache.write(value)
    return value
  } finally {
    if (productOptionsCache.readInFlight() === request) productOptionsCache.writeInFlight(null)
  }
}

/** A34: daftar produk & sesi untuk form OTS. RLS tetap membatasi produk sesuai scope user. */
export type OtsReferenceData = {
  products: Array<{ code: string; name: string }>
  sessions: Array<{ code: string; name: string }>
}

export async function fetchOtsReferenceData(): Promise<OtsReferenceData> {
  const [products, sessions] = await Promise.all([
    supabaseSelect<{ code: string; name: string }>('products', { active: 'is.true', order: 'code.asc' }, 'code,name'),
    supabaseSelect<{ code: string; name: string }>('sessions_config', { active: 'is.true', order: 'code.asc' }, 'code,name'),
  ])
  return { products, sessions }
}

export type AdvertiserChoice = { id: string; code: string; name: string; active: boolean }

/** A20: pilihan pengiklan untuk akun role Advertiser (Add Team). Termasuk nonaktif agar akun lama tetap terbaca. */
export async function fetchAdvertiserChoices(): Promise<AdvertiserChoice[]> {
  const rows = await supabaseSelect<AdvertiserChoice>('advertisers', { order: 'code.asc' }, 'id,code,name,active')
  return rows
}

/** Label pilihan: "Kode — Nama" supaya kode dan namanya sama-sama terbaca. */
function toOptions(rows: CodeRow[]): ConfigOption[] {
  return rows
    .map((row) => ({ value: row.code, label: `${row.code} — ${row.name}`, name: row.name }))
    .sort((left, right) => left.value.localeCompare(right.value, 'id'))
}
