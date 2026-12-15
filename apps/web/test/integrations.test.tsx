// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { IntegrationsPage } from '../src/pages/config/IntegrationsPage'
import { authorizedRequest } from '../src/lib/session'

let mockProfile: Record<string, unknown> = { role: 'developer' }
vi.mock('../src/lib/useSession', () => ({ useSession: () => ({ status: 'authenticated', profile: mockProfile }) }))
vi.mock('../src/lib/session', () => ({ authorizedRequest: vi.fn() }))
vi.mock('../src/ui/Toast', () => ({ useToast: () => ({ show: vi.fn() }) }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mockProfile = { role: 'developer' }
  window.history.replaceState(null, '', '/')
})

it('saves an OrderOnline connection, clears its token and displays the generated webhook', async () => {
  vi.mocked(authorizedRequest).mockImplementation(async (path, options) => {
    if (options?.method === 'POST') return { id: 'connection1' }
    if (path.endsWith('/webhook')) return { url: 'https://dvflow.test/api/webhooks/orderonline/connection1/secret' }
    return { rows: [] }
  })
  render(<IntegrationsPage />)
  fireEvent.change(screen.getByLabelText('Nama Toko'), { target: { value: 'Toko satu' } })
  fireEvent.change(screen.getByLabelText(/Kode Toko/), { target: { value: 'TK1' } })
  fireEvent.change(screen.getByLabelText(/Personal Access Token/), { target: { value: 'test-private-token' } })
  fireEvent.click(screen.getByRole('button', { name: 'Tambah Koneksi' }))
  await waitFor(() =>
    expect(authorizedRequest).toHaveBeenCalledWith('/api/integrations/orderonline', {
      method: 'POST',
      body: { name: 'Toko satu', slug: 'TK1', api_token: 'test-private-token', active: true },
    }),
  )
  await screen.findByText(/1. URL Webhook OrderOnline/)
  expect((screen.getByLabelText(/Personal Access Token/) as HTMLInputElement).value).toBe('')
})

it('switches to Scalev tab, creates a connection, and opens Webhook & Setup drawer', async () => {
  const scalevRows: Record<string, unknown>[] = []
  vi.mocked(authorizedRequest).mockImplementation(async (path, options) => {
    if (path === '/api/integrations/scalev' && options?.method === 'POST') {
      scalevRows.push({
        id: 'sc-1',
        name: 'Scalev Utama',
        slug: 'SC1',
        active: true,
        has_api_key: true,
        has_storefront_key: false,
        store_id: null,
        store_unique_id: null,
        store_domain: null,
        co_base_domain: null,
        allowed_origins: [],
        platform_fee_percent: 1.5,
        last_received_at: null,
        last_synced_at: null,
      })
      return { id: 'sc-1' }
    }
    if (path === '/api/integrations/scalev') return { rows: [...scalevRows] }
    if (path === '/api/integrations/scalev/co-templates') return { rows: [], products: [], event_types: [] }
    if (path === '/api/integrations/scalev/sc-1/webhook') {
      return {
        url: 'https://dvflow.test/api/webhooks/scalev/sc-1',
        redirectUrl: 'https://dvflow.test/access/SC1/{{order_id}}',
        signing_secret: 'secret-scalev-123',
        events: ['order.created', 'payment.received', 'order.status_changed'],
      }
    }
    return { rows: [] }
  })

  render(<IntegrationsPage />)
  fireEvent.click(screen.getByRole('tab', { name: /Scalev/i }))
  fireEvent.change(await screen.findByLabelText('Nama Toko Scalev'), { target: { value: 'Scalev Utama' } })
  fireEvent.change(screen.getByLabelText(/Kode Toko \(1-4 Karakter/), { target: { value: 'SC1' } })
  fireEvent.change(screen.getByLabelText(/Platform Fee Scalev/), { target: { value: '1.5' } })
  fireEvent.change(screen.getByLabelText(/Secret API Key Scalev/), { target: { value: 'sk_test_1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Tambah Koneksi Scalev' }))

  await waitFor(() =>
    expect(authorizedRequest).toHaveBeenCalledWith(
      '/api/integrations/scalev',
      expect.objectContaining({ method: 'POST' }),
    ),
  )

  fireEvent.click(await screen.findByRole('button', { name: 'Webhook & Setup' }))
  await screen.findByText(/Webhook & Setup Scalev \(Scalev Utama\)/)
  expect((screen.getByLabelText(/1\. URL Webhook Scalev/) as HTMLInputElement).value).toBe(
    'https://dvflow.test/api/webhooks/scalev/sc-1',
  )
})

it('enforces per-tab RBAC for config.wa_bot only and renders Fonnte device registry without QR scan', async () => {
  mockProfile = { role: 'admin', permissions: ['config.wa_bot'] }
  vi.mocked(authorizedRequest).mockImplementation(async (path, options) => {
    if (path === '/api/integrations/fonnte' && !options?.method) {
      return {
        devices: [
          {
            id: 'dev-cs-1',
            name: 'CS MTIX',
            purpose: 'cs',
            phone_number: '628111222333',
            has_token: true,
            is_active: true,
            last_status: 'connect',
            last_device_name: 'HP CS',
            last_checked_at: null,
            assigned_product_ids: [],
          },
        ],
        product_assignments: [],
        products: [{ id: 'prod-1', code: 'MTIX', name: 'Master Tiktok', active: true }],
      }
    }
    if (path === '/api/integrations/fonnte/product-assignments/prod-1' && options?.method === 'PUT') {
      return { product_id: 'prod-1', fonnte_device_id: 'dev-cs-1' }
    }
    return { rows: [] }
  })

  render(<IntegrationsPage />)
  expect(screen.queryByRole('tab', { name: /OrderOnline/i })).toBeNull()
  expect(screen.queryByRole('tab', { name: /Scalev/i })).toBeNull()
  await screen.findByText(/Scan QR WhatsApp dilakukan langsung di/i)

  const assignSelect = await screen.findByLabelText('Nomor CS untuk MTIX')
  fireEvent.change(assignSelect, { target: { value: 'dev-cs-1' } })
  await waitFor(() =>
    expect(authorizedRequest).toHaveBeenCalledWith('/api/integrations/fonnte/product-assignments/prod-1', {
      method: 'PUT',
      body: { fonnte_device_id: 'dev-cs-1' },
    }),
  )
})
