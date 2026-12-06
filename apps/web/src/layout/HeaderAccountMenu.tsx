import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ROLE_LABELS, canAccessPath } from '../lib/roles'
import { useSession } from '../lib/useSession'
import { cn } from '../ui/cn'

export type TimeGreeting = 'Pagi' | 'Siang' | 'Sore' | 'Malam'

/** Sapaan waktu lokal: 04–10 Pagi, 11–14 Siang, 15–17 Sore, 18–03 Malam. */
export function getTimeGreeting(date: Date = new Date()): TimeGreeting {
  const hour = date.getHours()
  if (hour >= 4 && hour < 11) return 'Pagi'
  if (hour >= 11 && hour < 15) return 'Siang'
  if (hour >= 15 && hour < 18) return 'Sore'
  return 'Malam'
}

/** Kapital setiap kata (Title Case) dengan merapikan spasi berlebih. */
export function toTitleCase(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word.slice(0, 1).toLocaleUpperCase('id') + word.slice(1).toLocaleLowerCase('id'))
    .join(' ')
}

/**
 * Gabungkan sapaan pengiklan (`advertisers.salutation`, mis. "Mas") dengan nama tampilan
 * dalam format Title Case (mis. "Mas Zul"), tanpa menggandakan bila nama sudah diawali sapaan.
 */
export function formatAddressedName(displayName: string, salutation?: string | null): string {
  const cleanName = toTitleCase(displayName)
  const cleanSalutation = toTitleCase(salutation ?? '')
  if (cleanSalutation === '') return cleanName
  if (cleanName === '') return cleanSalutation

  const lowerName = cleanName.toLocaleLowerCase('id')
  const lowerSalutation = cleanSalutation.toLocaleLowerCase('id')
  if (lowerName === lowerSalutation || lowerName.startsWith(`${lowerSalutation} `)) {
    return cleanName
  }
  return `${cleanSalutation} ${cleanName}`
}

export function formatAccountGreeting(
  displayName: string,
  date: Date = new Date(),
  salutation?: string | null,
): string {
  return `Hai ${formatAddressedName(displayName, salutation)}, Selamat ${getTimeGreeting(date)}!`
}

/**
 * Menu akun di pojok kanan atas header (A105).
 *
 * Menampilkan sapaan waktu (memakai sapaan pengiklan bila ada, Title Case) + ikon profil
 * di sebelah kanan tombol pencarian, dengan dropdown `Profil & Ganti Password` dan `Logout`.
 */
export function HeaderAccountMenu({ now }: { now?: Date }) {
  const { profile } = useSession()
  const location = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    setOpen(false)
  }, [location.pathname, location.hash])

  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  if (profile === null) return null

  const greetingPeriod = getTimeGreeting(now)
  const addressedName = formatAddressedName(profile.display_name, profile.advertiser_salutation)
  const greetingText = `Hai ${addressedName}, Selamat ${greetingPeriod}!`
  const roleLabel = profile.role_name ?? ROLE_LABELS[profile.role] ?? profile.role
  const avatarText = profile.avatar_emoji ?? profile.display_name.slice(0, 1).toUpperCase()

  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Menu akun"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex h-9 items-center gap-2 rounded-full border border-line bg-card pl-1 pr-2 text-left transition-colors hover:border-primary/40 hover:bg-soft sm:pl-3"
      >
        <span className="hidden max-w-[260px] truncate text-[12px] font-medium text-ink sm:inline">
          Hai <span className="font-semibold">{addressedName}</span>, Selamat {greetingPeriod}!
        </span>
        <span
          aria-hidden="true"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary-soft text-[13px] font-semibold text-primary"
        >
          {avatarText}
        </span>
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          fill="none"
          className={cn('h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform duration-150', open && 'rotate-180')}
        >
          <path d="M6 8l4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open ? (
        <>
          <div className="fixed inset-0 z-40" role="presentation" onClick={() => setOpen(false)} />
          <div
            role="menu"
            aria-label="Menu akun"
            className="absolute right-0 top-full z-50 mt-1.5 w-56 overflow-hidden rounded-md border border-line bg-card shadow-app"
          >
            <div className="border-b border-line px-3 py-2.5">
              <p className="text-[11px] font-medium text-ink-soft sm:hidden">{greetingText}</p>
              <p className="truncate text-[12px] font-semibold text-ink">{profile.display_name}</p>
              <p className="truncate text-[11px] text-ink-muted">{roleLabel}</p>
            </div>
            {canAccessPath(profile, '/profil') ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  navigate('/profil')
                }}
                className="block w-full px-3 py-2 text-left text-[12px] font-medium text-ink hover:bg-soft"
              >
                Profil &amp; Ganti Password
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                navigate('/logout')
              }}
              className="block w-full border-t border-line px-3 py-2 text-left text-[12px] font-medium text-danger hover:bg-soft"
            >
              Logout
            </button>
          </div>
        </>
      ) : null}
    </div>
  )
}
