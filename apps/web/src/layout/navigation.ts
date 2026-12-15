/** Sidebar: menu dikelompokkan per alur kerja atas permintaan pengguna (AMENDMENTS A10, A38, A103, A105). */
export type NavItem = {
  label: string
  path: string
  /** Ikon Lucide; belum dipasang (P8) — teks dulu agar tidak ada aset menganggur. */
  icon: string
  /** Kata kunci tambahan untuk pencarian menu global (mis. “tiket”, “laporan”). */
  keywords?: string[]
  /** A103: penanda aksi destruktif (mis. Reset Data) agar dipisah secara visual di sidebar. */
  danger?: boolean
}

export type NavSection = {
  /** Kosong = seksi tanpa judul (Dashboard di paling atas). */
  title?: string
  items: NavItem[]
}

export const OPERASIONAL_PATH = '/scan-qr'
export const DASHBOARD_PATH = '/'
export const LOGIN_PATH = '/login'

export const NAV_SECTIONS: NavSection[] = [
  // A38/A103: Dashboard berdiri sendiri di paling atas, tanpa judul seksi.
  {
    items: [
      { label: 'Dashboard', path: DASHBOARD_PATH, icon: 'layout-dashboard' },
    ],
  },
  {
    title: 'Order & Transaksi',
    items: [
      { label: 'Order', path: '/order', icon: 'receipt', keywords: ['pesanan', 'transaksi', 'order id'] },
      // A103: OTS dipindah ke grup Order & Transaksi.
      { label: 'OTS', path: '/ots', icon: 'clipboard-list', keywords: ['ots', 'bayar di lokasi', 'pendaftaran', 'registrasi', 'tiket'] },
      // A58: monitoring refund + pembatalan refund.
      { label: 'Order Refund', path: '/order-refund', icon: 'rotate-ccw', keywords: ['refund', 'pembatalan', 'uang kembali'] },
      { label: 'Order Unmapped', path: '/order-unmapped', icon: 'alert-circle', keywords: ['unmapped', 'tidak terpetakan', 'produk'] },
      { label: 'Follow Up WA', path: '/template-follow-up', icon: 'message-circle', keywords: ['follow up', 'fu', 'whatsapp', 'wa', 'template', 'pesan', 'otomasi', 'fonnte', 'antrean'] },
    ],
  },
  {
    title: 'Operasional Acara',
    items: [
      { label: 'Kalender', path: '/kalender', icon: 'calendar-days', keywords: ['kalender', 'jadwal', 'seminar', 'webinar', 'workshop', 'event', 'iklan', 'deadline', 'tayang'] },
      { label: 'Scan QR', path: OPERASIONAL_PATH, icon: 'scan-line', keywords: ['scan', 'kamera', 'checkin', 'tiket'] },
      { label: 'Presensi Acara', path: '/presensi', icon: 'user-check', keywords: ['kehadiran', 'hadir', 'peserta', 'seminar', 'webinar'] },
    ],
  },
  {
    title: 'Iklan & Laporan',
    items: [
      { label: 'Report Spend Iklan', path: '/report-spend', icon: 'megaphone', keywords: ['laporan', 'iklan', 'spend', 'biaya', 'budget'] },
      // A46: performa per pengiklan (track record + perbandingan).
      { label: 'Performa / Analitik', path: '/performa', icon: 'trending-up', keywords: ['laporan', 'analitik', 'pengiklan', 'roi'] },
      { label: 'Report Tax', path: '/report-tax', icon: 'file-text', keywords: ['laporan', 'pajak', 'tax', 'fee'] },
      { label: 'Product Name Generator', path: '/generator', icon: 'wand', keywords: ['generator', 'nama produk', 'kode produk'] },
      // A112: 1 menu baru untuk katalog produk/varian Scalev (2 Output + Sinkronisasi On-Demand).
      { label: 'Link & Produk Scalev', path: '/produk-scalev', icon: 'link', keywords: ['scalev', 'produk', 'varian', 'link', 'co page', 'embed', 'checkout', 'sinkronisasi'] },
      // A103: gabungan Status Produk & Status Pengiklan dalam satu halaman bertab.
      { label: 'Status & Penugasan', path: '/status', icon: 'package-check', keywords: ['status', 'status produk', 'status pengiklan', 'penugasan', 'advertiser', 'resign'] },
    ],
  },
  {
    title: 'Pengaturan Bisnis',
    items: [
      { label: 'Konfigurasi Produk', path: '/konfigurasi-produk', icon: 'package', keywords: ['produk', 'alias', 'kode'] },
      // A103: gabungan Konfigurasi Zoom & Konfigurasi Barcode / Tiket.
      { label: 'Zoom & Tiket', path: '/akses-peserta', icon: 'video', keywords: ['zoom', 'webinar', 'link', 'tiket', 'barcode', 'qr', 'seminar'] },
      { label: 'Konfigurasi Tax', path: '/konfigurasi-tax', icon: 'percent', keywords: ['pajak', 'fee', 'aturan'] },
    ],
  },
  {
    title: 'Tim & Integrasi',
    items: [
      { label: 'Tim', path: '/add-team', icon: 'users', keywords: ['add team', 'tim', 'anggota', 'user', 'akun', 'pengiklan', 'advertiser', 'kode pengiklan'] },
      { label: 'Konfigurasi Role', path: '/konfigurasi-role', icon: 'shield', keywords: ['role', 'hak akses', 'permission'] },
      { label: 'Integrasi & API', path: '/integrasi', icon: 'plug', keywords: ['api', 'webhook', 'integrasi', 'orderonline', 'scalev', 'fonnte', 'whatsapp'] },
      // Fitur 3.0 + A102: pengingat laporan iklan lewat grup WhatsApp (Fonnte) & WA Admin Citta AI.
      { label: 'WA Bot & Citta AI', path: '/wa-bot', icon: 'message-circle', keywords: ['whatsapp', 'wa', 'fonnte', 'pengingat', 'reminder', 'grup', 'citta', 'ai', 'bot'] },
      { label: 'Reset Data', path: '/reset-data', icon: 'trash-2', keywords: ['hapus', 'reset', 'bersihkan'], danger: true },
    ],
  },
]

/** Urutan label sebagaimana dipakai test dan dokumen. */
export function flattenNavigation(): NavItem[] {
  return NAV_SECTIONS.flatMap((section) => section.items)
}
