import { useState } from 'react'
import { Select, TextInput } from '../../ui/Field'
import { SuggestInput } from '../../ui/SuggestInput'
import { describeRecentBatch, useRecentBatches } from '../../lib/recent-batches'
import type { CommonFilters } from '../../lib/filters'
import { DateRangeField } from './DateRangeField'
import { TimeRangeField } from './TimeRangeField'
import type { ConfigLists } from '../../lib/queries'

/**
 * Kontrol filter bersama (PRD §34, §41, §47, §108).
 *
 * Aturan yang dipegang:
 *   * Pengiklan, event type, dan sesi selalu berupa PILIHAN dari konfigurasi —
 *     tidak diketik bebas dan tidak pernah di-hardcode (CLAUDE.md §4). Hanya
 *     konfigurasi aktif yang ditawarkan (05 §D02).
 *   * Produk tidak lagi menjadi filter halaman: produk adalah scope global di
 *     bar atas (A97).
 *   * Batch, kota, dan payment method berupa teks: nilainya berasal dari order,
 *     dan dokumen tidak menentukan sumber daftar pilihannya. Sejak A65 batch
 *     menampilkan saran 3 terbaru dari data order, tetapi tetap boleh diketik bebas.
 *   * Semua kontrol setinggi 36px tanpa label visual, supaya toolbar tetap
 *     rendah (PRD §46); labelnya tetap ada untuk pembaca layar.
 */
export type FilterControlsProps<T extends CommonFilters> = {
  filters: T
  lists: ConfigLists | null
  update: (key: keyof T, value: string) => void
  disabled?: boolean
}

/** Lebar seragam semua kontrol filter (A28); di layar sempit penuh lewat `.filter-row` di styles.css. */
export const CONTROL_WIDTH = 'w-[190px]'

export function AdvertiserFilter<T extends CommonFilters>(props: FilterControlsProps<T>) {
  return (
    <Select
      id="filter-pengiklan"
      ariaLabel="Filter pengiklan"
      className={CONTROL_WIDTH}
      value={props.filters.advertiserCode}
      placeholder="Semua pengiklan"
      disabled={props.disabled === true}
      options={props.lists?.advertisers ?? []}
      onChange={(value) => props.update('advertiserCode' as keyof T, value)}
    />
  )
}

export function EventTypeFilter<T extends CommonFilters>(props: FilterControlsProps<T>) {
  return (
    <Select
      id="filter-jenis"
      ariaLabel="Filter seminar atau webinar"
      className={CONTROL_WIDTH}
      value={props.filters.eventType}
      placeholder="Seminar & Webinar"
      disabled={props.disabled === true}
      // NAMA, bukan kode: itulah isi kolom `orders.event_type` (K7).
      options={props.lists?.eventTypeNames ?? []}
      onChange={(value) => props.update('eventType' as keyof T, value)}
    />
  )
}

export function SessionFilter<T extends CommonFilters>(props: FilterControlsProps<T>) {
  return (
    <Select
      id="filter-sesi"
      ariaLabel="Filter sesi"
      className={CONTROL_WIDTH}
      value={props.filters.session}
      placeholder="Semua Sesi"
      disabled={props.disabled === true}
      options={props.lists?.sessions ?? []}
      onChange={(value) => props.update('session' as keyof T, value)}
    />
  )
}

/** Satu field tanggal: preset + kalender (tanpa mengetik). Nilai tetap dateFrom/dateTo. */
export function DateRangeFilters<T extends CommonFilters>(
  props: FilterControlsProps<T> & { label?: string },
) {
  return (
    <DateRangeField
      className={CONTROL_WIDTH}
      ariaLabel={props.label ?? 'Filter tanggal'}
      from={props.filters.dateFrom}
      to={props.filters.dateTo}
      disabled={props.disabled === true}
      onChange={(range) => {
        props.update('dateFrom' as keyof T, range.from)
        props.update('dateTo' as keyof T, range.to)
      }}
    />
  )
}

export function TimeRangeFilters<T extends CommonFilters & { timeFrom: string; timeTo: string }>(
  props: FilterControlsProps<T>,
) {
  return (
    <TimeRangeField
      className={CONTROL_WIDTH}
      from={props.filters.timeFrom}
      to={props.filters.timeTo}
      disabled={props.disabled === true}
      onChange={(range) => {
        props.update('timeFrom' as keyof T, range.from)
        props.update('timeTo' as keyof T, range.to)
      }}
    />
  )
}

export function BatchFilter<T extends CommonFilters>(props: FilterControlsProps<T>) {
  // A101: saran batch baru diminta saat field dibuka. Sebelumnya setiap halaman
  // yang memasang filter bar langsung memanggil `recent_batches`.
  const [suggestOpen, setSuggestOpen] = useState(false)
  const { batches } = useRecentBatches(props.filters.productCode, props.filters.advertiserCode, suggestOpen)
  const options = batches.map((batch) => {
    const described = describeRecentBatch(batch)
    return { value: batch.batch, label: described.label, hint: described.hint }
  })
  return (
    <SuggestInput
      id="filter-batch"
      ariaLabel="Filter batch"
      className={CONTROL_WIDTH}
      value={props.filters.batch}
      disabled={props.disabled === true}
      placeholder={props.filters.productCode === '' ? 'Batch (pilih produk untuk saran)' : 'Batch (mis. 392)'}
      options={options}
      onFocus={() => setSuggestOpen(true)}
      onChange={(value) => props.update('batch' as keyof T, value)}
    />
  )
}

export function CityFilter<T extends CommonFilters>(props: FilterControlsProps<T>) {
  return (
    <TextInput
      id="filter-kota"
      ariaLabel="Filter kota"
      className={CONTROL_WIDTH}
      value={props.filters.city}
      disabled={props.disabled === true}
      placeholder="Semua Kota"
      onChange={(value) => props.update('city' as keyof T, value)}
    />
  )
}
