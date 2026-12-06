import { NavLink } from 'react-router-dom'
import { cn } from '../ui/cn'
import { useSession } from '../lib/useSession'
import { canAccessPath } from '../lib/roles'
import { NAV_SECTIONS, type NavSection } from './navigation'
import { ProductSwitcher, useProductScope } from './ProductScope'

function sectionId(title: string): string {
  return `nav-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
}

/**
 * Sidebar (guideline §7, CLAUDE.md §5, A103, A105).
 *
 * A105: seluruh kategori menu yang diizinkan role ditampilkan penuh tanpa dropdown/accordion,
 * dengan jarak dan pemisah antar kategori yang jelas agar mudah dipindai.
 * Kartu profil dipindahkan ke pojok kanan atas header (`HeaderAccountMenu`).
 */
export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const session = useSession()
  const productScope = useProductScope()

  const visibleSections = NAV_SECTIONS.map((section) => ({
    section,
    items: session.profile
      ? section.items.filter((item) => canAccessPath(session.profile, item.path))
      : [],
  })).filter((entry) => entry.items.length > 0)

  return (
    <nav aria-label="Menu utama" className="flex h-full w-[230px] min-w-[230px] flex-col gap-4 bg-sidebar p-4">
      <div className="px-1">
        <p className="text-[15px] font-bold tracking-tight text-ink">DVFLOW</p>
        <p className="text-[11px] text-ink-muted">Operasional event</p>
      </div>

      {productScope === null ? null : (
        <div className="px-1">
          <ProductSwitcher onOpen={onNavigate} />
        </div>
      )}

      <div className="flex flex-1 flex-col overflow-y-auto pr-0.5">
        {visibleSections.map(({ section, items }, index) => {
          const title = section.title
          if (title === undefined) {
            return (
              <div key="pinned" className={index > 0 ? 'mt-4 border-t border-line pt-4' : undefined}>
                <NavItemList items={items} onNavigate={onNavigate} />
              </div>
            )
          }

          const id = sectionId(title)
          return (
            <section
              key={title}
              aria-labelledby={id}
              className={index > 0 ? 'mt-4 border-t border-line pt-4' : undefined}
            >
              <p
                id={id}
                className="px-2.5 pb-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-ink-soft"
              >
                {title}
              </p>
              <NavItemList items={items} onNavigate={onNavigate} />
            </section>
          )
        })}
      </div>
    </nav>
  )
}

function NavItemList({
  items,
  onNavigate,
}: {
  items: NavSection['items']
  onNavigate?: () => void
}) {
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => (
        <li key={item.path} className={item.danger ? 'mt-1.5 border-t border-line pt-1.5' : undefined}>
          <NavItemLink item={item} onNavigate={onNavigate} />
        </li>
      ))}
    </ul>
  )
}

function NavItemLink({
  item,
  onNavigate,
}: {
  item: NavSection['items'][number]
  onNavigate?: () => void
}) {
  return (
    <NavLink
      to={item.path}
      onClick={onNavigate}
      end={item.path === '/'}
      className={({ isActive }) =>
        cn(
          'flex min-h-9 items-center rounded-[11px] px-2.5 py-1.5 text-[12px] font-medium leading-tight tracking-[-0.01em] transition-colors',
          isActive
            ? // A99: menu aktif lembut; aksen biru bold ada di nama produk.
              'bg-primary-soft text-ink'
            : item.danger
              ? 'text-danger hover:bg-danger/10'
              : 'text-ink hover:bg-primary/10',
        )
      }
    >
      {item.label}
    </NavLink>
  )
}
