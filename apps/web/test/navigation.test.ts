import { describe, expect, it } from 'vitest'
import { flattenNavigation, NAV_SECTIONS } from '../src/layout/navigation'

/**
 * Sidebar dipaku oleh dokumen (CLAUDE.md §5, 05 §K02, AMENDMENTS).
 *
 * Test ini menyalin daftarnya dari dokumen, bukan dari kode. Gunanya: setiap
 * penambahan menu "yang kelihatannya membantu" akan gagal di sini, bukan lolos
 * diam-diam ke produksi.
 */
describe('sidebar MVP (CLAUDE.md §5)', () => {
  it('K02: nama, urutan, dan pengelompokan menu persis seperti dokumen (A103 Opsi 2)', () => {
    // A38/A103: dikelompokkan per alur kerja (5 grup accordion + Dashboard pinned);
    // Profil & Logout dipindah ke popover kartu profil di footer sidebar.
    expect(NAV_SECTIONS.map((section) => section.title)).toEqual([
      undefined,
      'Order & Transaksi',
      'Operasional Acara',
      'Iklan & Laporan',
      'Pengaturan Bisnis',
      'Tim & Integrasi',
    ])

    expect(flattenNavigation().map((item) => item.label)).toEqual([
      'Dashboard',
      'Order',
      'OTS',
      'Order Refund',
      'Order Unmapped',
      'Template Follow Up',
      'Kalender',
      'Scan QR',
      'Presensi Acara',
      'Report Spend Iklan',
      'Performa / Analitik',
      'Report Tax',
      'Product Name Generator',
      'Status & Penugasan',
      'Konfigurasi Produk',
      'Zoom & Tiket',
      'Konfigurasi Tax',
      'Tim',
      'Konfigurasi Role',
      'API & Webhook',
      'WA Bot & Citta AI',
      'Reset Data',
    ])
  })

  it('A47: semua seksi berjudul bisa dilipat; Dashboard tetap langsung terlihat', () => {
    const dashboard = NAV_SECTIONS.find((section) => section.title === undefined)
    expect(dashboard?.collapsible).toBeUndefined()
    expect(NAV_SECTIONS.filter((section) => section.title !== undefined).every((section) => section.collapsible === true)).toBe(true)
  })

  it('setiap item punya path unik dan absolut', () => {
    const paths = flattenNavigation().map((item) => item.path)
    expect(new Set(paths).size).toBe(paths.length)
    for (const path of paths) expect(path.startsWith('/')).toBe(true)
  })

  it('menu yang dilarang MVP tidak ada (CLAUDE.md §5)', () => {
    const labels = flattenNavigation().map((item) => item.label.toLowerCase())
    const forbidden = [
      'user management',
      'notification',
      'notifikasi',
      'export',
      'audit',
      'chart',
      'grafik',
      'laporan kustom',
    ]

    for (const word of forbidden) {
      expect(labels.some((label) => label.includes(word))).toBe(false)
    }
  })
})
