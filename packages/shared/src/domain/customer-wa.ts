import { toWhatsAppNumber } from './follow-up'

/**
 * Aturan murni Otomasi WhatsApp Customer via Fonnte (A113).
 *
 * Nol dependensi I/O; dipakai bersama oleh backend (`packages/api`) dan
 * frontend (`apps/web`) agar validasi placeholder, quiet hours WIB, dan
 * rendering pratinjau pesan 100% konsisten.
 */
export const CUSTOMER_WA_TRIGGER_TYPES = [
  'order_created_pending',
  'unpaid_daily_followup',
  'payment_confirmed',
  'event_reminder',
  'post_event_followup',
  'order_rescheduled',
] as const

export const CUSTOMER_WA_JOB_TRIGGER_TYPES = [
  ...CUSTOMER_WA_TRIGGER_TYPES,
  'manual_gateway',
] as const

export const CUSTOMER_WA_PROVIDERS = ['scalev', 'orderonline', 'ots'] as const
export const CUSTOMER_WA_ATTENDANCE_FILTERS = ['all', 'attended', 'absent'] as const
export const CUSTOMER_WA_JOB_STATUSES = [
  'queued',
  'sending',
  'sent',
  'delivered',
  'read',
  'failed',
  'cancelled',
] as const

export const CUSTOMER_WA_PLACEHOLDERS = [
  'nama',
  'order_id',
  'produk',
  'jenis',
  'batch',
  'sesi',
  'kota',
  'tanggal_acara',
  'jam_acara',
  'lokasi',
  'link_bayar',
  'link_tiket',
] as const

export const CUSTOMER_WA_TEMPLATE_MAX_LENGTH = 4000

export type CustomerWaTriggerType = (typeof CUSTOMER_WA_TRIGGER_TYPES)[number]
export type CustomerWaJobTriggerType = (typeof CUSTOMER_WA_JOB_TRIGGER_TYPES)[number]
export type CustomerWaProvider = (typeof CUSTOMER_WA_PROVIDERS)[number]
export type CustomerWaAttendanceFilter = (typeof CUSTOMER_WA_ATTENDANCE_FILTERS)[number]
export type CustomerWaJobStatus = (typeof CUSTOMER_WA_JOB_STATUSES)[number]
export type CustomerWaPlaceholder = (typeof CUSTOMER_WA_PLACEHOLDERS)[number]
export type CustomerWaTemplateValues = Partial<Record<CustomerWaPlaceholder, string | null | undefined>>

export type CustomerWaTriggerMeta = {
  label: string
  description: string
  defaultRespectQuietHours: boolean
  defaultOffsetMinutes: number
  defaultOffsetDays: number
  defaultSendTimeWib: string | null
  usesOffsetMinutes: boolean
  usesOffsetDays: boolean
  usesSendTime: boolean
  usesAttendanceFilter: boolean
}

export const CUSTOMER_WA_TRIGGER_META: Record<CustomerWaTriggerType, CustomerWaTriggerMeta> = {
  order_created_pending: {
    label: 'Tagihan Order Baru (Pending)',
    description: 'Terkirim otomatis saat order baru masuk berstatus Pending (menyertakan link bayar).',
    defaultRespectQuietHours: false,
    defaultOffsetMinutes: 0,
    defaultOffsetDays: 0,
    defaultSendTimeWib: null,
    usesOffsetMinutes: true,
    usesOffsetDays: false,
    usesSendTime: false,
    usesAttendanceFilter: false,
  },
  unpaid_daily_followup: {
    label: 'Follow Up Unpaid Harian',
    description: 'Terkirim di H+x bila order masih Pending; otomatis dibatalkan jika sudah Paid/Cancelled.',
    defaultRespectQuietHours: true,
    defaultOffsetMinutes: 0,
    defaultOffsetDays: 1,
    defaultSendTimeWib: '09:00',
    usesOffsetMinutes: false,
    usesOffsetDays: true,
    usesSendTime: true,
    usesAttendanceFilter: false,
  },
  payment_confirmed: {
    label: 'Konfirmasi Bayar & Tiket (Paid)',
    description: 'Terkirim segera saat pembayaran lunas (Paid) untuk mengirimkan link tiket/Zoom.',
    defaultRespectQuietHours: false,
    defaultOffsetMinutes: 0,
    defaultOffsetDays: 0,
    defaultSendTimeWib: null,
    usesOffsetMinutes: true,
    usesOffsetDays: false,
    usesSendTime: false,
    usesAttendanceFilter: false,
  },
  event_reminder: {
    label: 'Pengingat Jadwal Acara (H-x)',
    description: 'Mengingatkan peserta Paid menjelang tanggal acara di Kalender (menghormati Reschedule).',
    defaultRespectQuietHours: true,
    defaultOffsetMinutes: 0,
    defaultOffsetDays: -1,
    defaultSendTimeWib: '09:00',
    usesOffsetMinutes: false,
    usesOffsetDays: true,
    usesSendTime: true,
    usesAttendanceFilter: false,
  },
  post_event_followup: {
    label: 'Follow Up Pasca Acara (H+x)',
    description: 'Terkirim setelah acara selesai; bisa disaring untuk yang Hadir atau Tidak Hadir.',
    defaultRespectQuietHours: true,
    defaultOffsetMinutes: 0,
    defaultOffsetDays: 1,
    defaultSendTimeWib: '10:00',
    usesOffsetMinutes: false,
    usesOffsetDays: true,
    usesSendTime: true,
    usesAttendanceFilter: true,
  },
  order_rescheduled: {
    label: 'Konfirmasi Reschedule',
    description: 'Terkirim otomatis saat jadwal peserta dipindahkan agar menerima info jadwal baru.',
    defaultRespectQuietHours: false,
    defaultOffsetMinutes: 0,
    defaultOffsetDays: 0,
    defaultSendTimeWib: null,
    usesOffsetMinutes: true,
    usesOffsetDays: false,
    usesSendTime: false,
    usesAttendanceFilter: false,
  },
}

