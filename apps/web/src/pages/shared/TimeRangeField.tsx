import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { describeTimeRange } from '../../lib/filters'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/Field'
import { cn } from '../../ui/cn'

/**
 * Filter rentang jam WIB dalam satu kontrol toolbar (selaras dengan DateRangeField).
 *
 * Dipakai pada tab Realtime Presensi untuk menyaring jam check-in per hari
 * (mis. Sesi 1 pagi vs Sesi 2 siang) ketika peserta berpindah sesi.
 */
export function TimeRangeField({
  id = 'filter-rentang-jam',
  from,
  to,
  onChange,
  disabled = false,
  className,
  ariaLabel = 'Filter rentang jam',
}: {
  id?: string
  from: string
  to: string
  onChange: (range: { from: string; to: string }) => void
  disabled?: boolean
  className?: string
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [draftFrom, setDraftFrom] = useState(from)
  const [draftTo, setDraftTo] = useState(to)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [shift, setShift] = useState(0)

  useEffect(() => {
    if (!open) return
    setDraftFrom(from)
    setDraftTo(to)
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sinkronisasi nilai saat dialog dibuka
  }, [open])

  useLayoutEffect(() => {
    if (!open || !rootRef.current || !panelRef.current) return
    const field = rootRef.current.getBoundingClientRect()
    const width = panelRef.current.offsetWidth
    const margin = 8
    const fits = field.left + width <= window.innerWidth - margin
    setShift(fits ? 0 : Math.max(field.width - width, margin - field.left))
  }, [open])

  const invalid = draftFrom !== '' && draftTo !== '' && draftFrom > draftTo
  const apply = (range: { from: string; to: string }) => {
    onChange(range)
    setOpen(false)
  }

  return (
    <div ref={rootRef} className={cn('relative min-w-0 max-w-full', className)}>
      <button
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-sm border border-line bg-card px-2 text-left text-[13px]',
          'focus:border-primary focus:outline-none disabled:bg-soft disabled:text-ink-muted',
          from || to ? 'text-ink' : 'text-ink-muted',
        )}
      >
        <span className="truncate">{describeTimeRange(from, to)}</span>
        <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-ink-soft" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="10" cy="10" r="6.75" />
          <path d="M10 6.5v3.8l2.5 1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Pilih rentang jam"
          style={{ left: shift }}
          className="absolute z-30 mt-1 flex w-[min(calc(100vw-16px),290px)] flex-col gap-3 rounded-[14px] border border-line bg-card p-3 shadow-lg"
        >
          <div className="grid grid-cols-2 gap-2">
            <TextInput
              id={`${id}-from`}
              type="time"
              label="Dari jam (WIB)"
              ariaLabel="Jam mulai"
              value={draftFrom}
              onChange={setDraftFrom}
            />
            <TextInput
              id={`${id}-to`}
              type="time"
              label="Sampai jam (WIB)"
              ariaLabel="Jam selesai"
              value={draftTo}
              onChange={setDraftTo}
            />
          </div>
          {invalid ? (
            <p className="text-[12px] text-danger">Jam mulai tidak boleh melebihi jam selesai.</p>
          ) : (
            <p className="text-[11px] text-ink-soft">Menyaring check-in WIB per hari dalam rentang tanggal aktif.</p>
          )}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => apply({ from: '', to: '' })}
              className="text-[12px] font-medium text-ink-soft hover:text-ink"
            >
              Hapus jam
            </button>
            <Button
              size="sm"
              variant="primary"
              disabled={invalid}
              onClick={() => apply({ from: draftFrom, to: draftTo })}
            >
              Terapkan
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
