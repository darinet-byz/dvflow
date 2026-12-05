import { authorizedRequest } from './session'

export type UnmappedSyncResult = {
  scanned: number
  matched: number
  matched_by_alias: number
  matched_by_parser: number
  updated_count: number
  remaining_unmatched: number
  has_more: boolean
}

/** A104: sinkronisasi manual (on-demand) order unmapped terhadap Daftar Alias + Parser Master. */
export async function syncUnmappedOrdersRequest(): Promise<UnmappedSyncResult> {
  return authorizedRequest<UnmappedSyncResult>('/api/orders/unmapped/sync', { method: 'POST' })
}

export function formatUnmappedSyncFeedback(result: UnmappedSyncResult): { message: string; tone: 'success' | 'info' } {
  if (result.updated_count === 0) {
    return {
      tone: 'info',
      message:
        result.scanned === 0
          ? 'Tidak ada order unmapped untuk disinkronisasi.'
          : `Tidak ada order unmapped yang cocok dengan daftar alias atau konfigurasi saat ini (${result.scanned} order diperiksa).`,
    }
  }
  const parts: string[] = []
  if (result.matched_by_alias > 0) parts.push(`${result.matched_by_alias} lewat alias`)
  if (result.matched_by_parser > 0) parts.push(`${result.matched_by_parser} lewat parser`)
  const detail = parts.length > 0 ? ` (${parts.join(', ')})` : ''
  const tail = result.has_more
    ? ' Masih ada batch berikutnya — klik lagi untuk melanjutkan.'
    : result.remaining_unmatched > 0
      ? ` ${result.remaining_unmatched} belum cocok.`
      : ''
  return {
    tone: 'success',
    message: `Sinkronisasi selesai: ${result.updated_count} order berhasil dipetakan${detail}.${tail}`,
  }
}
