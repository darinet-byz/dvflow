// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FollowUpTemplatePage } from '../src/pages/follow-up/FollowUpTemplatePage'
import { ToastProvider } from '../src/ui/Toast'

vi.mock('../src/layout/ProductScope', () => ({
  useProductScope: () => ({
    chosen: true,
    code: 'MTIX',
    selectedLabel: 'Marketing AI X',
    options: [{ value: 'MTIX', name: 'Marketing AI X', label: 'MTIX — Marketing AI X' }],
  }),
}))

vi.mock('../src/lib/supabase-rest', () => ({
  supabaseSelect: vi.fn(async () => [{ code: 'MTIX', name: 'Marketing AI X', active: true }]),
}))

vi.mock('../src/lib/follow-up', () => ({
  fetchFollowUpTemplates: vi.fn(async () => ({
    product: { code: 'MTIX', name: 'Marketing AI X' },
    event_types: [{ id: 'et-1', code: 'SO', name: 'Seminar Offline', kind: 'seminar', active: true }],
    templates: [],
  })),
  saveFollowUpTemplates: vi.fn(async () => ({ saved: true })),
}))

const mockFetchRules = vi.fn()
const mockFetchJobs = vi.fn()
const mockCancelJob = vi.fn()

vi.mock('../src/lib/customer-wa', () => ({
  fetchCustomerWaRules: (...args: unknown[]) => mockFetchRules(...args),
  createCustomerWaRule: vi.fn(async () => ({ rule: {} })),
  updateCustomerWaRule: vi.fn(async () => ({ rule: {} })),
  deleteCustomerWaRule: vi.fn(async () => ({ deleted: 'r-1' })),
  testSendCustomerWaRule: vi.fn(async () => ({ sent: true, device_name: 'CS MTIX' })),
  fetchCustomerWaJobs: (...args: unknown[]) => mockFetchJobs(...args),
  cancelCustomerWaJob: (...args: unknown[]) => mockCancelJob(...args),
  retryCustomerWaJob: vi.fn(async () => ({ id: 'j-1', status: 'queued' })),
}))

describe('Follow Up WA 3-tab hub (A113)', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/template-follow-up')
    mockFetchRules.mockResolvedValue({
      product: { id: 'p-1', code: 'MTIX', name: 'Marketing AI X' },
      event_types: [{ id: 'et-1', code: 'SO', name: 'Seminar Offline', kind: 'seminar', active: true }],
      assigned_device: {
        id: 'dev-1',
        name: 'CS MTIX Utama',
        phone_number: '628111222333',
        is_active: true,
        last_status: 'connect',
        has_token: true,
      },
      rules: [
        {
          id: 'r-1',
          product_id: 'p-1',
          event_type_code: 'SO',
          name: 'Tagihan Instan',
          is_active: true,
          priority: 10,
          trigger_type: 'order_created_pending',
          offset_minutes: 0,
          offset_days: 0,
          send_time_wib: null,
          respect_quiet_hours: false,
          allowed_providers: ['scalev', 'orderonline'],
          attendance_filter: 'all',
          message_template: 'Halo {nama}, bayar di {link_bayar}',
          media_url: null,
          created_at: '2026-12-15T08:00:00Z',
          updated_at: '2026-12-15T08:00:00Z',
        },
      ],
    })
    mockFetchJobs.mockResolvedValue({
      items: [
        {
          id: 'j-1',
          order_id: 'SCV-1001',
          rule_id: 'r-1',
          rule_name: 'Tagihan Instan',
          product_id: 'p-1',
          trigger_type: 'order_created_pending',
          target_phone: '6281234567890',
          fonnte_device_id: 'dev-1',
          device_name: 'CS MTIX Utama',
          device_phone: '628111222333',
          scheduled_at: '2026-12-15T09:00:00Z',
          status: 'queued',
          cancel_reason: null,
          fonnte_message_id: null,
          attempts: 0,
          max_attempts: 3,
          last_error: null,
          rendered_preview: 'Halo Budi, bayar di https://pay.scalev.id/1',
          sent_at: null,
          delivered_at: null,
          read_at: null,
          created_at: '2026-12-15T08:00:00Z',
        },
      ],
      total: 1,
      page: 1,
      page_size: 50,
    })
    mockCancelJob.mockResolvedValue({ id: 'j-1', status: 'cancelled' })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('switches between Manual, Otomasi WA (Fonnte), and Antrean & Log tabs', async () => {
    render(
      <ToastProvider>
        <FollowUpTemplatePage />
      </ToastProvider>,
    )

    expect(screen.getByText('Follow Up WA')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Follow Up Manual' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Otomasi WA (Fonnte)' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Antrean & Log' })).toBeTruthy()

    // Switch to Automation tab
    fireEvent.click(screen.getByRole('tab', { name: 'Otomasi WA (Fonnte)' }))
    await waitFor(() => {
      expect(screen.getByText('CS MTIX Utama')).toBeTruthy()
      expect(screen.getByText('Tagihan Instan')).toBeTruthy()
    })

    // Switch to Logs tab and cancel queued job
    fireEvent.click(screen.getByRole('tab', { name: 'Antrean & Log' }))
    await waitFor(() => {
      expect(screen.getByText('SCV-1001')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Batalkan' }))
    await waitFor(() => {
      expect(mockCancelJob).toHaveBeenCalledWith('j-1')
    })
  })
})
