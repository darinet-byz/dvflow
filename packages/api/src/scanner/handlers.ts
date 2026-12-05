import { normalizeCode, SCANNER_SEARCH_LIMIT } from '@dvflow/shared'
import { ApiFailure } from '../http/errors'
import { buildIlikeOrFilter, sanitizeSearchTerm } from '../http/postgrest-filter'
import { ok, readJsonObject, readString } from '../http/response'
import type { Db } from '../db/types'
import type { RouteContext } from '../router'
import { allowsProduct, requirePermission, productAccess, productFilter } from '../permissions'
import { checkinSeminar } from '../participant/handlers'

/**
 * Scanner (03 §9–§11, 01 §14).
 *
 * Prinsip yang sama seperti check-in: QR hanyalah pengenal, dan seluruh syarat
 * diperiksa ulang di server. Manual Search memakai validasi yang **persis sama**
 * dengan QR — tidak ada jalur yang mem-bypass aturan Paid (H09).
 */

export type ScannerCandidate = {
  order_id: string
  name: string | null
  phone: string | null
  app_status: string
  product_code?: string | null
  product_name: string | null
  batch: string | null
  session: string | null
  city: string | null
  /** A61: progres check-in per tiket, supaya tombol Check-in tahu sisanya. */
  quantity: number
  checked_in_tickets: number
  remaining_tickets: number
  already_checked_in: boolean
  checked_in_at: string | null
}

type OrderSearchRow = {
  order_id: string
  name: string | null
  phone: string | null
  app_status: string
  product_code?: string | null
  product_name: string | null
  /** Nilai asal, dipakai sebagai fallback untuk data/fixture lama. */
  batch: string | null
  session: string | null
  city: string | null
  /** A58: kolom efektif — peserta reschedule muncul dengan acara tujuan. */
  effective_batch: string | null
  effective_session: string | null
  effective_city: string | null
  quantity: number | null
}

type CheckinProgress = { count: number; clickedAt: string | null }

/**
 * GET /api/scanner/search?q= (03 §10).
 *
 * Batasan yang dijaga:
 *   * hanya order dengan check-in di lokasi (**Seminar Offline**, **Hybrid**) — order webinar tidak pernah muncul di
 *     scanner seminar (03 §10);
 *   * hasil maksimum 20, dikerjakan server-side (H08);
 *   * teks pencarian dibersihkan lebih dulu supaya tidak dapat mengubah arti
 *     filter PostgREST (L06).
 *
 * Status Paid TIDAK dipakai sebagai filter di sini: operator justru perlu
 * menemukan order Pending untuk tahu bahwa peserta belum membayar, dan
 * check-in-nya tetap ditolak server dengan `ORDER_NOT_PAID` (H04).
 */
export async function scannerSearch(context: RouteContext): Promise<Response> {
  const actor = await requirePermission(context, 'operasional.scan_qr')
  const access = await productAccess(context, actor)

  const raw = context.url.searchParams.get('q')
  const term = sanitizeSearchTerm(raw)
  if (term === null || !isSearchLongEnough(term)) {
    return ok({ query: raw, candidates: [], checked_in_lookup: false })
  }

  // A103: filter opsional sesuai Product Scope aktif di UI (tetap dalam batas izin produk user).
  const rawProductCode = context.url.searchParams.get('product_code')
  const requestedProduct = rawProductCode ? normalizeCode(rawProductCode) : ''
  if (requestedProduct !== '' && !allowsProduct(access, requestedProduct)) {
    return ok({ query: raw, candidates: [] })
  }
  const scopeFilter = requestedProduct !== ''
    ? { product_code: `eq.${requestedProduct}` }
    : productFilter(access)

  const rows = await context.db.selectRows<OrderSearchRow>(
    'orders',
    {
      ...scopeFilter,
      // Hybrid juga punya jalur check-in di lokasi (A14).
      event_type: 'in.("Seminar Offline","Hybrid")',
      or: buildIlikeOrFilter(['order_id', 'name', 'phone'], term),
    },
    'order_id,name,phone,app_status,product_code,product_name,batch,session,city,effective_batch,effective_session,effective_city,quantity',
  )

  const ranked = rankCandidates(rows, term).slice(0, SCANNER_SEARCH_LIMIT)
  const checkins = await loadSeminarCheckins(
    context.db,
    ranked.map((row) => row.order_id),
  )

  return ok({
    query: raw,
    candidates: ranked.map((row) => {
      const progress = checkins.get(row.order_id) ?? null
      const quantity = Math.max(row.quantity ?? 1, 1)
      const checkedIn = Math.min(progress?.count ?? 0, quantity)
      return {
        order_id: row.order_id,
        name: row.name,
        phone: row.phone,
        app_status: row.app_status,
        product_code: row.product_code ?? null,
        product_name: row.product_name,
        batch: row.effective_batch ?? row.batch,
        session: row.effective_session ?? row.session,
        city: row.effective_city ?? row.city,
        quantity,
        checked_in_tickets: checkedIn,
        remaining_tickets: Math.max(quantity - checkedIn, 0),
        already_checked_in: checkedIn >= quantity,
        checked_in_at: progress?.clickedAt ?? null,
      } satisfies ScannerCandidate
    }),
  })
}

