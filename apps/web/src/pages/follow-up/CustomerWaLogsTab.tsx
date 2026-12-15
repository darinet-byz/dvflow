import { useCallback, useEffect, useState } from 'react'
import type { CustomerWaJobStatus } from '@dvflow/shared'
import { ApiError } from '../../lib/api'
import {
  cancelCustomerWaJob,
  fetchCustomerWaJobs,
  retryCustomerWaJob,
  type CustomerWaJobRow,
} from '../../lib/customer-wa'
import { formatDateTime } from '../../lib/format'
import { Badge, type BadgeTone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card, CardHeader } from '../../ui/Card'
import { EmptyState, ErrorState } from '../../ui/Feedback'
import { Select, TextInput } from '../../ui/Field'
import { useToast } from '../../ui/Toast'

const STATUS_BADGE: Record<CustomerWaJobStatus, { label: string; tone: BadgeTone }> = {
  queued: { label: 'Antrean', tone: 'neutral' },
  sending: { label: 'Mengirim', tone: 'warning' },
  sent: { label: 'Terkirim', tone: 'primary' },
  delivered: { label: 'Delivered', tone: 'success' },
  read: { label: 'Dibaca', tone: 'success' },
  failed: { label: 'Gagal', tone: 'danger' },
  cancelled: { label: 'Dibatalkan', tone: 'neutral' },
}

export function CustomerWaLogsTab({ productCode }: { productCode: string }) {
  const toast = useToast()
  const [statusFilter, setStatusFilter] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<50 | 100>(50)

  const [items, setItems] = useState<CustomerWaJobRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const loadJobs = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetchCustomerWaJobs({
        product: productCode || undefined,
        status: statusFilter || undefined,
        orderId: debouncedSearch || undefined,
        page,
        pageSize,
      })
      setItems(res.items)
      setTotal(res.total)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal memuat log pengiriman WA.')
    } finally {
      setLoading(false)
    }
  }, [productCode, statusFilter, debouncedSearch, page, pageSize])

  useEffect(() => {
    void loadJobs()
  }, [loadJobs])

  async function handleCancel(id: string) {
    setBusyId(id)
    try {
      await cancelCustomerWaJob(id)
      toast.show('Antrean pesan dibatalkan.', 'success')
      await loadJobs()
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : 'Gagal membatalkan antrean.', 'danger')
    } finally {
      setBusyId(null)
    }
  }

  async function handleRetry(id: string) {
    setBusyId(id)
    try {
      await retryCustomerWaJob(id)
      toast.show('Pesan dijadwalkan ulang untuk dikirim.', 'success')
      await loadJobs()
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : 'Gagal menjadwalkan ulang.', 'danger')
    } finally {
      setBusyId(null)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  return (
    <Card>
      <CardHeader
        title={`Antrean & Log Pengiriman WA (${total})`}
        action={
          <Button size="sm" variant="secondary" onClick={() => void loadJobs()} loading={loading}>
            Muat Ulang
          </Button>
        }
      />

      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        <TextInput
          id="cwa-log-search"
          label="Cari Order ID"
          value={searchInput}
          placeholder="Contoh: SCV-2838"
          onChange={setSearchInput}
        />
        <Select
          id="cwa-log-status"
          label="Status Pengiriman"
          value={statusFilter}
          options={[
            { value: '', label: 'Semua Status' },
            { value: 'queued', label: 'Antrean' },
            { value: 'sent', label: 'Terkirim' },
            { value: 'delivered', label: 'Delivered' },
            { value: 'read', label: 'Dibaca' },
            { value: 'failed', label: 'Gagal' },
            { value: 'cancelled', label: 'Dibatalkan' },
          ]}
          onChange={(v) => {
            setStatusFilter(v)
            setPage(1)
          }}
        />
        <Select
          id="cwa-log-pagesize"
          label="Baris per Halaman"
          value={String(pageSize)}
          options={[
            { value: '50', label: '50 baris' },
            { value: '100', label: '100 baris' },
          ]}
          onChange={(v) => {
            setPageSize(v === '100' ? 100 : 50)
            setPage(1)
          }}
        />
      </div>

      {error ? <ErrorState message={error} /> : null}

      {loading && items.length === 0 ? (
        <p className="text-[13px] text-ink-soft">Memuat antrean &amp; log…</p>
      ) : items.length === 0 ? (
        <EmptyState
          title="Belum ada log pengiriman WA"
          description="Pesan yang dijadwalkan oleh aturan otomasi akan muncul di sini beserta status terkirim/dibaca."
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase text-ink-soft">
                  <th className="py-2 pr-3">Order &amp; Tujuan</th>
                  <th className="py-2 pr-3">Aturan / Pemicu</th>
                  <th className="py-2 pr-3">Pengirim CS</th>
                  <th className="py-2 pr-3">Jadwal / Terkirim</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {items.map((job) => {
                  const badge = STATUS_BADGE[job.status] ?? { label: job.status, tone: 'neutral' as BadgeTone }
                  return (
                    <tr key={job.id} className="border-b border-line/70 align-top">
                      <td className="py-2.5 pr-3">
                        <div className="font-mono font-semibold text-ink">{job.order_id}</div>
                        <div className="font-mono text-[11px] text-ink-soft">{job.target_phone}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-ink">{job.rule_name ?? job.trigger_type}</div>
                        {job.rendered_preview ? (
                          <div className="mt-0.5 line-clamp-2 max-w-xs text-[11px] text-ink-soft">
                            {job.rendered_preview}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 text-ink-soft">
                        {job.device_name ?? '-'}
                      </td>
                      <td className="py-2.5 pr-3 text-ink-soft">
                        <div>Jadwal: {formatDateTime(job.scheduled_at)}</div>
                        {job.sent_at ? <div>Kirim: {formatDateTime(job.sent_at)}</div> : null}
                        {job.read_at ? <div>Dibaca: {formatDateTime(job.read_at)}</div> : null}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                        {job.cancel_reason ? (
                          <div className="mt-1 text-[11px] text-ink-soft">{job.cancel_reason}</div>
                        ) : null}
                        {job.last_error ? (
                          <div className="mt-1 max-w-[220px] text-[11px] text-danger">{job.last_error}</div>
                        ) : null}
                      </td>
                      <td className="py-2.5 text-right">
                        {job.status === 'queued' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={busyId === job.id}
                            onClick={() => void handleCancel(job.id)}
                          >
                            Batalkan
                          </Button>
                        ) : null}
                        {job.status === 'failed' || job.status === 'cancelled' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={busyId === job.id}
                            onClick={() => void handleRetry(job.id)}
                          >
                            Kirim Ulang
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex items-center justify-between text-[12px] text-ink-soft">
            <span>
              Halaman {page} dari {totalPages}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Sebelumnya
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Berikutnya
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  )
}
