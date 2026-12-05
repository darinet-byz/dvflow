// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { persistProductScope } from '../src/lib/product-scope'

const sessionState = {
  profile: {
    user_id: 'u-hub',
    username: 'ops',
    display_name: 'Ops',
    role: 'member' as const,
    avatar_emoji: null,
    has_all_product_access: true,
    allowed_product_codes: [] as string[],
    permissions: ['operasional.product_status', 'operasional.advertiser_status', 'config.zoom', 'config.tiket', 'action.ots'],
  },
}

vi.mock('../src/lib/useSession', () => ({
  useSession: () => ({ status: 'authenticated', profile: sessionState.profile }),
}))

vi.mock('../src/lib/field-app', () => ({
  useIsPhone: () => false,
  useFieldAppMode: () => false,
}))

vi.mock('../src/lib/supabase-rest', () => ({
  supabaseRpc: vi.fn(async () => []),
  supabaseSelect: vi.fn(async () => []),
}))

vi.mock('../src/lib/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/queries')>()
  return {
    ...actual,
    fetchProductOptions: vi.fn(async () => [
      { value: 'KM', label: 'KM — Kuliner Masteri', name: 'Kuliner Masteri' },
      { value: 'MT', label: 'MT — Master TikTok', name: 'Master TikTok' },
    ]),
    fetchOtsReferenceData: vi.fn(async () => ({
      products: [
        { code: 'KM', name: 'Kuliner Masteri' },
        { code: 'MT', name: 'Master TikTok' },
      ],
      sessions: [{ code: 'S1', name: 'Sesi 1' }],
    })),
  }
})

vi.mock('../src/lib/recent-batches', () => ({
  useRecentBatches: () => ({ batches: [], loading: false }),
  describeRecentBatch: (item: { batch: string }) => ({ label: item.batch, hint: '' }),
}))

vi.mock('../src/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/session')>()
  return {
    ...actual,
    authorizedRequest: vi.fn(async (path: string) => {
      if (path.startsWith('/api/webinar-destinations')) return { rows: [], products: [], sessions: [], stores: [] }
      if (path.startsWith('/api/seminar-tickets')) return { rows: [], products: [], sessions: [], stores: [] }
      if (path.startsWith('/api/ots/events')) return { events: [] }
      if (path.startsWith('/api/ots/report')) {
        return {
          summary: { transactions: 1, tickets: 2, gross_amount: 200000, avg_ticket: 100000, tunai: 200000, transfer: 0, qris: 0, checked_in_tickets: 2 },
          batches: [
            { product_code: 'KM', product_name: 'Kuliner Masteri', batch: '392', transactions: 1, tickets: 2, gross_amount: 200000, tunai: 200000, transfer: 0, qris: 0, checked_in_tickets: 2 },
          ],
          sessions: [],
        }
      }
      if (path.startsWith('/api/ots')) {
        return {
          summary: { transactions: 1, tickets: 1, gross_amount: 100000, ots_tunai: 100000, ots_transfer: 0, ots_qris: 0 },
          collectors: [],
          rows: [
            {
              order_id: 'OTS-001',
              name: 'Budi',
              phone: '081234',
              product_code: 'KM',
              product_name: 'Kuliner Masteri',
              batch: '392',
              session: 'S1',
              city: 'Solo',
              event_type: 'Seminar Offline',
              checked_in_tickets: 1,
              app_status: 'Paid',
              quantity: 1,
              gross_amount: 100000,
              payment_method: 'ots_tunai',
              created_at: '2026-12-01T02:00:00Z',
              collected_by: 'Ops',
            },
          ],
          total: 1,
          page: 1,
          pageSize: 50,
        }
      }
      return {}
    }),
  }
})

const memory = new Map<string, string>()
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value) },
    removeItem: (key: string) => { memory.delete(key) },
    clear: () => { memory.clear() },
    get length() { return memory.size },
    key: (index: number) => Array.from(memory.keys())[index] ?? null,
  },
})

const { authorizedRequest } = await import('../src/lib/session')
const { ToastProvider } = await import('../src/ui/Toast')
const { ProductScopeProvider } = await import('../src/layout/ProductScope')
const { StatusHubPage } = await import('../src/pages/status/StatusHubPage')
const { AccessConfigHubPage } = await import('../src/pages/config/AccessConfigHubPage')
const { OtsPanel } = await import('../src/pages/scanner/OtsDrawer')
const { OtsReportPanel } = await import('../src/pages/ots/OtsReportPanel')

beforeEach(() => {
  window.localStorage.clear()
  vi.mocked(authorizedRequest).mockClear()
  sessionState.profile = {
    ...sessionState.profile,
    permissions: ['operasional.product_status', 'operasional.advertiser_status', 'config.zoom', 'config.tiket', 'action.ots'],
  }
})

afterEach(cleanup)

