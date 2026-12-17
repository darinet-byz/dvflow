import { collectPages } from '../../lib/export'
import { useEffect, useState } from 'react'
import { TIMESTAMP_DISPLAY_LIMIT } from '@dvflow/shared'
import {
  EMPTY_PRESENSI_FILTERS,
  TIME_RANGE_CHIP,
  describeTimeRange,
  toPresensiSummaryFilters,
  type PresensiDateMode,
  type PresensiFilters,
} from '../../lib/filters'
import { formatCount, formatRate, formatText, formatTime } from '../../lib/format'
import { matchPreset } from '../../lib/date-range'
import {
  fetchPresensiPage,
  fetchPresensiSummary,
  type PresensiRow,
  type PresensiSortKey,
  type SortDirection,
} from '../../lib/queries'
import { useAsyncData } from '../../lib/useAsyncData'
import { useConfigLists } from '../../lib/useConfigLists'
import { PageHeader } from '../../layout/PageHeader'
import { Badge, attendanceTone, eventTypeTone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card, KpiCard } from '../../ui/Card'
import { ErrorState, SkeletonRows } from '../../ui/Feedback'
import { FilterChip } from '../../ui/Filters'
import { SearchInput, Select } from '../../ui/Field'
import { Pagination } from '../../ui/Pagination'
import { DataTable, TableCell, TableRow, type TableColumn } from '../../ui/Table'
import { useFilterState } from '../shared/useFilterState'
import { CONTROL_WIDTH, TimeRangeFilters } from '../shared/FilterControls'
import { StandardFilterBar } from '../shared/StandardFilterBar'
import { PresensiDetailDrawer } from './PresensiDetailDrawer'
import { FollowUpModal } from '../order/FollowUpModal'
import { MobileOrderCards } from '../shared/MobileOrderCards'
import { useFollowUpActions } from '../../lib/useFollowUpActions'
import { isOtsOrder } from '../../lib/access-link'
import { useFieldAppMode } from '../../lib/field-app'
import { activeCommonFilters } from '../../lib/filters'

/**
 * Presensi Acara (PRD §102–§112).
 *
 * Webinar dan Seminar tampil dalam SATU tabel; filter dipakai untuk memisahkan.
 *
 * Dua keputusan yang perlu dicatat:
 *   * kolom timestamp tetap T1..T10 (PRD §103/§105) meskipun database
 *     row-based — `timestamps` dari RPC sudah 10 terbaru;
 *   * KPI Hadir/Belum Hadir/Attendance Rate dihitung dari filter yang sama
 *     TANPA filter Hadir/Belum Hadir. Filter itu adalah pemilih BARIS, bukan
 *     filter KPI: kalau ia ikut menyaring KPI, memilih "Hadir" akan selalu
 *     menampilkan "Belum Hadir = 0" dan angkanya kehilangan arti.
 *   * A61: KPI dan status dihitung per TIKET (bukan per Order ID), tabel hanya
 *     memuat peserta Paid, dan order multi-tiket menampilkan jumlah + progres.
 */
/** A61: tabel hanya memuat peserta Paid; status non-Paid tidak lagi ditawarkan. */
const ATTENDANCE_OPTIONS = [
  { value: 'Hadir', label: 'Hadir' },
  { value: 'Hadir Sebagian', label: 'Hadir Sebagian' },
  { value: 'Belum Hadir', label: 'Belum Hadir' },
  { value: 'Reschedule', label: 'Reschedule' },
  { value: 'Data presensi tidak tersedia', label: 'Data presensi tidak tersedia' },
]

/** Kolom timestamp diturunkan dari batas tampil dokumen, bukan ditulis 10 kali. */
const TIMESTAMP_COLUMNS: readonly TableColumn[] = Array.from(
  { length: TIMESTAMP_DISPLAY_LIMIT },
  (_, index) => ({ key: `t${index + 1}`, header: `T${index + 1}`, minWidth: 92 }),
)

