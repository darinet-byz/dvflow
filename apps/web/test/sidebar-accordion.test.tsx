// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

/** A105: sidebar full-expanded dengan pemisah kategori jelas + menu akun di kanan atas header. */
const sessionState = {
  profile: {
    user_id: '1',
    username: 'dev',
    role: 'owner' as const,
    role_name: 'Owner',
    permissions: [] as string[],
    display_name: 'Dev',
    avatar_emoji: null as string | null,
    advertiser_salutation: null as string | null,
  },
}

vi.mock('../src/lib/useSession', () => ({
  useSession: () => ({
    status: 'authenticated',
    profile: sessionState.profile,
  }),
}))

const { Sidebar } = await import('../src/layout/Sidebar')
const { HeaderAccountMenu, formatAccountGreeting, getTimeGreeting } = await import('../src/layout/HeaderAccountMenu')

afterEach(() => {
  cleanup()
  sessionState.profile = {
    user_id: '1',
    username: 'dev',
    role: 'owner',
    role_name: 'Owner',
    permissions: [],
    display_name: 'Dev',
    avatar_emoji: null,
    advertiser_salutation: null,
  }
})

describe('Sidebar full-expanded (A103/A105)', () => {
  it('menampilkan seluruh kategori dan menu langsung terbuka tanpa tombol dropdown', () => {
    render(<MemoryRouter initialEntries={['/']}><Sidebar /></MemoryRouter>)

    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeTruthy()
    expect(screen.getByText('Order & Transaksi')).toBeTruthy()
    expect(screen.getByText('Operasional Acara')).toBeTruthy()
    expect(screen.getByText('Iklan & Laporan')).toBeTruthy()
    expect(screen.getByText('Pengaturan Bisnis')).toBeTruthy()
    expect(screen.getByText('Tim & Integrasi')).toBeTruthy()

    // Anak menu lintas kategori langsung terlihat tanpa klik toggle.
    expect(screen.getByRole('link', { name: 'Order' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'OTS' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Scan QR' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Performa / Analitik' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Zoom & Tiket' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'WA Bot & Citta AI' })).toBeTruthy()

    // Tidak ada lagi tombol accordion ataupun tombol profil di dalam Sidebar.
    expect(screen.queryByRole('button', { name: 'Operasional Acara' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Menu akun' })).toBeNull()
  })

  it('memisahkan kategori secara visual dengan garis & jarak yang jelas serta item rata kiri', () => {
    render(<MemoryRouter initialEntries={['/']}><Sidebar /></MemoryRouter>)

    const kategori = screen.getByText('Operasional Acara')
    const section = kategori.closest('section')
    expect(section).not.toBeNull()
    expect(section!.className.split(/\s+/)).toEqual(expect.arrayContaining(['mt-4', 'pt-4', 'border-t', 'border-line']))
    expect(kategori.className.split(/\s+/)).toEqual(expect.arrayContaining(['uppercase', 'font-bold', 'text-ink-soft']))

    const childList = screen.getByRole('link', { name: 'Scan QR' }).closest('li')!.parentElement!
    expect(childList.className.split(/\s+/)).not.toContain('ml-2')
  })

  it('A49/A99: menu aktif memakai lavender soft, item nonaktif gelap dengan hover ringan', () => {
    render(<MemoryRouter initialEntries={['/']}><Sidebar /></MemoryRouter>)

    const active = screen.getByRole('link', { name: 'Dashboard' })
    const activeClasses = active.className.split(/\s+/)
    expect(activeClasses).toContain('text-[12px]')
    expect(activeClasses).not.toContain('uppercase')
    expect(activeClasses).toContain('bg-primary-soft')
    expect(activeClasses).toContain('text-ink')

    const inactive = screen.getByRole('link', { name: 'Scan QR' })
    const inactiveClasses = inactive.className.split(/\s+/)
    expect(inactiveClasses).toContain('text-[12px]')
    expect(inactiveClasses).toContain('text-ink')
    expect(inactiveClasses).toContain('hover:bg-primary/10')
  })
})

describe('HeaderAccountMenu di pojok kanan atas (A105)', () => {
  it('menghitung sapaan waktu lokal dengan format Title Case dan sapaan pengiklan', () => {
    expect(getTimeGreeting(new Date(2026, 11, 6, 7, 30))).toBe('Pagi')
    expect(getTimeGreeting(new Date(2026, 11, 6, 12, 0))).toBe('Siang')
    expect(getTimeGreeting(new Date(2026, 11, 6, 16, 15))).toBe('Sore')
    expect(getTimeGreeting(new Date(2026, 11, 6, 20, 0))).toBe('Malam')
    expect(getTimeGreeting(new Date(2026, 11, 6, 2, 0))).toBe('Malam')
    expect(formatAccountGreeting('zul', new Date(2026, 11, 6, 12, 30), 'mas')).toBe('Hai Mas Zul, Selamat Siang!')
    expect(formatAccountGreeting('mas zul', new Date(2026, 11, 6, 12, 30), 'Mas')).toBe('Hai Mas Zul, Selamat Siang!')
    expect(formatAccountGreeting('budi santoso', new Date(2026, 11, 6, 8, 0), null)).toBe('Hai Budi Santoso, Selamat Pagi!')
  })

  it('menampilkan sapaan + avatar dan membuka dropdown Profil & Ganti Password serta Logout', () => {
    sessionState.profile = {
      ...sessionState.profile,
      display_name: 'zul',
      advertiser_salutation: 'mas',
    }
    render(
      <MemoryRouter initialEntries={['/']}>
        <HeaderAccountMenu now={new Date(2026, 11, 6, 13, 0)} />
      </MemoryRouter>,
    )

    const trigger = screen.getByRole('button', { name: 'Menu akun' })
    expect(trigger.textContent).toContain('Hai Mas Zul, Selamat Siang!')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('menuitem', { name: 'Profil & Ganti Password' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Logout' })).toBeTruthy()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })
})
