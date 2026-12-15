import { describe, expect, it } from 'vitest'
import { KNOWN_PAYMENT_IDENTIFIERS, SCALEV_PAYMENT_CHANNELS, isKnownScalevPaymentMethod } from '@dvflow/shared'
import { adaptScalevWebhook } from '../src/scalev/webhook-adapter'

describe('SCALEV_PAYMENT_CHANNELS & KNOWN_PAYMENT_IDENTIFIERS (A111)', () => {
  it('mendaftarkan 21 kode kanonikal Scalev tanpa duplikat kode di KNOWN_PAYMENT_IDENTIFIERS', () => {
    expect(SCALEV_PAYMENT_CHANNELS).toHaveLength(21)
    for (const code of ['va_bca', 'va_bni', 'va_bri', 'va_mandiri', 'va_permata', 'va_cimb', 'va_bsi', 'va_maybank', 'va_bnc', 'va_danamon', 'qris', 'gopay', 'ovo', 'dana', 'shopeepay', 'linkaja', 'payment_link', 'alfamart', 'card', 'bank_transfer', 'cod']) {
      expect(isKnownScalevPaymentMethod(code)).toBe(true)
    }
    const allCodes = KNOWN_PAYMENT_IDENTIFIERS.map((item) => item.code)
    expect(new Set(allCodes).size).toBe(allCodes.length)
    expect(allCodes).toEqual(expect.arrayContaining(['bank_transfer', 'bca_va', 'va_bca', 'qris', 'card', 'cod']))
  })
})