const COLUMNS: readonly TableColumn[] = [
  { key: 'order_id', header: 'Order ID', sortKey: 'order_id', minWidth: 110 },
  { key: 'name', header: 'Nama', sortKey: 'name', minWidth: 140 },
  // A61: jumlah tiket per order, supaya Order ID multi-tiket langsung terlihat.
  { key: 'quantity', header: 'Tiket', align: 'right', minWidth: 64 },
  { key: 'phone', header: 'No WA', minWidth: 120 },
  { key: 'product_name', header: 'Produk', sortKey: 'product_name', minWidth: 150 },
  { key: 'batch', header: 'Batch', sortKey: 'batch', minWidth: 70 },
  { key: 'session', header: 'Sesi', sortKey: 'session', minWidth: 70 },
  { key: 'city', header: 'Kota', sortKey: 'city', minWidth: 100 },
  { key: 'advertiser_name', header: 'Pengiklan', minWidth: 110 },
  { key: 'event_type', header: 'Seminar / Webinar', minWidth: 140 },
  { key: 'attendance_status', header: 'Status', minWidth: 110 },
  // A62: operator yang melakukan check-in; webinar tidak punya scanner.
  { key: 'scanner_names', header: 'Di-scan oleh', minWidth: 140 },
  { key: 'total_activity', header: 'Total Activity', align: 'right', sortKey: 'total_activity', minWidth: 110 },
  ...TIMESTAMP_COLUMNS,
]

/** Default 01 §6: aktivitas terbaru lebih dulu. */
function defaultDirection(key: PresensiSortKey): SortDirection {
  return key === 'total_activity' || key === 'latest_activity' ? 'desc' : 'asc'
}

/**
 * A73: sisa tiket yang belum hadir pada basis tanggal aktif.
 * Mode Realtime memakai check-in dalam rentang; mode Order memakai total sepanjang waktu.
 */
function remainingTickets(row: PresensiRow): number {
  const present = row.checked_in_in_range ?? row.checked_in_tickets
  return Math.max(row.quantity - present, 0)
}

/** A68: pilihan tab diingat selama tab browser terbuka, sama seperti filter. */
const DATE_MODE_STORAGE_KEY = 'dvflow.presensi.dateMode'

function readDateMode(): PresensiDateMode {
  try {
    return sessionStorage.getItem(DATE_MODE_STORAGE_KEY) === 'order' ? 'order' : 'attendance'
  } catch {
    return 'attendance'
  }
}

