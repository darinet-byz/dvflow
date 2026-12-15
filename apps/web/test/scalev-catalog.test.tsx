// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../src/ui/Toast'
import { ScalevCatalogPage } from '../src/pages/scalev/ScalevCatalogPage'
import type { ScalevCatalogResponse } from '../src/pages/scalev/types'

const authorizedRequestMock = vi.fn()

vi.mock('../src/lib/session', () => ({
  authorizedRequest: (...args: unknown[]) => authorizedRequestMock(...args),
}))

vi.mock('../src/layout/ProductScope', () => ({
  useProductScope: () => ({ chosen: false, code: '' }),
}))

const SAMPLE_RESPONSE: ScalevCatalogResponse = {
  rows: [
    {
      id: 'map-1',
      scalev_connection_id: 'conn-1',
      event_calendar_id: 'ev-1',
      product_code: 'MTIX',
      product_name: 'Marketing AI X',
      advertiser_code: '01',
      advertiser_name: 'Andi',
      event_type_code: 'SO',
      batch: '60',
      session_code: 'S1',
      city: 'Tegal',
      variant_code: 'MTIX01SO60 - S1 - Tegal',
      scalev_product_id: 'prod_1',
      scalev_product_name: 'Marketing AI X - S1 - Tegal (Batch 60)',
      scalev_variant_id: 'var_1',
      variant_unique_id: 'variant_uniq_001',
      price: 150000,
      scalev_page_id: 'page_1',
      co_page_url: 'https://co.scalev.id/mtix01so60-s1',
      source_origin: 'dvflow_multi_variant',
      active: true,
      last_synced_at: '2026-12-15T08:00:00Z',
      connection_name: 'Toko Scalev Utama',
      connection_slug: 'SC1',
      store_id: 'store_01',
      storefront_key: 'sfpk_live_demo',
      event_date: '2027-01-20',
      start_time: '09:00',
      location: 'Hotel Aston Tegal',
      publish_status: 'open',
      limited_label: null,
    },
  ],
  total: 1,
  page: 1,
  page_size: 50,
  is_advertiser_scoped: false,
  scoped_advertiser_code: null,
  pending_jobs: [],
  options: {
    connections: [
      {
        id: 'conn-1',
        name: 'Toko Scalev Utama',
        slug: 'SC1',
        active: true,
        store_id: 'store_01',
        has_api_key: true,
        has_storefront_key: true,
        co_base_domain: 'co.scalev.id',
        last_synced_at: '2026-12-15T08:00:00Z',
      },
    ],
    products: [{ code: 'MTIX', name: 'Marketing AI X' }],
    advertisers: [{ code: '01', name: 'Andi' }],
    sessions: [{ code: 'S1', name: 'Sesi 1' }],
    event_types: [{ code: 'SO', name: 'Seminar Offline' }],
    batches: ['60'],
    cities: ['Tegal'],
    calendar_events: [],
  },
}

afterEach(() => {
  cleanup()
  authorizedRequestMock.mockReset()
})

describe('ScalevCatalogPage (A112)', () => {
  it('menampilkan 6 filter variabel, varian Format 1, tombol Sinkronisasi Produk, dan modal 2 Output', async () => {
    authorizedRequestMock.mockImplementation(async (url: string, init?: { method?: string }) => {
      if (url.startsWith('/api/scalev/catalog')) return SAMPLE_RESPONSE
      if (url === '/api/scalev/connections/conn-1/sync-products' && init?.method === 'POST') {
        return {
          connection_id: 'conn-1',
          connection_name: 'Toko Scalev Utama',
          synced_at: '2026-12-15T09:00:00Z',
          scanned_products: 3,
          scanned_variants: 5,
          synced: 4,
          created: 1,
          updated: 3,
          skipped_scope: 0,
          linked_calendar: 1,
          unmatched: 1,
          unmatched_samples: [],
        }
      }
      return {}
    })

    render(
      <ToastProvider>
        <ScalevCatalogPage />
      </ToastProvider>,
    )

    expect(await screen.findByText('MTIX01SO60 - S1 - Tegal')).toBeTruthy()
    expect(screen.getByLabelText('1. Produk')).toBeTruthy()
    expect(screen.getByLabelText('2. Batch')).toBeTruthy()
    expect(screen.getByLabelText('3. Sesi')).toBeTruthy()
    expect(screen.getByLabelText('4. Kota / Zoom')).toBeTruthy()
    expect(screen.getByLabelText('5. Jenis Acara')).toBeTruthy()
    expect(screen.getByLabelText('6. Pengiklan')).toBeTruthy()

    // Buka modal Output 2 Embed Code
    fireEvent.click(screen.getByRole('button', { name: 'Embed Code' }))
    expect(await screen.findByText('2 Output Checkout Scalev')).toBeTruthy()
    expect(screen.getByDisplayValue(/variant_uniq_001/)).toBeTruthy()
    expect(screen.getByDisplayValue(/sfpk_live_demo/)).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Tutup' })[0]!)

    // Klik tombol Sinkronisasi Produk on-demand
    fireEvent.click(screen.getByRole('button', { name: 'Sinkronisasi Produk' }))
    await waitFor(() => {
      expect(authorizedRequestMock).toHaveBeenCalledWith(
        '/api/scalev/connections/conn-1/sync-products',
        { method: 'POST' },
      )
    })
    expect(await screen.findByText(/4 cocok/)).toBeTruthy()
  })
})
