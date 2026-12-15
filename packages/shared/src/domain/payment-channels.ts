/**
 * Metode bayar OrderOnline (informasi provider 15 Okt 2026, AMENDMENTS VA-1/A16)
 * & Scalev (A111, 21 kode kanonikal `payment_method`).
 *
 * OrderOnline:
 *   - Bank transfer: `payment.method = "bank_transfer"`.
 *   - E-payment: `payment.method = "instant"` dan kode channel di `payment.channels`.
 * Scalev:
 *   - Mengirim kode kanonikal langsung pada `data.payment_method` (mis. `va_bca`, `qris`, `gopay`).
 *
 * Kode-kode ini adalah identifier yang dicocokkan persis dengan rule Konfigurasi Tax.
 */
export const BANK_TRANSFER_METHOD = 'bank_transfer'
export const INSTANT_METHOD = 'instant'

export const ORDERONLINE_PAYMENT_CHANNELS = [
  { code: 'bca_va', label: 'VA BCA' },
  { code: 'bri_va', label: 'VA BRI' },
  { code: 'bni_va', label: 'VA BNI' },
  { code: 'bsi_va', label: 'VA BSI' },
  { code: 'permata_va', label: 'VA Permata' },
  { code: 'echannel', label: 'VA Mandiri' },
  { code: 'gopay', label: 'GoPay' },
  { code: 'ovo', label: 'OVO' },
  { code: 'dana', label: 'DANA' },
  { code: 'shopeepay', label: 'ShopeePay' },
  { code: 'alfamart', label: 'Alfamart' },
  { code: 'credit_card', label: 'Kartu Kredit' },
] as const

/** 21 kode kanonikal `payment_method` dari API & Webhook Scalev (A111). */
export const SCALEV_PAYMENT_CHANNELS = [
  { code: 'va_bca', label: 'Scalev · VA BCA' },
  { code: 'va_bni', label: 'Scalev · VA BNI' },
  { code: 'va_bri', label: 'Scalev · VA BRI' },
  { code: 'va_mandiri', label: 'Scalev · VA Mandiri' },
  { code: 'va_permata', label: 'Scalev · VA Permata' },
  { code: 'va_cimb', label: 'Scalev · VA CIMB Niaga' },
  { code: 'va_bsi', label: 'Scalev · VA BSI' },
  { code: 'va_maybank', label: 'Scalev · VA Maybank' },
  { code: 'va_bnc', label: 'Scalev · VA BNC' },
  { code: 'va_danamon', label: 'Scalev · VA Danamon' },
  { code: 'qris', label: 'QRIS' },
  { code: 'gopay', label: 'GoPay' },
  { code: 'ovo', label: 'OVO' },
  { code: 'dana', label: 'DANA' },
  { code: 'shopeepay', label: 'ShopeePay' },
  { code: 'linkaja', label: 'LinkAja' },
  { code: 'payment_link', label: 'Scalev · Payment Link' },
  { code: 'alfamart', label: 'Alfamart' },
  { code: 'card', label: 'Scalev · Kartu Kredit/Debit' },
  { code: 'bank_transfer', label: 'Bank Transfer' },
  { code: 'cod', label: 'Cash on Delivery (COD)' },
] as const

const BASE_IDENTIFIERS: ReadonlyArray<{ readonly code: string; readonly label: string }> = [
  { code: BANK_TRANSFER_METHOD, label: 'Bank Transfer' },
  ...ORDERONLINE_PAYMENT_CHANNELS,
  { code: INSTANT_METHOD, label: 'E-payment (channel tidak terbaca)' },
]

const BASE_CODES = new Set(BASE_IDENTIFIERS.map((item) => item.code))

/** Semua identifier yang dikenal (OrderOnline + Scalev tanpa duplikat kode). */
export const KNOWN_PAYMENT_IDENTIFIERS: ReadonlyArray<{ readonly code: string; readonly label: string }> = [
  ...BASE_IDENTIFIERS,
  ...SCALEV_PAYMENT_CHANNELS.filter((item) => !BASE_CODES.has(item.code)),
]

const CHANNEL_CODES: ReadonlySet<string> = new Set(ORDERONLINE_PAYMENT_CHANNELS.map((c) => c.code))
const SCALEV_CHANNEL_CODES: ReadonlySet<string> = new Set(SCALEV_PAYMENT_CHANNELS.map((c) => c.code))

export function isKnownPaymentChannel(value: string): boolean {
  return CHANNEL_CODES.has(value.trim().toLowerCase())
}

export function isKnownScalevPaymentMethod(value: string): boolean {
  return SCALEV_CHANNEL_CODES.has(value.trim().toLowerCase())
}
