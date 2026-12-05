// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

/** A47: sidebar accordion — hanya satu grup terbuka, grup halaman aktif otomatis terbuka. */
vi.mock('../src/lib/useSession', () => ({
  useSession: () => ({
    status: 'authenticated',
    profile: {
      user_id: '1',
      username: 'dev',
      role: 'owner',
      permissions: [],
      display_name: 'Dev',
      avatar_emoji: null,
    },
  }),
}))

// Vitest 4 di Node tidak selalu menyediakan localStorage di jsdom; sidebar hanya butuh API ini.
const memory = new Map<string, string>()
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value) },
    removeItem: (key: string) => { memory.delete(key) },
    clear: () => { memory.clear() },
  },
})

const { Sidebar } = await import('../src/layout/Sidebar')

beforeEach(() => window.localStorage.clear())
afterEach(cleanup)

describe('Sidebar accordion (A47/A103)', () => {
  it('Dashboard langsung terlihat; grup lain tertutup sampai diklik', () => {
    render(<MemoryRouter initialEntries={['/']}><Sidebar /></MemoryRouter>)

    expect(screen.getByText('Dashboard')).toBeTruthy()
    const acara = screen.getByRole('button', { name: 'Operasional Acara' })
    expect(acara.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Scan QR')).toBeNull()

    fireEvent.click(acara)
    expect(acara.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Scan QR')).toBeTruthy()
    expect(window.localStorage.getItem('dvflow.sidebar.open')).toBe('Operasional Acara')
  })

  it('membuka grup lain menutup grup sebelumnya', () => {
    render(<MemoryRouter initialEntries={['/']}><Sidebar /></MemoryRouter>)

    fireEvent.click(screen.getByRole('button', { name: 'Operasional Acara' }))
    expect(screen.getByText('Scan QR')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Order & Transaksi' }))
    expect(screen.getByRole('link', { name: 'Order' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'OTS' })).toBeTruthy()
    expect(screen.queryByText('Scan QR')).toBeNull()
  })

  it('grup halaman aktif otomatis terbuka', async () => {
    render(<MemoryRouter initialEntries={['/performa']}><Sidebar /></MemoryRouter>)
    expect(await screen.findByText('Performa / Analitik')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Iklan & Laporan/ }).getAttribute('aria-expanded')).toBe('true')
  })

  it('A55: anak menu accordion menjorok dengan garis pemandu, Dashboard tetap rata', () => {
    render(<MemoryRouter initialEntries={['/']}><Sidebar /></MemoryRouter>)

    const dashboardList = screen.getByText('Dashboard').closest('li')!.parentElement!
    expect(dashboardList.className.split(/\s+/)).not.toContain('ml-2')

    fireEvent.click(screen.getByRole('button', { name: 'Operasional Acara' }))
    const childList = screen.getByText('Scan QR').closest('li')!.parentElement!
    const childClasses = childList.className.split(/\s+/)
    expect(childClasses).toContain('ml-2')
    expect(childClasses).toContain('pl-2')
    expect(childClasses).toContain('border-l')
    expect(childClasses).toContain('border-primary/20')
  })

  it('A49/A99: item nonaktif lebih besar dan gelap; menu aktif lavender soft', () => {
    render(<MemoryRouter initialEntries={['/']}><Sidebar /></MemoryRouter>)

    const active = screen.getByText('Dashboard').closest('a')
    expect(active).not.toBeNull()
    const activeClasses = active!.className.split(/\s+/)
    expect(activeClasses).toContain('text-[12px]')
    expect(activeClasses).not.toContain('uppercase')
    expect(activeClasses).toContain('bg-primary-soft')
    expect(activeClasses).toContain('text-ink')

    const accordion = screen.getByRole('button', { name: 'Operasional Acara' })
    const accordionClasses = accordion.className.split(/\s+/)
    expect(accordionClasses).toContain('text-[12px]')
    expect(accordionClasses).toContain('text-ink')
    expect(accordionClasses).not.toContain('text-ink-soft')

    fireEvent.click(accordion)
    const inactive = screen.getByText('Scan QR').closest('a')
    expect(inactive).not.toBeNull()
    const inactiveClasses = inactive!.className.split(/\s+/)
    expect(inactiveClasses).toContain('text-[12px]')
    expect(inactiveClasses).toContain('text-ink')
    expect(inactiveClasses).toContain('hover:bg-primary/10')
  })

  it('A103: kartu profil footer membuka popover Profil & Ganti Password dan Logout', () => {
    render(<MemoryRouter initialEntries={['/']}><Sidebar /></MemoryRouter>)

    expect(screen.queryByRole('button', { name: 'Akun' })).toBeNull()
    const trigger = screen.getByRole('button', { name: 'Menu akun' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('menuitem', { name: 'Profil & Ganti Password' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Logout' })).toBeTruthy()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })
})
