/**
 * Parsing payload webhook Fonnte, perintah double-slash (`//`), dan kunci
 * dedupe Citta AI (A82, A86, A102).
 *
 * Dipisahkan dari `handlers.ts` agar aturan pemicu & anti-duplikat murni,
 * mudah diaudit, dan tidak memperbesar file handler utama.
 */
import { readScalarString, readString } from '../http/response'

/**
 * Pemicu ketat serba double-slash di awal pesan (A102):
 * - Anchor `^` mencegah kecocokan dengan URL (`https://...`, `http://...`)
 *   atau `//` di tengah kalimat.
 * - Setelah `//add` / `//delete` WAJIB spasi, baris baru, atau akhir pesan,
 *   sehingga protocol-relative URL (`//add.example.com/x`, `//add/test`)
 *   tidak pernah tertangkap.
 * - `//ya` / `//batal` harus utuh 1 pesan (boleh dibungkus `*...*` atau
 *   diakhiri `.` / `!`), sehingga `ya` polos, `/ya`, `//ya.com`, maupun
 *   `//ya nanti aja` selalu diabaikan.
 */
const ADD_COMMAND = /^\s*\/\/add(?:\s+([\s\S]*)|\s*)$/i
const DELETE_COMMAND = /^\s*\/\/delete(?:\s+([\s\S]*)|\s*)$/i
const CONFIRM_COMMAND = /^\s*\*?\s*\/\/ya(?:\s+(\d+))?\s*\*?\s*[.!]?\s*$/i
const CANCEL_COMMAND = /^\s*\*?\s*\/\/batal\s*\*?\s*[.!]?\s*$/i

const INVALID_ID_SENTINELS = new Set(['null', 'undefined', 'false', 'none', 'nan', '-'])
const NON_POSITIVE_INT = /^-?\d+$/
const POSITIVE_DIGITS = /^\d+$/

export type FonnteWebhookPayload = {
  message: string
  group: string
  sender: string
  member: string
  /** Kosong bila Fonnte mengirim `0` / nilai tidak sah (A102). */
  inboxId: string
  /** Kosong bila Fonnte mengirim `0` / bukan angka positif (A102). */
  timestamp: string
}

export type ParsedAiCommand =
  | { kind: 'add'; text: string }
  | { kind: 'delete'; text: string }
  | { kind: 'confirm'; selection: number | null }
  | { kind: 'cancel'; selection: null }

export function parseFonntePayload(body: Record<string, unknown>): FonnteWebhookPayload {
  const message = (readString(body, 'message') ?? '').trim()
  const group = readScalarString(body, 'group') ?? ''
  const sender = readScalarString(body, 'sender') ?? ''
  const member = readScalarString(body, 'member') ?? ''
  const rawInboxId = readScalarString(body, 'inboxid') ?? readScalarString(body, 'msgid')
  const rawTimestamp = readScalarString(body, 'timestamp')

  return {
    message,
    group,
    sender,
    member,
    inboxId: normalizeWebhookId(rawInboxId),
    timestamp: normalizeWebhookTimestamp(rawTimestamp),
  }
}

/**
 * Normalisasi ID pesan Fonnte.
 *
 * Saat fitur Inbox di device Fonnte nonaktif, Fonnte mengirim `inboxid: 0`.
 * Menyimpan `inbox:0` ke `wa_ai_inbox` (UNIQUE) memblokir seluruh perintah
 * berikutnya sebagai duplikat (A102). Nilai nol, negatif, atau sentinel
 * kosong dikembalikan sebagai `''` agar jatuh ke fallback aman.
 */
export function normalizeWebhookId(raw: string | null): string {
  if (raw === null) return ''
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  if (INVALID_ID_SENTINELS.has(trimmed.toLowerCase())) return ''
  if (NON_POSITIVE_INT.test(trimmed)) {
    const numeric = Number(trimmed)
    if (!Number.isFinite(numeric) || numeric <= 0) return ''
  }
  return trimmed
}

/**
 * Normalisasi timestamp webhook Fonnte.
 *
 * Hanya menerima angka bulat positif (> 0). Nilai `0` / `"0"` ditolak agar
 * tidak menghasilkan hash statis yang mengunci konfirmasi berulang.
 */
export function normalizeWebhookTimestamp(raw: string | null): string {
  if (raw === null) return ''
  const trimmed = raw.trim()
  if (!POSITIVE_DIGITS.test(trimmed)) return ''
  const numeric = Number(trimmed)
  if (!Number.isFinite(numeric) || numeric <= 0) return ''
  return trimmed
}

export function parseAiCommand(message: string): ParsedAiCommand | null {
  const addMatch = ADD_COMMAND.exec(message)
  if (addMatch !== null) {
    return { kind: 'add', text: (addMatch[1] ?? '').trim() }
  }

  const deleteMatch = DELETE_COMMAND.exec(message)
  if (deleteMatch !== null) {
    return { kind: 'delete', text: (deleteMatch[1] ?? '').trim() }
  }

  const confirmMatch = CONFIRM_COMMAND.exec(message)
  if (confirmMatch !== null) {
    const selection = confirmMatch[1] === undefined ? null : Number(confirmMatch[1])
    return { kind: 'confirm', selection }
  }

  if (CANCEL_COMMAND.test(message)) {
    return { kind: 'cancel', selection: null }
  }

  return null
}

/**
 * Kunci dedupe webhook (A86, A102).
 *
 * Urutan prioritas:
 * 1. `inbox:<id>` — hanya bila `inboxId` valid dan bukan `0` / negatif.
 * 2. `hash:<sha256>` dengan `timestamp` positif (> 0).
 * 3. `hash:<sha256>` dengan jendela 60 detik + `draftId` (khusus `confirm`/`cancel`)
 *    agar retry cepat Fonnte ditahan tetapi konfirmasi dua draft berbeda dalam
 *    menit yang sama tetap diproses.
 */
export async function dedupeKeyFor(input: {
  groupId: string
  member: string
  message: string
  inboxId: string
  timestamp: string
  draftId?: string
  nowMs: number
}): Promise<string> {
  if (input.inboxId !== '') return `inbox:${input.inboxId}`
  if (input.timestamp !== '') {
    return `hash:${await sha256Hex(`${input.groupId}|${input.member}|${input.message}|${input.timestamp}`)}`
  }
  const window = Math.floor(input.nowMs / 60_000)
  const scope = input.draftId !== undefined && input.draftId !== '' ? `${input.draftId}|` : ''
  return `hash:${await sha256Hex(`${input.groupId}|${input.member}|${scope}${input.message}|${window}`)}`
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