export function PresensiPage() {
  const state = useFilterState<PresensiFilters>(EMPTY_PRESENSI_FILTERS, { storageKey: 'presensi' })
  // A30: Tampilan Apps Lapangan — filter dilipat, tabel menjadi kartu.
  const fieldMode = useFieldAppMode()
  const [showFilters, setShowFilters] = useState(false)
  const { lists } = useConfigLists()
  const [sort, setSort] = useState<{ key: PresensiSortKey; direction: SortDirection }>({
    key: 'latest_activity',
    direction: 'desc',
  })
  const [selected, setSelected] = useState<PresensiRow | null>(null)
  const [dateMode, setDateMode] = useState<PresensiDateMode>(readDateMode)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const realtime = dateMode === 'attendance'
  const dateLabel = realtime ? 'Tanggal presensi' : 'Tanggal order'
  // Produk adalah scope global di bar atas; jangan dihitung sebagai filter halaman (A97).
  const activeFilterCount = activeCommonFilters(state.filters)
    .filter((chip) => chip.key !== 'productCode' && !(realtime && chip.key === 'session'))
    .length
    + (state.filters.attendanceStatus === '' ? 0 : 1)
    + (realtime && (state.filters.timeFrom.trim() !== '' || state.filters.timeTo.trim() !== '') ? 1 : 0)

  function chooseDateMode(mode: PresensiDateMode): void {
    if (mode === dateMode) return
    setDateMode(mode)
    setSelected(null)
    state.setPage(1)
    // Status "Belum Hadir"/"Reschedule" dan filter sesi tidak dipakai di tab Realtime;
    // bersihkan agar tidak tertinggal tersembunyi saat berpindah tab.
    if (mode === 'attendance') {
      if (state.filters.attendanceStatus !== '') state.update('attendanceStatus', '')
      if (state.filters.session !== '') state.update('session', '')
    } else {
      if (state.filters.timeFrom !== '') state.update('timeFrom', '')
      if (state.filters.timeTo !== '') state.update('timeTo', '')
    }
    try {
      sessionStorage.setItem(DATE_MODE_STORAGE_KEY, mode)
    } catch {
      // sessionStorage bisa diblokir; pilihan tetap berlaku sampai halaman ditutup.
    }
  }

  const appliedKey = JSON.stringify(state.applied)
  const table = useAsyncData(
    (signal) =>
      fetchPresensiPage(
        state.applied,
        {
          sort: sort.key,
          direction: sort.direction,
          page: state.page,
          pageSize: state.pageSize,
        },
        dateMode,
        signal,
      ),
    [appliedKey, sort.key, sort.direction, state.page, state.pageSize, dateMode],
  )

  // A78: Follow Up juga tersedia di dua tab Presensi (kartu mode lapangan).
  const followUp = useFollowUpActions((table.data?.rows ?? []).map((row) => row.order_id), fieldMode)

  /**
   * KPI dari `presensi_summary` (A23: cukup izin Presensi; dashboard_summary butuh izin
   * Dashboard). Dipisah dari tabel supaya pergantian halaman tidak memuat ulang KPI.
   */
  const summary = useAsyncData(
    (signal) => fetchPresensiSummary(toPresensiSummaryFilters(state.applied), dateMode, signal),
    [`${appliedKey}:kpi`, dateMode],
  )

  // A68: tab Realtime dipakai saat acara berjalan. Polling 5 detik cukup untuk
  // volume sekarang; tab yang tidak terlihat tidak perlu memanggil server.
  useEffect(() => {
    if (!realtime) return
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      // Jangan menumpuk permintaan bila tick sebelumnya belum selesai.
      if (table.loading || summary.loading) return
      table.reload()
      summary.reload()
    }
    const timer = setInterval(refresh, 5_000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [realtime, table.loading, table.reload, summary.loading, summary.reload])

  // Waktu pembaruan terakhir membantu operator tahu data memang bergerak.
  useEffect(() => {
    if (!realtime || table.data === null || summary.data === null) return
    setLastUpdated(new Date())
  }, [realtime, table.data, summary.data])

  function toggleSort(key: string): void {
    const typed = key as PresensiSortKey
    setSort((current) =>
      current.key === typed
        ? { key: typed, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { key: typed, direction: defaultDirection(typed) },
    )
    state.setPage(1)
  }


  const todayRange = matchPreset(state.filters.dateFrom, state.filters.dateTo) === 'today'
  const breakdown = `Via Iklan ${formatCount(summary.data?.sudah_hadir_online ?? 0)} · OTS ${formatCount(summary.data?.sudah_hadir_ots ?? 0)}`

  return (
    <>
      {fieldMode ? null : <PageHeader title="Presensi Acara" />}

      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Basis tanggal presensi">
        <Button
          role="tab"
          aria-selected={realtime}
          variant={realtime ? 'primary' : 'secondary'}
          onClick={() => chooseDateMode('attendance')}
        >
          Realtime Presensi
        </Button>
        <Button
          role="tab"
          aria-selected={!realtime}
          variant={realtime ? 'secondary' : 'primary'}
          onClick={() => chooseDateMode('order')}
        >
          Berdasarkan Orderan
        </Button>
      </div>
      <p className="mb-3 text-[13px] text-ink-soft">
        {realtime
          ? `Tanggal filter = tanggal scan/check-in. Hanya peserta yang sudah hadir pada rentang itu yang tampil. Data diperbarui otomatis tiap 5 detik${lastUpdated === null ? '' : ` · terakhir ${formatTime(lastUpdated.toISOString())}`}.`
          : 'Tanggal filter = tanggal order. Status presensi dihitung dari seluruh check-in peserta.'}
      </p>

      {fieldMode ? (
        <div className="mb-1 flex items-center gap-2">
          <SearchInput id="presensi-search-field" value={state.filters.search} onChange={(value) => state.update('search', value)} />
          <Button onClick={() => setShowFilters((open) => !open)} aria-expanded={showFilters}>
            {showFilters ? 'Tutup filter' : `Filter${activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}`}
          </Button>
        </div>
      ) : null}
      {!fieldMode || showFilters ? (
        <StandardFilterBar
          filters={state.filters}
          lists={lists}
          update={state.update}
          removeFilter={state.removeFilter}
          clearAll={state.clearAll}
          dateLabel={dateLabel}
          hideSession={realtime}
          search={
            <SearchInput
              id="presensi-search"
              value={state.filters.search}
              onChange={(value) => state.update('search', value)}
            />
          }
          primaryExtra={realtime ? <TimeRangeFilters filters={state.filters} lists={lists} update={state.update} /> : undefined}
          extra={
            <Select
              id="filter-presensi-status"
              ariaLabel="Filter status presensi"
              className={CONTROL_WIDTH}
              value={state.filters.attendanceStatus}
              placeholder="Semua status"
              options={realtime
                ? ATTENDANCE_OPTIONS.filter((option) => option.value === 'Hadir' || option.value === 'Hadir Sebagian')
                : ATTENDANCE_OPTIONS}
              onChange={(value) => state.update('attendanceStatus', value)}
            />
          }
          extraChips={
            <>
              {realtime && (state.filters.timeFrom.trim() !== '' || state.filters.timeTo.trim() !== '') ? (
                <FilterChip
                  label={`Jam: ${describeTimeRange(state.filters.timeFrom, state.filters.timeTo)}`}
                  onRemove={() => state.removeFilter(TIME_RANGE_CHIP)}
                />
              ) : null}
              {state.filters.attendanceStatus === '' ? null : (
                <FilterChip
                  label={`Presensi: ${state.filters.attendanceStatus}`}
                  onRemove={() => state.removeFilter('attendanceStatus')}
                />
              )}
            </>
          }
        />
      ) : null}

      {summary.error === null ? null : (
        <div className="mt-4">
          <ErrorState message={summary.error} action={<Button onClick={summary.reload}>Coba lagi</Button>} />
        </div>
      )}

      {summary.data === null ? null : realtime ? (
        <div className={fieldMode ? 'mt-3 grid grid-cols-3 gap-2' : 'mt-4 grid grid-cols-1 gap-3 md:grid-cols-3'}>
          <KpiCard
            label={fieldMode ? 'Peserta Hari Ini' : todayRange ? 'Total Peserta Hari Ini' : 'Total Peserta (rentang)'}
            value={formatCount(summary.data.sudah_hadir)}
            hint={fieldMode ? undefined : breakdown}
            highlight
          />
          <KpiCard
            label="Order Hadir"
            value={formatCount(summary.data.attending_orders ?? 0)}
            hint={fieldMode ? undefined : 'Order yang punya check-in pada rentang ini'}
          />
          <KpiCard
            label="Sisa Tiket"
            value={formatCount(summary.data.belum_hadir)}
            hint={fieldMode ? undefined : 'Tiket rombongan yang belum lengkap · klik untuk lihat ordernya'}
            onClick={() =>
              state.update(
                'attendanceStatus',
                state.filters.attendanceStatus === 'Hadir Sebagian' ? '' : 'Hadir Sebagian',
              )
            }
            pressed={state.filters.attendanceStatus === 'Hadir Sebagian'}
            ariaLabel="Tampilkan order penyumbang Sisa Tiket"
          />
        </div>
      ) : (
        <div className={fieldMode ? 'mt-3 grid grid-cols-3 gap-2' : 'mt-4 grid grid-cols-1 gap-3 md:grid-cols-3'}>
          <KpiCard
            label={fieldMode ? 'Tiket' : 'Jumlah Tiket'}
            value={formatCount(summary.data.paid_tickets)}
            hint={fieldMode ? undefined : 'Tiket dari order Paid'}
          />
          <KpiCard
            label={fieldMode ? 'Hadir' : 'Jumlah Hadir'}
            value={formatCount(summary.data.sudah_hadir)}
            hint={fieldMode ? undefined : summary.data.attendance_rate == null ? breakdown : `${breakdown} · Rate ${formatRate(summary.data.attendance_rate)}`}
            highlight
          />
          <KpiCard
            label={fieldMode ? 'Belum Hadir' : 'Belum Hadir'}
            value={formatCount(summary.data.belum_hadir)}
            hint={fieldMode ? undefined : 'Tiket Paid yang belum check-in'}
          />
        </div>
      )}

      {table.error === null ? null : (
        <div className="mt-4">
          <ErrorState message={table.error} action={<Button onClick={table.reload}>Coba lagi</Button>} />
        </div>
      )}

      <div className="mt-4">
        {table.loading && table.data === null ? (
          <Card>
            <SkeletonRows rows={8} />
          </Card>
        ) : (
          <Card padding="none">
            {fieldMode ? (
              <MobileOrderCards
                testId="presensi-cards"
                items={(table.data?.rows ?? []).map((row) => ({
                  key: row.order_id,
                  target: row,
                  name: row.name,
                  productName: row.product_name,
                  session: row.session,
                  city: row.city,
                  quantity: row.quantity,
                  status: <Badge tone={attendanceTone(row.attendance_status)}>{row.attendance_status}</Badge>,
                }))}
                startIndex={(state.page - 1) * state.pageSize + 1}
                summaries={followUp.summaries}
                busyOrderId={followUp.busyOrderId}
                onOpen={(item) => {
                  const row = table.data?.rows.find((candidate) => candidate.order_id === item.key)
                  if (row !== undefined) setSelected(row)
                }}
                onBubble={(item, slot) => void followUp.handleBubble(item.target, slot)}
              />
            ) : (
              <DataTable
                rowNumbers
                rowNumberStart={(state.page - 1) * state.pageSize + 1}
                exportConfig={{ filename: 'presensi', columns: [...COLUMNS, { key: 'source', header: 'Sumber Pendaftaran' }, { key: 'checked_in_tickets', header: 'Tiket hadir (total)' }, { key: 'checked_in_in_range', header: 'Tiket hadir (rentang)' }, { key: 'app_status', header: 'Status order' }, { key: 'rescheduled', header: 'Reschedule' }, { key: 'original_batch', header: 'Batch asal' }, { key: 'original_session', header: 'Sesi asal' }, { key: 'original_city', header: 'Kota asal' }], loadRows: async () => {
                  const rows = await collectPages(page => fetchPresensiPage(state.applied, { sort: sort.key, direction: sort.direction, page, pageSize: 100, exporting: true }, dateMode))
                  return rows.map(row => ({
                    ...row,
                    scanner_names: (row.scanner_names ?? []).join(', '),
                    ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`t${i + 1}`, row.timestamps?.[i] ?? ''])),
                  }))
                } }} columns={COLUMNS} sort={{ key: sort.key, direction: sort.direction }} onSortChange={toggleSort}>
                {(table.data?.rows ?? []).map((row) => (
                  <TableRow key={row.order_id}>
                    <TableCell mono>
                      <button
                        type="button"
                        onClick={() => setSelected(row)}
                        className="font-semibold text-primary hover:underline"
                      >
                        {row.order_id}
                      </button>
                      {isOtsOrder(row.order_id) ? <Badge tone="primary" className="ml-1.5">OTS</Badge> : null}
                    </TableCell>
                    <TableCell>{formatText(row.name)}</TableCell>
                    <TableCell align="right">
                      {row.quantity > 1 ? (
                        <Badge tone="primary" className="tabular-nums">{row.quantity}</Badge>
                      ) : (
                        <span className="tabular-nums">{row.quantity}</span>
                      )}
                    </TableCell>
                    <TableCell>{formatText(row.phone)}</TableCell>
                    <TableCell>{formatText(row.product_name)}</TableCell>
                    <TableCell>{formatText(row.batch)}</TableCell>
                    <TableCell>{formatText(row.session)}</TableCell>
                    <TableCell>{formatText(row.city)}</TableCell>
                    <TableCell>{formatText(row.advertiser_name)}</TableCell>
                    <TableCell>
                      {row.event_type === null ? (
                        '-'
                      ) : (
                        <Badge tone={eventTypeTone(row.event_type)}>
                          {row.event_type === 'Seminar Offline' ? 'Seminar' : row.event_type === 'Hybrid' ? 'Hybrid' : 'Webinar'}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={attendanceTone(row.attendance_status)}>{row.attendance_status}</Badge>
                        {row.attendance_status === 'Hadir Sebagian' ? (
                          <>
                            <span className="text-[11px] font-semibold tabular-nums text-ink-soft">
                              {row.checked_in_in_range ?? row.checked_in_tickets}/{row.quantity}
                            </span>
                            <span className="text-[11px] font-semibold tabular-nums text-ink-soft">sisa {remainingTickets(row)}</span>
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>{formatText(row.scanner_names?.length ? row.scanner_names.join(', ') : null)}</TableCell>
                    <TableCell align="right">{formatCount(row.total_activity)}</TableCell>
                    {Array.from({ length: TIMESTAMP_DISPLAY_LIMIT }, (_, index) => (
                      <TableCell key={index} mono>
                        {formatTime(row.timestamps?.[index])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </DataTable>
            )}

            {table.loading || table.data === null ? null : (
              <Pagination
                page={state.page}
                pageSize={state.pageSize}
                total={table.data.total}
                onPageChange={state.setPage}
                onPageSizeChange={state.setPageSize}
              />
            )}

            {!table.loading && table.data !== null && table.data.rows.length === 0 ? (
              <p className="border-t border-line px-3 py-8 text-center text-ink-soft">
                Tidak ada order yang cocok dengan filter aktif.
              </p>
            ) : null}
          </Card>
        )}
      </div>

      <PresensiDetailDrawer
        row={selected}
        realtime={realtime}
        onClose={() => setSelected(null)}
        onChanged={() => {
          setSelected(null)
          table.reload()
          summary.reload()
        }}
      />

      <FollowUpModal
        order={followUp.target}
        initialSlot={followUp.initialSlot}
        onMarked={followUp.onMarked}
        onClose={followUp.closeModal}
      />
    </>
  )
}

/** Daftar kartu Presensi kini memakai komponen bersama MobileOrderCards (A78). */