/**
 * POST /api/scanner/manual-checkin (03 §11).
 *
 * Memakai validasi yang sama persis dengan QR — RPC yang sama, dengan
 * `source = seminar_manual` supaya jejaknya berbeda di presensi.
 */
export async function scannerManualCheckin(context: RouteContext): Promise<Response> {
  await requirePermission(context, 'action.manual_checkin')

  const body = await readJsonObject(context.request)
  const orderId = readString(body, 'order_id')
  if (orderId === null || orderId.trim() === '') {
    throw new ApiFailure('INVALID_PAYLOAD', 'order_id wajib diisi')
  }

  const tickets = body['tickets']
  const expectedProductCode = readString(body, 'expected_product_code')
  return checkinSeminar(context, {
    orderId: orderId.trim(),
    source: 'seminar_manual',
    tickets: typeof tickets === 'number' && Number.isInteger(tickets) ? tickets : null,
    expectedProductCode,
  })
}

/**
 * Pencarian satu karakter.
 *
 * 01 §7 menetapkan minimal 2 karakter kecuali untuk Order ID numerik. Aturan itu
 * dipakai apa adanya di sini; pencarian yang terlalu pendek menghasilkan daftar
 * kosong, bukan error — operator tidak perlu diberi pesan kesalahan hanya karena
 * baru mengetik satu huruf.
 */
function isSearchLongEnough(term: string): boolean {
  if (term.length >= 2) return true
  return /^[0-9]$/.test(term)
}

/**
 * Urutkan kandidat supaya yang paling mungkin dicari berada di depan: Order ID
 * yang cocok persis, lalu yang diawali istilah, lalu sisanya menurut nama.
 */
function rankCandidates(rows: OrderSearchRow[], term: string): OrderSearchRow[] {
  const lower = term.toLowerCase()

  return [...rows].sort((left, right) => {
    const leftScore = score(left, lower)
    const rightScore = score(right, lower)
    if (leftScore !== rightScore) return leftScore - rightScore

    const leftName = left.name ?? ''
    const rightName = right.name ?? ''
    if (leftName !== rightName) return leftName.localeCompare(rightName, 'id')
    return left.order_id.localeCompare(right.order_id, 'id')
  })
}

function score(row: OrderSearchRow, lowerTerm: string): number {
  if (row.order_id.toLowerCase() === lowerTerm) return 0
  if (row.order_id.toLowerCase().startsWith(lowerTerm)) return 1
  if ((row.phone ?? '').toLowerCase().includes(lowerTerm)) return 2
  return 3
}

/** Ambil progres check-in seminar (jumlah tiket + waktu terakhir) untuk kandidat yang tersaring. */
async function loadSeminarCheckins(db: Db, orderIds: string[]): Promise<Map<string, CheckinProgress>> {
  const checkins = new Map<string, CheckinProgress>()
  if (orderIds.length === 0) return checkins

  const rows = await db.selectRows<{ order_id: string; clicked_at: string }>(
    'attendance_events',
    {
      attendance_type: 'eq.seminar',
      order_id: `in.(${orderIds.join(',')})`,
    },
    'order_id,clicked_at',
  )

  for (const row of rows) {
    const current = checkins.get(row.order_id)
    if (current === undefined) {
      checkins.set(row.order_id, { count: 1, clickedAt: row.clicked_at })
      continue
    }
    current.count += 1
    if (row.clicked_at > (current.clickedAt ?? '')) current.clickedAt = row.clicked_at
  }
  return checkins
}
