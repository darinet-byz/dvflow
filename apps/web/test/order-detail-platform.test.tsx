// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { OrderRow } from '../src/lib/queries'

vi.mock('../src/lib/useSession', () => ({
  useSession: () => ({
    status: 'authenticated',
    profile: {
      user_id: 'u1',
      username: 'admin1',
      display_name: 'Admin',
      role: 'admin',
      has_all_product_access: true,
      permissions: ['operasional.order'],
      avatar_emoji: null,
    },
  }),
}))
vi.mock('../src/lib/supabase-rest', () => ({ supabaseSelect: vi.fn(async () => []) }))
vi.mock('../src/pages/order/OrderLifecycleActions', () => ({ OrderLifecycleActions: () => null }))

const { OrderDetailDrawer } = await import('../src/pages/order/OrderDetailDrawer')
const { ToastProvider } = await import('../src/ui/Toast')

afterEach(() => cleanup())

function makeOrder(overrides: Partial<OrderRow> = {}): OrderRow {
  return {
    id: 'ord-1',
    order_id: 'SCV1-250130JQHFZG',
    source: 'orderonline',
    provider: 'scalev',
    name: 'Budi Santoso',
    phone: '628112345678',
    email: 'budi@example.com',
    product_raw: 'MTIX01SO60 - S1 - Tegal',
    product_parse_status: 'valid',
    product_code: 'MTIX',
    product_name: 'Master Tiktok',
    advertiser_code: '01',
    advertiser_name: 'Zul',
    event_type: 'Seminar Offline',
    batch: '60',
    session: 'S1',
    city: 'Tegal',
    raw_status: 'paid',
    app_status: 'Paid',
    payment_method: 'va_bca',
    payment_provider: 'Bank Central Asia',
    payment_identifier: 'va_bca',
    payment_link_url: 'https://pay.scalev.id/inv/abc',
    gross_amount: 200000,
    tax_amount: 4000,
    net_amount: 193000,
    tax_mapping_status: 'mapped',
    fee_rule_name_snapshot: 'VA BCA Scalev',
    fee_type_snapshot: 'flat',
    fee_value_snapshot: 4000,
    source_created_at: '2025-01-29T20:28:08Z',
    source_updated_at: '2025-01-29T20:30:14Z',
    created_at: '2025-01-29T20:28:10Z',
    paid_at: '2025-01-29T20:30:14Z',
    updated_at: '2025-01-29T20:30:14Z',
    ...overrides,
  }
}

describe('OrderDetailDrawer: badge Platform (A111)', () => {
  it('menampilkan badge Scalev dan link bayar untuk order Scalev', () => {
    render(
      <ToastProvider>
        <OrderDetailDrawer order={makeOrder()} onClose={() => undefined} />
      </ToastProvider>,
    )
    expect(screen.getByText('Platform')).toBeDefined()
    expect(screen.getByText('Scalev')).toBeDefined()
    expect(screen.getByText('https://pay.scalev.id/inv/abc')).toBeDefined()
  })

  it('menampilkan badge OrderOnline untuk order OrderOnline default', () => {
    render(
      <ToastProvider>
        <OrderDetailDrawer
          order={makeOrder({ order_id: 'MTIX-281343516', provider: 'orderonline', payment_link_url: null })}
          onClose={() => undefined}
        />
      </ToastProvider>,
    )
    expect(screen.getByText('OrderOnline')).toBeDefined()
  })

  it('menampilkan badge OTS untuk order sumber OTS', () => {
    render(
      <ToastProvider>
        <OrderDetailDrawer
          order={makeOrder({ order_id: 'OTS-1001', source: 'ots', provider: 'ots', payment_link_url: null })}
          onClose={() => undefined}
        />
      </ToastProvider>,
    )
    expect(screen.getByText('OTS')).toBeDefined()
  })
})