export function isCustomerWaTriggerType(value: unknown): value is CustomerWaTriggerType {
  return typeof value === 'string' && (CUSTOMER_WA_TRIGGER_TYPES as readonly string[]).includes(value)
}

export function isCustomerWaProvider(value: unknown): value is CustomerWaProvider {
  return typeof value === 'string' && (CUSTOMER_WA_PROVIDERS as readonly string[]).includes(value)
}

export function isCustomerWaAttendanceFilter(value: unknown): value is CustomerWaAttendanceFilter {
  return typeof value === 'string' && (CUSTOMER_WA_ATTENDANCE_FILTERS as readonly string[]).includes(value)
}

export function isCustomerWaJobStatus(value: unknown): value is CustomerWaJobStatus {
  return typeof value === 'string' && (CUSTOMER_WA_JOB_STATUSES as readonly string[]).includes(value)
}

export function listCustomerWaPlaceholders(content: string): string[] {
  const found = new Set<string>()
  for (const match of content.matchAll(/\{\s*([a-zA-Z0-9_]+)\s*\}/g)) {
    const name = match[1]
    if (name !== undefined) found.add(name)
  }
  return [...found]
}

export type CustomerWaTemplateValidation =
  | { ok: true; placeholders: CustomerWaPlaceholder[] }
  | { ok: false; message: string; unknown?: string[] }

export function validateCustomerWaTemplate(content: string): CustomerWaTemplateValidation {
  const text = content.trim()
  if (text === '') return { ok: false, message: 'Isi pesan template wajib diisi.' }
  if (text.length > CUSTOMER_WA_TEMPLATE_MAX_LENGTH) {
    return { ok: false, message: `Isi pesan maksimal ${CUSTOMER_WA_TEMPLATE_MAX_LENGTH} karakter.` }
  }

  const known = new Set<string>(CUSTOMER_WA_PLACEHOLDERS)
  const used = listCustomerWaPlaceholders(text)
  const unknown = used.filter((name) => !known.has(name))
  if (unknown.length > 0) {
    return {
      ok: false,
      message: `Placeholder tidak dikenal: ${unknown.map((name) => `{${name}}`).join(', ')}.`,
      unknown,
    }
  }

  const stripped = text.replace(/\{\s*[a-zA-Z0-9_]+\s*\}/g, '')
  if (stripped.includes('{') || stripped.includes('}')) {
    return { ok: false, message: 'Ada kurung kurawal yang tidak membentuk placeholder yang sah.' }
  }

  return { ok: true, placeholders: used as CustomerWaPlaceholder[] }
}

export function renderCustomerWaTemplate(template: string, values: CustomerWaTemplateValues): string {
  const known = new Set<string>(CUSTOMER_WA_PLACEHOLDERS)
  return template.replace(/\{\s*([a-zA-Z0-9_]+)\s*\}/g, (whole, name: string) => {
    if (!known.has(name)) return whole
    const value = values[name as CustomerWaPlaceholder]
    return value === undefined || value === null ? '' : String(value)
  })
}

const STORE_PREFIX = /^([A-Z0-9]{1,4})-(.+)$/

/**
 * URL akses peserta (`/access/{slug}/{orderId}`) yang sama persis dengan tiket resmi (A27).
 * Order OTS tidak mempunyai tautan tiket online sehingga menghasilkan string kosong.
 */
export function buildParticipantTicketUrl(
  orderId: string,
  origin: string,
  orderSource?: string | null,
): string {
  const trimmed = orderId.trim()
  if (trimmed === '' || orderSource === 'ots' || /^OTS-\d+$/.test(trimmed)) return ''
  const base = origin.trim().replace(/\/$/, '')
  if (base === '') return ''
  const match = STORE_PREFIX.exec(trimmed)
  if (match === null) return `${base}/access/${encodeURIComponent(trimmed)}`
  return `${base}/access/${encodeURIComponent(match[1]!)}/${encodeURIComponent(match[2]!)}`
}

/**
 * Jam tenang WIB (Asia/Jakarta, UTC+7): di luar 08:00–19:59 WIB dianggap quiet hours.
 */
export function isWithinWibQuietHours(now: Date): boolean {
  const wibHour = (now.getUTCHours() + 7) % 24
  return wibHour < 8 || wibHour >= 20
}

export function normalizeCustomerWaPhone(phone: string | null | undefined): string | null {
  return toWhatsAppNumber(phone)
}

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'] as const

export function formatEventDateId(dateIso: string | null | undefined): string {
  if (!dateIso) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateIso.trim())
  if (!match) return dateIso.trim()
  const year = match[1]!
  const monthIdx = Number(match[2]) - 1
  const day = Number(match[3])
  const monthLabel = MONTHS_ID[monthIdx]
  if (!monthLabel || !Number.isFinite(day)) return dateIso.trim()
  return `${day} ${monthLabel} ${year}`
}

export function formatEventTimeWib(timeStr: string | null | undefined): string {
  if (!timeStr) return ''
  const match = /^(\d{2}):(\d{2})/.exec(timeStr.trim())
  if (!match) return timeStr.trim()
  return `${match[1]}:${match[2]} WIB`
}
