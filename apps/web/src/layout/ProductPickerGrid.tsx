import type { ConfigOption } from '../lib/queries'
import { Badge } from '../ui/Badge'
import { Skeleton } from '../ui/Feedback'
import { cn } from '../ui/cn'

function productOptionName(option: ConfigOption): string {
  return option.name ?? option.label
}

/**
 * Grid card pilihan produk untuk ProductPickerScreen.
 *
 * Tersusun kiri-ke-kanan maksimal 3 card per baris (desktop/tablet lebar),
 * dengan card "Semua Produk" selalu berada di posisi pertama (pojok kiri atas).
 */
export function ProductPickerGrid({
  options,
  chosen,
  activeCode,
  onChoose,
}: {
  options: ConfigOption[]
  chosen: boolean
  activeCode: string
  onChoose: (code: string) => void
}) {
  const allActive = chosen && activeCode === ''

  return (
    <div
      data-testid="product-picker-grid"
      className="grid max-h-[60vh] grid-cols-1 gap-3 overflow-y-auto p-1 sm:grid-cols-2 md:grid-cols-3"
    >
      <button
        type="button"
        aria-label="Semua Produk"
        aria-pressed={allActive}
        onClick={() => onChoose('')}
        className={cn(
          'group flex h-full min-h-[112px] flex-col justify-between rounded-md border p-4 text-left transition-all',
          allActive
            ? 'border-primary bg-primary-soft ring-1 ring-primary/25'
            : 'border-primary/25 bg-primary-soft/45 hover:border-primary/60 hover:bg-primary-soft/80 hover:shadow-card',
        )}
      >
        <span className="flex w-full items-center justify-between gap-2">
          <span
            aria-hidden="true"
            className={cn(
              'inline-flex h-7 w-7 items-center justify-center rounded-xs transition-colors',
              allActive
                ? 'bg-primary text-white'
                : 'bg-primary/10 text-primary group-hover:bg-primary group-hover:text-white',
            )}
          >
            <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4">
              <rect x="3" y="3" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
              <rect x="11" y="3" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
              <rect x="3" y="11" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
              <rect x="11" y="11" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </span>
          {allActive ? <Badge tone="primary">Aktif</Badge> : null}
        </span>
        <span className="mt-3 block min-w-0">
          <span className="block text-[14px] font-bold leading-snug text-ink">Semua Produk</span>
          <span className="mt-1 block text-[12px] leading-relaxed text-ink-soft">
            Data gabungan semua produk yang ditugaskan kepada Anda.
          </span>
        </span>
      </button>

      {options.map((option) => {
        const active = chosen && option.value === activeCode
        const name = productOptionName(option)
        return (
          <button
            key={option.value}
            type="button"
            aria-label={`${option.value} ${name}`}
            aria-pressed={active}
            onClick={() => onChoose(option.value)}
            className={cn(
              'group flex h-full min-h-[112px] flex-col justify-between rounded-md border p-4 text-left transition-all',
              active
                ? 'border-primary bg-primary-soft/70 ring-1 ring-primary/20'
                : 'border-line bg-card hover:border-primary/50 hover:bg-soft/50 hover:shadow-card',
            )}
          >
            <span className="flex w-full items-center justify-between gap-2">
              <span
                className={cn(
                  'inline-flex max-w-full items-center truncate rounded-xs px-2 py-0.5 text-[11px] font-bold tracking-wide transition-colors',
                  active
                    ? 'bg-primary text-white'
                    : 'bg-soft text-ink-soft group-hover:bg-primary-soft group-hover:text-primary',
                )}
              >
                {option.value}
              </span>
              {active ? <Badge tone="primary">Aktif</Badge> : null}
            </span>
            <span className="mt-3 block min-w-0">
              <span className="line-clamp-2 block text-[14px] font-semibold leading-snug text-ink">{name}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function ProductPickerSkeleton() {
  return (
    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3" aria-busy="true">
      <Skeleton height={112} />
      <Skeleton height={112} />
      <Skeleton height={112} />
    </div>
  )
}
