import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../layout/PageHeader'
import { useProductScope } from '../../layout/ProductScope'
import { formatDateTime } from '../../lib/format'
import { authorizedRequest } from '../../lib/session'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Select, TextInput } from '../../ui/Field'
import { EmptyState, ErrorState, SkeletonRows } from '../../ui/Feedback'
import { DataTable, TableCell, TableRow } from '../../ui/Table'
import { useToast } from '../../ui/Toast'
import { ScalevEmbedCodeModal } from './ScalevEmbedCodeModal'
import { ScalevGenerateModal } from './ScalevGenerateModal'
import {
  SOURCE_ORIGIN_LABELS,
  type ScalevCatalogResponse,
  type ScalevCatalogRow,
  type ScalevSyncResult,
} from './types'

const COLUMNS = [
  { key: 'variant', header: 'Kode Varian & Produk Scalev' },
  { key: 'vars', header: '6 Variabel Produk' },
  { key: 'origin', header: 'Sumber & Jadwal' },
  { key: 'outputs', header: '2 Output Checkout' },
  { key: 'actions', header: 'Aksi' },
]

export function ScalevCatalogPage() {
  const toast = useToast()
  const productScope = useProductScope()
  const scopedProductCode = productScope !== null && productScope.chosen ? productScope.code : ''
  const isProductLocked = productScope !== null && productScope.chosen && scopedProductCode !== ''

  // Filter 6 variabel + status + pencarian (debounce 300ms)
  const [productCode, setProductCode] = useState(() => scopedProductCode)
  const [batch, setBatch] = useState('')
  const [sessionCode, setSessionCode] = useState('')
  const [city, setCity] = useState('')
  const [eventTypeCode, setEventTypeCode] = useState('')
  const [advertiserCode, setAdvertiserCode] = useState('')
  const [sourceOrigin, setSourceOrigin] = useState('')
  const [activeFilter, setActiveFilter] = useState('true')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<50 | 100>(50)

  const [data, setData] = useState<ScalevCatalogResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [syncConnectionId, setSyncConnectionId] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [lastSync, setLastSync] = useState<ScalevSyncResult | null>(null)
  const [generateOpen, setGenerateOpen] = useState(false)
  const [activeOutputRow, setActiveOutputRow] = useState<ScalevCatalogRow | null>(null)

  useEffect(() => {
    if (scopedProductCode !== '') setProductCode(scopedProductCode)
  }, [scopedProductCode])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const loadCatalog = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (productCode) qs.set('product_code', productCode)
      if (batch) qs.set('batch', batch)
      if (sessionCode) qs.set('session_code', sessionCode)
      if (city) qs.set('city', city)
      if (eventTypeCode) qs.set('event_type_code', eventTypeCode)
      if (advertiserCode) qs.set('advertiser_code', advertiserCode)
      if (sourceOrigin) qs.set('source_origin', sourceOrigin)
      qs.set('active', activeFilter)
      if (debouncedSearch) qs.set('search', debouncedSearch)
      qs.set('page', String(page))
      qs.set('page_size', String(pageSize))

      const res = await authorizedRequest<ScalevCatalogResponse>(`/api/scalev/catalog?${qs.toString()}`)
      setData(res)
      const firstActive = res.options.connections.find((c) => c.active)
      if (firstActive && !syncConnectionId) setSyncConnectionId(firstActive.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat katalog Scalev.')
    } finally {
      setLoading(false)
    }
  }, [
    productCode,
    batch,
    sessionCode,
    city,
    eventTypeCode,
    advertiserCode,
    sourceOrigin,
    activeFilter,
    debouncedSearch,
    page,
    pageSize,
    syncConnectionId,
  ])

  useEffect(() => {
    void loadCatalog()
  }, [loadCatalog])

  const activeConnections = data?.options.connections.filter((c) => c.active) ?? []
  const targetSyncId = syncConnectionId || activeConnections[0]?.id || ''

  async function handleSyncProducts() {
    if (!targetSyncId) {
      toast.show('Belum ada koneksi toko Scalev aktif. Tambahkan dulu di Integrasi & API.', 'danger')
      return
    }
    setSyncing(true)
    try {
      const res = await authorizedRequest<ScalevSyncResult>(
        `/api/scalev/connections/${targetSyncId}/sync-products`,
        { method: 'POST' },
      )
      setLastSync(res)
      toast.show(
        `Sinkronisasi ${res.connection_name}: ${res.synced} varian cocok (${res.created} baru, ${res.updated} diperbarui, ${res.unmatched} tidak cocok).`,
        'success',
      )
      await loadCatalog()
    } catch (err) {
      toast.show(err instanceof Error ? err.message : 'Sinkronisasi produk gagal.', 'danger')
    } finally {
      setSyncing(false)
    }
  }

  async function handleCopyCoLink(row: ScalevCatalogRow) {
    if (!row.co_page_url) {
      setActiveOutputRow(row)
      return
    }
    try {
      await navigator.clipboard.writeText(row.co_page_url)
      toast.show(`Link CO Page (${row.variant_code}) disalin.`, 'success')
    } catch {
      toast.show('Gagal menyalin link. Buka modal Output untuk salin manual.', 'danger')
    }
  }

  async function handleToggleActive(row: ScalevCatalogRow) {
    try {
      await authorizedRequest(`/api/scalev/catalog/${row.id}`, {
        method: 'PATCH',
        body: { active: !row.active },
      })
      toast.show(row.active ? 'Varian diarsipkan.' : 'Varian diaktifkan kembali.', 'success')
      await loadCatalog()
    } catch (err) {
      toast.show(err instanceof Error ? err.message : 'Gagal mengubah status varian.', 'danger')
    }
  }

  async function handleRetryJob(jobId: string) {
    try {
      await authorizedRequest(`/api/scalev/catalog/jobs/${jobId}/retry`, { method: 'POST' })
      toast.show('Job dimasukkan kembali ke antrean.', 'success')
      await loadCatalog()
    } catch (err) {
      toast.show(err instanceof Error ? err.message : 'Gagal mengulang job.', 'danger')
    }
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize))

  return (
    <div className="space-y-5">
      <PageHeader
        title="Link & Produk Scalev"
        description="Kelola varian produk Scalev (Multi-Varian maupun Mandiri 1 Varian), sinkronisasi on-demand, dan salin Link CO Page / Embed Code Checkout."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {activeConnections.length > 1 && (
              <select
                aria-label="Pilih toko Scalev untuk sinkronisasi"
                value={targetSyncId}
                onChange={(e) => setSyncConnectionId(e.target.value)}
                className="h-9 rounded-sm border border-line bg-card px-2.5 text-xs text-ink"
              >
                {activeConnections.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.slug})</option>
                ))}
              </select>
            )}
            <Button variant="secondary" disabled={syncing} onClick={() => void handleSyncProducts()}>
              {syncing ? 'Menyinkronkan...' : 'Sinkronisasi Produk'}
            </Button>
            <Button onClick={() => setGenerateOpen(true)}>Generate dari Kalender</Button>
          </div>
        }
      />

      {data?.is_advertiser_scoped && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 px-3.5 py-2 text-xs text-ink">
          Mode Pengiklan aktif: menampilkan khusus varian milik kode pengiklan <strong>{data.scoped_advertiser_code}</strong>.
        </div>
      )}

      {lastSync && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-card px-3.5 py-2.5 text-xs text-ink">
          <span>
            Hasil sinkronisasi <strong>{lastSync.connection_name}</strong> ({formatDateTime(lastSync.synced_at)}):
            {' '}{lastSync.scanned_products} produk / {lastSync.scanned_variants} varian dipindai →{' '}
            <strong>{lastSync.synced} cocok</strong> ({lastSync.created} baru, {lastSync.updated} diperbarui,{' '}
            {lastSync.linked_calendar} tertaut kalender, {lastSync.unmatched} diabaikan).
          </span>
          <button type="button" className="text-ink-muted hover:text-ink" onClick={() => setLastSync(null)}>
            Tutup
          </button>
        </div>
      )}

      {data && data.pending_jobs.length > 0 && (
        <Card className="space-y-2 border-warning/40 bg-warning/5 p-3.5">
          <p className="text-xs font-semibold text-ink">
            Antrean Pembuatan Produk Scalev ({data.pending_jobs.length})
          </p>
          <div className="space-y-1.5">
            {data.pending_jobs.slice(0, 5).map((job) => (
              <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-ink">
                  <Badge tone={job.status === 'failed' ? 'danger' : 'warning'}>{job.status}</Badge>{' '}
                  <strong>{job.scalev_product_name || job.product_code}</strong> ({job.variant_count} varian)
                  {job.last_error ? ` — ${job.last_error}` : ''}
                </span>
                {job.status === 'failed' && (
                  <Button size="sm" variant="secondary" onClick={() => void handleRetryJob(job.id)}>
                    Ulangi
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Filter 6 Variabel Kode Produk + Pencarian */}
      <Card className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            id="scalev-filter-product"
            label="1. Produk"
            value={productCode}
            disabled={isProductLocked}
            placeholder="Semua Produk"
            onChange={(value) => { setProductCode(value); setPage(1) }}
            options={(data?.options.products ?? []).map((p) => ({ value: p.code, label: `${p.code} — ${p.name}` }))}
          />

          <Select
            id="scalev-filter-batch"
            label="2. Batch"
            value={batch}
            placeholder="Semua Batch"
            onChange={(value) => { setBatch(value); setPage(1) }}
            options={(data?.options.batches ?? []).map((b) => ({ value: b, label: `Batch ${b}` }))}
          />

          <Select
            id="scalev-filter-session"
            label="3. Sesi"
            value={sessionCode}
            placeholder="Semua Sesi"
            onChange={(value) => { setSessionCode(value); setPage(1) }}
            options={(data?.options.sessions ?? []).map((s) => ({ value: s.code, label: `${s.code} — ${s.name}` }))}
          />

          <Select
            id="scalev-filter-city"
            label="4. Kota / Zoom"
            value={city}
            placeholder="Semua Kota / Zoom"
            onChange={(value) => { setCity(value); setPage(1) }}
            options={(data?.options.cities ?? []).map((c) => ({ value: c, label: c }))}
          />

          <Select
            id="scalev-filter-event-type"
            label="5. Jenis Acara"
            value={eventTypeCode}
            placeholder="Semua Jenis"
            onChange={(value) => { setEventTypeCode(value); setPage(1) }}
            options={(data?.options.event_types ?? []).map((et) => ({ value: et.code, label: `${et.code} — ${et.name}` }))}
          />

          <Select
            id="scalev-filter-advertiser"
            label="6. Pengiklan"
            value={advertiserCode}
            disabled={Boolean(data?.is_advertiser_scoped)}
            placeholder="Semua Pengiklan"
            onChange={(value) => { setAdvertiserCode(value); setPage(1) }}
            options={(data?.options.advertisers ?? []).map((a) => ({ value: a.code, label: `${a.code} — ${a.name}` }))}
          />

          <Select
            id="scalev-filter-origin"
            label="Sumber & Status"
            value={`${sourceOrigin}|${activeFilter}`}
            onChange={(value) => {
              const [orig = '', act = 'true'] = value.split('|')
              setSourceOrigin(orig)
              setActiveFilter(act)
              setPage(1)
            }}
            options={[
              { value: '|true', label: 'Semua Sumber (Aktif)' },
              { value: 'dvflow_multi_variant|true', label: 'Multi-Varian DVFlow (Aktif)' },
              { value: 'dvflow_single_variant|true', label: 'Mandiri 1 Varian (Aktif)' },
              { value: 'scalev_manual_sync|true', label: 'Sinkron Scalev (Aktif)' },
              { value: '|false', label: 'Arsip (Nonaktif)' },
              { value: '|all', label: 'Semua Status' },
            ]}
          />

          <TextInput
            id="scalev-filter-search"
            label="Cari Kode / Nama / UID"
            value={searchInput}
            onChange={setSearchInput}
            placeholder="Ketik kode varian, kota, UID..."
          />
        </div>
      </Card>

      {error ? (
        <ErrorState
          message={error}
          action={<Button variant="secondary" onClick={() => void loadCatalog()}>Coba Lagi</Button>}
        />
      ) : loading && !data ? (
        <Card className="p-4"><SkeletonRows rows={6} /></Card>
      ) : !data || data.rows.length === 0 ? (
        <Card className="p-6">
          <EmptyState
            title="Belum ada produk atau varian Scalev"
            description="Klik 'Generate dari Kalender' untuk membuat produk baru di Scalev, atau klik 'Sinkronisasi Produk' untuk menarik produk yang sudah dibuat di dashboard Scalev."
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <DataTable columns={COLUMNS}>
            {data.rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <div className="space-y-0.5">
                    <p className="font-mono text-xs font-semibold text-ink">{row.variant_code}</p>
                    <p className="text-xs text-ink-muted">{row.scalev_product_name}</p>
                    <p className="font-mono text-[11px] text-ink-muted">
                      {row.connection_name} ({row.connection_slug}) • {row.variant_unique_id}
                    </p>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1 text-[11px]">
                    <Badge tone="neutral">{row.product_code}</Badge>
                    <Badge tone="neutral">Adv {row.advertiser_code}</Badge>
                    <Badge tone="neutral">{row.event_type_code}</Badge>
                    <Badge tone="neutral">B{row.batch}</Badge>
                    <Badge tone="neutral">{row.session_code}</Badge>
                    <Badge tone="neutral">{row.city}</Badge>
                  </div>
                  <p className="mt-1 text-xs font-medium text-ink">
                    {row.price > 0 ? `Rp ${Math.round(row.price).toLocaleString('id-ID')}` : 'Rp 0'}
                  </p>
                </TableCell>
                <TableCell>
                  <div className="space-y-1">
                    <Badge tone={row.source_origin === 'scalev_manual_sync' ? 'neutral' : 'success'}>
                      {SOURCE_ORIGIN_LABELS[row.source_origin]}
                    </Badge>
                    {!row.active && <Badge tone="neutral">Arsip</Badge>}
                    {row.event_date ? (
                      <p className="text-xs text-ink-muted">
                        {row.event_date}{row.start_time ? ` • ${row.start_time} WIB` : ''}
                      </p>
                    ) : (
                      <p className="text-xs text-ink-muted">Belum tertaut kalender</p>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant={row.co_page_url ? 'primary' : 'secondary'}
                      onClick={() => void handleCopyCoLink(row)}
                    >
                      {row.co_page_url ? 'Copy Link CO' : 'Atur Link CO'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setActiveOutputRow(row)}>
                      Embed Code
                    </Button>
                  </div>
                </TableCell>
                <TableCell>
                  <Button size="sm" variant="ghost" onClick={() => void handleToggleActive(row)}>
                    {row.active ? 'Arsipkan' : 'Aktifkan'}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </DataTable>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-xs text-ink-muted">
            <span>
              Menampilkan {data.rows.length} dari {data.total} varian (Halaman {page}/{totalPages})
            </span>
            <div className="flex items-center gap-2">
              <select
                aria-label="Baris per halaman"
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value) === 100 ? 100 : 50); setPage(1) }}
                className="rounded-sm border border-line bg-card px-2 py-1 text-xs text-ink"
              >
                <option value={50}>50 / hal</option>
                <option value={100}>100 / hal</option>
              </select>
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Prev
              </Button>
              <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                Next
              </Button>
            </div>
          </div>
        </Card>
      )}

      {data && (
        <ScalevGenerateModal
          open={generateOpen}
          onClose={() => setGenerateOpen(false)}
          onGenerated={() => void loadCatalog()}
          options={data.options}
          isAdvertiserScoped={data.is_advertiser_scoped}
          scopedAdvertiserCode={data.scoped_advertiser_code}
          defaultProductCode={productCode}
        />
      )}

      <ScalevEmbedCodeModal
        row={activeOutputRow}
        onClose={() => setActiveOutputRow(null)}
        onUpdated={() => void loadCatalog()}
      />
    </div>
  )
}