describe('A103: Halaman gabungan bertab (Status & Penugasan, Zoom & Tiket)', () => {
  it('StatusHubPage menampilkan tab sesuai izin & mendukung query ?tab=advertiser', async () => {
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/status?tab=advertiser']}>
          <StatusHubPage />
        </MemoryRouter>
      </ToastProvider>,
    )

    expect(screen.getByRole('heading', { name: 'Status & Penugasan' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Status Pengiklan' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: 'Status Produk' }).getAttribute('aria-selected')).toBe('false')

    fireEvent.click(screen.getByRole('tab', { name: 'Status Produk' }))
    expect(screen.getByRole('tab', { name: 'Status Produk' }).getAttribute('aria-selected')).toBe('true')
  })

  it('StatusHubPage menyembunyikan tab yang tidak diizinkan role', () => {
    sessionState.profile = { ...sessionState.profile, permissions: ['operasional.product_status'] }
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/status?tab=advertiser']}>
          <StatusHubPage />
        </MemoryRouter>
      </ToastProvider>,
    )

    expect(screen.queryByRole('tab', { name: 'Status Pengiklan' })).toBeNull()
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('AccessConfigHubPage menggabungkan Zoom & Tiket dan menghormati izin per tab', () => {
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/akses-peserta?tab=tiket']}>
          <AccessConfigHubPage />
        </MemoryRouter>
      </ToastProvider>,
    )

    expect(screen.getByRole('heading', { name: 'Zoom & Tiket' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Barcode / Tiket' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: 'Konfigurasi Zoom' }).getAttribute('aria-selected')).toBe('false')
  })
})

describe('A103: Product Scope pada Transaksi, Pendaftaran, dan Laporan OTS', () => {
  it('saat 1 produk spesifik aktif (KM): filter produk lokal hilang, kolom Produk ringkas, form terkunci ke KM', async () => {
    persistProductScope('u-hub', 'KM')
    render(
      <ToastProvider>
        <MemoryRouter>
          <ProductScopeProvider>
            <OtsPanel open canDelete={false} mode="all" section="history" />
          </ProductScopeProvider>
        </MemoryRouter>
      </ToastProvider>,
    )

    await screen.findByText('OTS-001')
    expect(document.getElementById('ots-filter-product')).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Produk' })).toBeNull()
    await waitFor(() => {
      expect(vi.mocked(authorizedRequest).mock.calls.some(([url]) => typeof url === 'string' && url.includes('/api/ots?') && url.includes('product_code=KM'))).toBe(true)
    })

    cleanup()
    render(
      <ToastProvider>
        <MemoryRouter>
          <ProductScopeProvider>
            <OtsPanel open canDelete={false} mode="all" section="form" />
          </ProductScopeProvider>
        </MemoryRouter>
      </ToastProvider>,
    )

    expect(await screen.findByText(/mengikuti produk aktif/)).toBeTruthy()
    expect(document.getElementById('ots-picker')).toBeNull()
  })

  it('saat Semua Produk aktif: filter produk lokal tetap hilang, kolom Produk muncul, form tampilkan Combobox produk', async () => {
    persistProductScope('u-hub', '')
    render(
      <ToastProvider>
        <MemoryRouter>
          <ProductScopeProvider>
            <OtsPanel open canDelete={false} mode="all" section="history" />
          </ProductScopeProvider>
        </MemoryRouter>
      </ToastProvider>,
    )

    await screen.findByText('OTS-001')
    expect(document.getElementById('ots-filter-product')).toBeNull()
    expect(screen.getByRole('columnheader', { name: 'Produk' })).toBeTruthy()
    expect(screen.getByText('Kuliner Masteri')).toBeTruthy()

    cleanup()
    render(
      <ToastProvider>
        <MemoryRouter>
          <ProductScopeProvider>
            <OtsPanel open canDelete={false} mode="all" section="form" />
          </ProductScopeProvider>
        </MemoryRouter>
      </ToastProvider>,
    )

    expect(await screen.findByLabelText('Cari produk atau acara')).toBeTruthy()
  })

  it('OtsReportPanel mengikuti ProductScope: sembunyikan dropdown produk, tampilkan kolom Produk hanya saat Semua Produk', async () => {
    persistProductScope('u-hub', 'KM')
    render(
      <ToastProvider>
        <MemoryRouter>
          <ProductScopeProvider>
            <OtsReportPanel />
          </ProductScopeProvider>
        </MemoryRouter>
      </ToastProvider>,
    )

    await screen.findByText('Rekap per Batch')
    expect(document.getElementById('ots-report-product')).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Produk' })).toBeNull()
    await waitFor(() => {
      expect(vi.mocked(authorizedRequest).mock.calls.some(([url]) => typeof url === 'string' && url.includes('/api/ots/report?') && url.includes('product_code=KM'))).toBe(true)
    })

    cleanup()
    persistProductScope('u-hub', '')
    render(
      <ToastProvider>
        <MemoryRouter>
          <ProductScopeProvider>
            <OtsReportPanel />
          </ProductScopeProvider>
        </MemoryRouter>
      </ToastProvider>,
    )

    await screen.findByText('Rekap per Batch')
    expect(document.getElementById('ots-report-product')).toBeNull()
    expect(screen.getByRole('columnheader', { name: 'Produk' })).toBeTruthy()
  })
})