describe('adaptScalevWebhook (A111)', () => {
  it('mengakui business.test_event langsung', () => {
    const out = adaptScalevWebhook({ event: 'business.test_event', unique_id: 'evt-test-1', data: {} })
    expect(out).toEqual({ ok: true, kind: 'test_event', eventName: 'business.test_event', uniqueId: 'evt-test-1' })
  })

  it('memetakan order.created beserta orderlines, customer, biaya, dan kandidat produk', () => {
    const out = adaptScalevWebhook({
      event: 'order.created',
      unique_id: 'evt-created-1',
      data: {
        id: '01948092-9b80-7f91-b23d-1a8686278331',
        order_id: '250130JQHFZG',
        secret_slug: 'WjCc_slug',
        status: 'pending',
        payment_status: 'unpaid',
        payment_method: 'bank_transfer',
        gross_revenue: '168724.00',
        product_price: '150000.00',
        service_fee: '2500.00',
        payment_fee: '4000.00',
        other_income: '1000.00',
        payment_link: 'https://pay.scalev.id/inv/abc',
        destination_address: {
          name: 'Budi Santoso',
          phone: '628112345678',
          email: 'budi@example.com',
        },
        orderlines: [
          {
            quantity: 2,
            product_name: 'Master Tiktok Batch 60',
            variant_unique_id: 'variant_Wifko5BIJbnQoo9LPAiJ63Kv',
            variant_sku: 'MTIX01SO60 - S1 - Tegal',
          },
        ],
        created_at: '2025-01-29T20:28:08Z',
      },
    })

    expect(out.ok).toBe(true)
    if (!out.ok || out.kind !== 'order_event') throw new Error('expected order_event')
    expect(out.warnings).toEqual([])
    expect(out.value).toMatchObject({
      eventName: 'order.created',
      eventUniqueId: 'evt-created-1',
      scalevOrderUuid: '01948092-9b80-7f91-b23d-1a8686278331',
      rawOrderId: '250130JQHFZG',
      secretSlug: 'WjCc_slug',
      customerName: 'Budi Santoso',
      phone: '628112345678',
      email: 'budi@example.com',
      variantUniqueId: 'variant_Wifko5BIJbnQoo9LPAiJ63Kv',
      productRawCandidates: ['MTIX01SO60 - S1 - Tegal', 'Master Tiktok Batch 60'],
      rawStatus: 'pending',
      appStatus: 'Pending',
      paymentMethod: 'bank_transfer',
      paymentIdentifier: 'bank_transfer',
      paymentLinkUrl: 'https://pay.scalev.id/inv/abc',
      grossAmount: 168724,
      productPrice: 150000,
      serviceFee: 2500,
      paymentFee: 4000,
      otherIncome: 1000,
      quantity: 2,
      sourceCreatedAt: '2025-01-29T20:28:08Z',
    })
  })

  it('memetakan payment.received tanpa orderlines & tanpa gross_revenue menjadi Paid', () => {
    const out = adaptScalevWebhook({
      event: 'payment.received',
      unique_id: 'evt-paid-1',
      data: {
        id: '01948092-9b80-7f91-b23d-1a8686278331',
        order_id: '250130JQHFZG',
        payment_status: 'paid',
        payment_method: 'va_bca',
        paid_time: '2025-01-29T20:30:14Z',
        financial_entity: { code: 'bca', name: 'Bank Central Asia' },
      },
    })

    expect(out.ok).toBe(true)
    if (!out.ok || out.kind !== 'order_event') throw new Error('expected order_event')
    expect(out.value).toMatchObject({
      eventName: 'payment.received',
      scalevOrderUuid: '01948092-9b80-7f91-b23d-1a8686278331',
      rawOrderId: '250130JQHFZG',
      rawStatus: 'paid',
      appStatus: 'Paid',
      paymentMethod: 'va_bca',
      paymentProvider: 'Bank Central Asia',
      paymentIdentifier: 'va_bca',
      productRawCandidates: [],
      grossAmount: null,
      paidAt: '2025-01-29T20:30:14Z',
    })
  })

  it('memetakan order.status_changed canceled → Cancelled dan menolak status tak dikenal', () => {
    const canceled = adaptScalevWebhook({
      event: 'order.status_changed',
      unique_id: 'evt-cancel-1',
      data: { id: 'uuid-1', order_id: 'ORD1', status: 'canceled' },
    })
    expect(canceled.ok).toBe(true)
    if (!canceled.ok || canceled.kind !== 'order_event') throw new Error('expected order_event')
    expect(canceled.value.appStatus).toBe('Cancelled')

    const unknown = adaptScalevWebhook({
      event: 'order.status_changed',
      unique_id: 'evt-weird-1',
      data: { id: 'uuid-1', order_id: 'ORD1', status: 'partially_refunded_weird' },
    })
    expect(unknown).toMatchObject({ ok: false, kind: 'unsupported_status', rawStatus: 'partially_refunded_weird' })
  })

  it('multi orderlines tidak ditebak: productRawCandidates kosong + warning multi_orderline_undetermined', () => {
    const out = adaptScalevWebhook({
      event: 'order.created',
      data: {
        id: 'uuid-2',
        order_id: 'ORD2',
        status: 'pending',
        gross_revenue: 300000,
        orderlines: [
          { quantity: 1, variant_unique_id: 'v1', variant_sku: 'A' },
          { quantity: 2, variant_unique_id: 'v2', variant_sku: 'B' },
        ],
      },
    })
    expect(out.ok).toBe(true)
    if (!out.ok || out.kind !== 'order_event') throw new Error('expected order_event')
    expect(out.warnings).toContain('multi_orderline_undetermined')
    expect(out.value.productRawCandidates).toEqual([])
    expect(out.value.variantUniqueId).toBeNull()
    expect(out.value.quantity).toBe(3)
  })

  it('menolak payment_link non-HTTPS dan mengabaikan event non-inti secara aman', () => {
    const insecureLink = adaptScalevWebhook({
      event: 'order.created',
      data: {
        id: 'uuid-3',
        order_id: 'ORD3',
        status: 'pending',
        gross_revenue: 100000,
        payment_link: 'javascript:alert(1)',
      },
    })
    expect(insecureLink.ok).toBe(true)
    if (!insecureLink.ok || insecureLink.kind !== 'order_event') throw new Error('expected order_event')
    expect(insecureLink.value.paymentLinkUrl).toBeNull()

    const ignored = adaptScalevWebhook({
      event: 'checkout_intent.abandoned',
      unique_id: 'evt-abandoned-1',
      data: { id: 'cip_123' },
    })
    expect(ignored).toMatchObject({ ok: true, kind: 'ignored', eventName: 'checkout_intent.abandoned' })
  })
})
