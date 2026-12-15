import { describe, expect, it } from 'vitest'
import {
  buildCanonicalVariantCode,
  buildScalevDirectCheckoutSnippet,
  extractScalevVariantDimensions,
  type ProductConfigSet,
} from '../src'

const CONFIG: ProductConfigSet = {
  products: [
    { code: 'MTIX', name: 'Marketing AI X', active: true },
    { code: 'KLNR', name: 'Kuliner Masteri', active: false },
  ],
  advertisers: [
    { code: '01', name: 'Andi', active: true },
    { code: '02', name: 'Budi', active: true },
  ],
  eventTypes: [
    { code: 'SO', name: 'Seminar Offline', kind: 'seminar', active: true },
    { code: 'WO', name: 'Webinar Online', kind: 'webinar', active: true },
    { code: 'WS', name: 'Workshop', kind: 'seminar', active: true },
  ],
  sessions: [
    { code: 'S1', name: 'Sesi 1', active: true },
    { code: 'S2', name: 'Sesi 2', active: true },
  ],
}

describe('scalev-catalog domain (A112)', () => {
  it('buildCanonicalVariantCode menghasilkan Format 1 paling pendek & lulus round-trip parseProductRaw', () => {
    const result = buildCanonicalVariantCode(
      {
        productCode: 'MTIX',
        advertiserCode: '01',
        typeCode: 'SO',
        batch: '060',
        sessionCode: 'S1',
        city: 'Tegal',
      },
      CONFIG,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.variantCode).toBe('MTIX01SO60 - S1 - Tegal')
    expect(result.parsed.product_code).toBe('MTIX')
    expect(result.parsed.advertiser_code).toBe('01')
    expect(result.parsed.event_type_code).toBe('SO')
    expect(result.parsed.batch).toBe('60')
    expect(result.parsed.session).toBe('S1')
    expect(result.parsed.city).toBe('Tegal')
  })

  it('buildCanonicalVariantCode menolak kode produk/sesi yang tidak terdaftar (Hard Guard)', () => {
    const result = buildCanonicalVariantCode(
      {
        productCode: 'XXXX',
        advertiserCode: '01',
        typeCode: 'SO',
        batch: '60',
        sessionCode: 'S1',
        city: 'Tegal',
      },
      CONFIG,
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('UNKNOWN_CODE_COMBINATION')
  })

  it('extractScalevVariantDimensions membaca Format 1 dari SKU, Format 2 dari fullname, dan Format 3 dari nama produk manual', () => {
    const fromSku = extractScalevVariantDimensions(
      { sku: 'MTIX01SO60 - S1 - Tegal', fullname: 'Tiket Andi' },
      { name: 'Seminar Marketing AI X Tegal' },
      CONFIG,
    )
    expect(fromSku.ok).toBe(true)
    if (fromSku.ok) {
      expect(fromSku.matchedFrom).toBe('variant.sku')
      expect(fromSku.variantCode).toBe('MTIX01SO60 - S1 - Tegal')
    }

    const fromFormat2 = extractScalevVariantDimensions(
      { sku: 'SKU-MANUAL', fullname: '02 - WO15 - Marketing AI X - S2 - Zoom' },
      { name: 'Produk Mandiri Budi' },
      CONFIG,
    )
    expect(fromFormat2.ok).toBe(true)
    if (fromFormat2.ok) {
      expect(fromFormat2.matchedFrom).toBe('variant.fullname')
      expect(fromFormat2.variantCode).toBe('MTIX02WO15 - S2 - Zoom')
      expect(fromFormat2.parsed.advertiser_code).toBe('02')
    }

    const fromFormat3 = extractScalevVariantDimensions(
      { sku: '', fullname: 'Default Variant' },
      { name: 'Promo Spesial - Solo - S1 - KLNR01SO10' },
      CONFIG,
    )
    expect(fromFormat3.ok).toBe(true)
    if (fromFormat3.ok) {
      expect(fromFormat3.matchedFrom).toBe('product.name')
      expect(fromFormat3.variantCode).toBe('KLNR01SO10 - S1 - Solo')
    }
  })

  it('extractScalevVariantDimensions mengembalikan gagal untuk varian tidak sesuai format DVFlow', () => {
    const res = extractScalevVariantDimensions(
      { sku: 'RANDOM-123', fullname: 'Kaos Polos L' },
      { name: 'Produk Merch' },
      CONFIG,
    )
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.tried).toEqual(['RANDOM-123', 'Kaos Polos L', 'Produk Merch'])
    }
  })

  it('buildScalevDirectCheckoutSnippet menghasilkan HTML+JS aman dengan variant_unique_id dan fallback placeholder', () => {
    const snippet = buildScalevDirectCheckoutSnippet({
      storeId: 'store_abc123',
      storefrontApiKey: 'sfpk_live_demo',
      variantUniqueId: 'variant_xyz789',
      variantCode: 'MTIX01SO60 - S1 - Tegal',
      productTitle: 'Seminar <Marketing> & "AI"',
      price: 150000,
    })
    expect(snippet).toContain('https://api.scalev.com/v3/stores/store_abc123/public/checkout')
    expect(snippet).toContain('sfpk_live_demo')
    expect(snippet).toContain('variant_xyz789')
    expect(snippet).toContain('Seminar &lt;Marketing&gt; &amp; &quot;AI&quot;')
    expect(snippet).toContain('payment_link')

    const placeholderSnippet = buildScalevDirectCheckoutSnippet({
      storeId: null,
      storefrontApiKey: null,
      variantUniqueId: 'variant_xyz789',
      variantCode: 'MTIX01SO60 - S1 - Tegal',
      productTitle: 'Seminar',
      price: 0,
    })
    expect(placeholderSnippet).toContain('ISI_STORE_ID_SCALEV')
    expect(placeholderSnippet).toContain('ISI_STOREFRONT_API_KEY_SFPK')
  })
})
