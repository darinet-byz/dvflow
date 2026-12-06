// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** A108: KPI utama & Ringkasan per Sumber (Via Iklan/OTS) dimuat serentak dari 1 RPC tunggal. */

const summary = {
  leads: 10, paid: 6, paid_tickets: 9, pending: 3, cancelled: 1, conversion_rate: 0.6,
  gross_amount: 750436, tax_amount: 9250, epayment_tax_amount: 440, platform_fee_amount: 4500, net_amount: 736246,
  sudah_hadir: 2, belum_hadir: 4, attendance_rate: 0.33,
  by_source: {
    orderonline: { paid: 6, paid_tickets: 9, gross_amount: 750436, sudah_hadir: 2 },
    ots: { paid: 2, paid_tickets: 3, gross_amount: 450000, sudah_hadir: 3 },
  },
}

vi.mock('../src/lib/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/queries')>()
  return {
    ...actual,
    fetchDashboardSummary: vi.fn(),
    fetchConfigLists: vi.fn(async () => ({ products: [], advertisers: [], eventTypes: [], eventTypeNames: [], sessions: [], paymentMethods: [] })),
    fetchDashboardSessionSummary: vi.fn(async () => ({ summary: { tickets: 0, sessions: 0 }, rows: [] })),
  }
})

const { fetchDashboardSummary } = await import('../src/lib/queries')
const { DashboardPage } = await import('../src/pages/dashboard/DashboardPage')

afterEach(() => {
  cleanup()
  vi.mocked(fetchDashboardSummary).mockReset()
})

describe('Dashboard: single-pass RPC (A108)', () => {
  it('memuat KPI utama dan tabel Ringkasan per Sumber dalam tepat 1 panggilan RPC', async () => {
    let resolveMain!: (value: typeof summary) => void
    const main = new Promise<typeof summary>((resolve) => { resolveMain = resolve })
    vi.mocked(fetchDashboardSummary).mockImplementationOnce(() => main)

    render(<MemoryRouter><DashboardPage /></MemoryRouter>)

    await waitFor(() => expect(fetchDashboardSummary).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('link', { name: 'OTS' })).toBeNull()

    await act(async () => {
      resolveMain(summary)
      await main
    })

    expect(await screen.findByRole('link', { name: 'Via Iklan' })).toBeTruthy()
    expect(await screen.findByRole('link', { name: 'OTS' })).toBeTruthy()
    // Tidak ada panggilan ronde ke-2 maupun duplikat orderonline.
    expect(fetchDashboardSummary).toHaveBeenCalledTimes(1)
  })
})
