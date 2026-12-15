import { describe, expect, it } from 'vitest'
import {
  buildParticipantTicketUrl,
  formatEventDateId,
  formatEventTimeWib,
  isWithinWibQuietHours,
  normalizeCustomerWaPhone,
  renderCustomerWaTemplate,
  validateCustomerWaTemplate,
} from '../src/domain/customer-wa'

describe('customer-wa domain (A113)', () => {
  it('validates known placeholders and rejects typos or stray braces', () => {
    const valid = validateCustomerWaTemplate(
      'Halo {nama}, order {order_id} untuk {produk} ({jenis}) di {kota} pada {tanggal_acara} {jam_acara}. Tiket: {link_tiket}',
    )
    expect(valid.ok).toBe(true)

    const unknown = validateCustomerWaTemplate('Halo {nama}, cek {link_palsu}')
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.unknown).toEqual(['link_palsu'])

    const stray = validateCustomerWaTemplate('Halo {nama, ini salah')
    expect(stray.ok).toBe(false)
  })

  it('renders placeholders cleanly and leaves missing values empty', () => {
    const rendered = renderCustomerWaTemplate(
      'Halo {nama}, Batch {batch} Sesi {sesi} ({kota}). Bayar: {link_bayar} Tiket: {link_tiket}',
      {
        nama: 'Budi',
        batch: '60',
        sesi: 'S1',
        kota: 'Tegal',
        link_bayar: 'https://pay.scalev.id/123',
        link_tiket: null,
      },
    )
    expect(rendered).toBe('Halo Budi, Batch 60 Sesi S1 (Tegal). Bayar: https://pay.scalev.id/123 Tiket: ')
  })

  it('builds participant ticket URL with store prefix and skips OTS', () => {
    expect(buildParticipantTicketUrl('SCV-283818331', 'https://app.dvflow.id')).toBe(
      'https://app.dvflow.id/access/SCV/283818331',
    )
    expect(buildParticipantTicketUrl('LEGACY99', 'https://app.dvflow.id/')).toBe(
      'https://app.dvflow.id/access/LEGACY99',
    )
    expect(buildParticipantTicketUrl('OTS-101', 'https://app.dvflow.id', 'ots')).toBe('')
  })

  it('detects WIB quiet hours (outside 08:00-19:59 WIB)', () => {
    // 00:30 UTC = 07:30 WIB -> quiet
    expect(isWithinWibQuietHours(new Date('2026-12-15T00:30:00Z'))).toBe(true)
    // 01:00 UTC = 08:00 WIB -> active
    expect(isWithinWibQuietHours(new Date('2026-12-15T01:00:00Z'))).toBe(false)
    // 12:59 UTC = 19:59 WIB -> active
    expect(isWithinWibQuietHours(new Date('2026-12-15T12:59:00Z'))).toBe(false)
    // 13:00 UTC = 20:00 WIB -> quiet
    expect(isWithinWibQuietHours(new Date('2026-12-15T13:00:00Z'))).toBe(true)
  })

  it('normalizes Indonesian phones and formats event date/time', () => {
    expect(normalizeCustomerWaPhone('0812-3456-7890')).toBe('6281234567890')
    expect(normalizeCustomerWaPhone('+62 812 3456 7890')).toBe('6281234567890')
    expect(normalizeCustomerWaPhone('invalid')).toBeNull()
    expect(formatEventDateId('2026-12-20')).toBe('20 Des 2026')
    expect(formatEventTimeWib('09:30:00')).toBe('09:30 WIB')
  })
})
