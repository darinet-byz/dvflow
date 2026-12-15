# Panduan Teknis & Spesifikasi Alur Integrasi Order: Event Organizing App × Scalev API v3

Dokumen ini merupakan panduan arsitektur dan spesifikasi integrasi teknis lengkap untuk menghubungkan **Aplikasi Event Organizing** dengan **Scalev API v3**. Dokumen ini dirancang khusus untuk tim pengembang (*software engineers*) dan agen integrasi guna mengimplementasikan otomatisasi pembuatan produk, alur *Direct Headless Checkout* multi-domain, pelacakan *Meta Conversions API (CAPI)*, hingga sinkronisasi status presensi peserta berbasis *Webhooks* secara aman dan presisi.

---

## 1. Ringkasan Arsitektur & Pembagian Peran Sistem

Dalam integrasi ini, kedua sistem memiliki batasan tanggung jawab (*responsibility boundary*) yang jelas untuk menjamin keandalan data dan efisiensi operasional:

* **Aplikasi Event Organizing (Master System)**:
  * Mengelola data utama acara: Jadwal, Sesi, Batch, Kuota, Lokasi/Zoom, dan Alokasi Advertiser.
  * Memicu pembuatan katalog produk dan varian digital di Scalev secara otomatis via API backend.
  * Menyimpan pemetaan (*mapping*) antara `variant_unique_id` Scalev dengan entitas internal aplikasi.
  * Menerima *Webhook* dari Scalev untuk memverifikasi pembayaran dan menerbitkan hak presensi/tiket peserta.
  * Menghitung estimasi *Platform Fee* internal untuk laporan pendapatan bersih toko.

* **Scalev (Headless Commerce & Payment Engine)**:
  * Mengelola katalog produk digital dan varian dinamis.
  * Memproses transaksi *checkout* publik via Storefront API v3 tanpa memerlukan pembuatan halaman checkout manual (0 CO Page di Scalev).
  * Menyediakan gateway pembayaran lengkap (PayLink, Virtual Account, QRIS, E-Wallet).
  * Melakukan pengiriman ulang (*relay*) event pelacakan iklan CAPI Meta ke server periklanan.
  * Mengirimkan notifikasi event *Webhook* terenkripsi (HMAC-SHA256) ke backend Aplikasi Event.

---

## 2. Otomatisasi Katalog: Pembuatan Produk & Varian Multi-Advertiser

Untuk menangani 1 jadwal sesi acara yang diiklankan oleh beberapa *advertiser* sekaligus (misalnya 1 sesi diiklankan oleh 3 *advertiser*), sistem backend Anda membuat **1 Produk Utama** yang berisi **3 Varian Digital**. Setiap varian mewakili alokasi unik untuk masing-masing *advertiser*.

### A. Endpoint & Autentikasi Server-to-Server
* **Endpoint**: `POST /v3/stores/{store_id}/products`
* **Header Autentikasi**: `Authorization: Bearer sk_...` (Menggunakan Business Secret API Key).
* **Aturan Penamaan**: Nama produk, nama varian, dan harga ditentukan 100% oleh payload JSON aplikasi Anda.

### B. Contoh Payload Pembuatan Produk Multi-Advertiser
```json
{
  "name": "Webinar Digital Marketing - Sesi 1 (Batch 2)",
  "product_type": "digital",
  "variants": [
    {
      "fullname": "Tiket Adv Alpha",
      "price": 150000,
      "sku": "EVT-B2-S1-ADV-ALPHA"
    },
    {
      "fullname": "Tiket Adv Beta",
      "price": 150000,
      "sku": "EVT-B2-S1-ADV-BETA"
    },
    {
      "fullname": "Tiket Adv Gamma",
      "price": 150000,
      "sku": "EVT-B2-S1-ADV-GAMMA"
    }
  ]
}
```

### C. Penyimpanan Pemetaan (Mapping Table)
API Scalev mengembalikan objek JSON yang berisi pengenal unik untuk setiap varian (`variant_unique_id`, contoh: `"variant_qnUEhjhOSjcUda8xpktbiH1F"`). Backend aplikasi Anda menyimpan relasi ini ke database internal:

| Field Internal Apps | Nilai Contoh | Scalev Mapping |
| :--- | :--- | :--- |
| **Event ID** | EVT-DM-2026 | - |
| **Sesi / Batch** | Sesi 1 / Batch 2 | Product Name: *"Webinar Digital Marketing - Sesi 1"* |
| **Advertiser A** | ADV-ALPHA | `variant_unique_id`: `"variant_ALPHA_123"` |
| **Advertiser B** | ADV-BETA | `variant_unique_id`: `"variant_BETA_456"` |
| **Advertiser C** | ADV-GAMMA | `variant_unique_id`: `"variant_GAMMA_789"` |

---

## 3. Direct Headless Checkout & Multi-Domain Setup

Sistem ini mendukung penggunaan **2 hingga 4 domain yang berbeda** di bawah 1 akun bisnis Scalev tanpa harus memindahkan DNS atau Name Server dari hosting/CMS Anda (Cloudflare, WordPress, Berdu, Hostinger).

### A. Konfigurasi Keamanan CORS (Allowed Origins)
Agar browser pengunjung di ke-4 domain dapat memanggil API Scalev tanpa terhalang keamanan CORS:
1. Buka dashboard Scalev pada menu **Settings > Storefront API > Allowed Origins**.
2. Tambahkan seluruh domain yang digunakan (misalnya domain LP advertiser masing-masing).

### B. Form Checkout Native di LP Browser
Setiap Landing Page (LP) menyediakan form pemesanan langsung di domainnya sendiri. Saat pembeli menekan tombol submit, JavaScript di browser memanggil endpoint publik Scalev:

* **Endpoint Checkout**: `POST /v3/stores/{store_id}/public/checkout`
* **Header**:
  * `X-Scalev-Storefront-Api-Key: sfpk_...` (Publishable Key)
  * `Content-Type: application/json`

### C. Contoh Payload Form Checkout Publik
```json
{
  "customer_name": "Budi Santoso",
  "customer_email": "budi@example.com",
  "customer_phone": "6281234567890",
  "items": [
    {
      "type": "variant",
      "variant_id": "variant_ALPHA_123",
      "quantity": 1
    }
  ],
  "payment_method": "payment_link"
}
```

### D. Penanganan Respon & Navigasi PayLink
Respon API checkout mengembalikan atribut `redirect_url`. Frontend LP Anda mengarahkan browser pembeli secara langsung ke URL tersebut.

---

## 4. Pelacakan Meta CAPI Cross-Domain & Deduplikasi Event ID

Saat Landing Page di-host di domain Anda sendiri dan checkout diproses via Scalev, pelacakan *Conversions API (CAPI)* Meta dikelola menggunakan skema *browser-server relay* agar tidak terjadi kebocoran atribusi antar-domain.

### A. Penangkapan Parameter Atribusi Iklan
Saat pengunjung pertama kali mendarat di LP, skrip browser menangkap URL parameter dan menyimpannya ke cookie lokal:

| Parameter URL | Cookie Browser | Masa Simpan | Kegunaan |
| :--- | :--- | :--- | :--- |
| `fbclid` | `_fbc` | 90 Hari | Meta Click Identifier |
| *(Auto-generated)* | `_fbp` | 90 Hari | Meta Browser Identifier |
| `ttclid` | `_ttclid` | 7 Hari | TikTok Click Identifier |

### B. Endpoint Relay CAPI Scalev
* **Endpoint Server Relay**: `POST /v3/stores/{store_id}/public/analytics/meta/events`
* **Header**: `X-Scalev-Storefront-Api-Key: sfpk_...`

### C. Skema Deduplikasi Event ID
Meta memerlukan `event_id` yang identik antara pemicuan Pixel Browser (`fbq`) dan relay server CAPI Scalev agar transaksi tidak terhitung ganda (*deduplicated*).

### D. Pengaturan Traffic Permissions (Meta Allow List)
Di dashboard Meta Events Manager:
1. Buka **Events Manager > Settings > Traffic Permissions**.
2. Tambahkan seluruh domain LP Anda ke dalam **Allow List**. Ini memastikan Meta menerima event CAPI yang memiliki `event_source_url` dari domain-domain tersebut.

---

## 5. Pemrosesan & Verifikasi Webhook Presensi Peserta

Scalev mengirimkan notifikasi *Webhook* real-time ke server backend Anda setiap kali terjadi aktivitas transaksi.

### A. Konfigurasi Webhook di Scalev
* **Lokasi Pengaturan**: Menu **Settings > Developers > Webhooks** di dashboard Scalev.
* **Event Utama yang Dipilih**:
  1. `order.created`: Dipemicu saat pembeli menyelesaikan form checkout.
  2. `payment.received`: Dipemicu saat status pembayaran menjadi lunas (`paid` atau `settled`).

### B. Keamanan & Verifikasi Tanda Tangan HMAC-SHA256
Setiap request webhook dari Scalev menyertakan header `X-Scalev-Hmac-Sha256`. Server backend Anda memverifikasi tanda tangan HMAC-SHA256 ini menggunakan *Signing Secret* toko sebelum memproses payload data.

### C. Alur Parsing Webhook Dua Tahap (Two-Stage Processing)

1. **Tahap 1: Receiving `order.created`**
   * Payload membawa objek `data.orderlines` yang berisi `variant_unique_id`.
   * Parser mencocokkan `variant_unique_id` dengan database internal untuk menentukan: **Produk, Sesi, Batch, Kota/Zoom, dan Advertiser**.
   * Simpan record tiket peserta ke database dengan status `PENDING`.

2. **Tahap 2: Receiving `payment.received`**
   * Event ini dipemicu saat pembayaran sah (`paid` / `settled`). Payload membawa `data.id` (Order UUID) dan `payment_method`, tetapi *tidak membawa orderlines*.
   * Parser mencocokkan `data.id` dengan record `PENDING` yang sudah tersimpan pada Tahap 1, lalu memperbarui status menjadi `PAID` / `ACTIVE`.

---

## 6. Struktur Finansial & Kalkulasi Potongan E-Payment vs Platform Fee

Scalev menyediakan transparansi rincian biaya pada payload webhook:

### A. Rincian Variabel Biaya di Webhook Scalev
* **`gross_revenue`**: Total nominal pembayaran kotor yang dibayar oleh pembeli (`product_price` + `shipping_cost` + `other_income` + `service_fee` - diskon).
* **`service_fee`**: Biaya layanan e-payment yang ditagihkan kepada pembeli (*customer-facing fee*). Nilai ini dihitung otomatis oleh server Scalev.
* **`payment_fee`**: Potongan MDR/transaksi internal dari pihak *payment gateway*.
* **`other_income`**: Biaya penanganan/admin toko yang dikonfigurasi pada toko.

### B. Kalkulasi Platform Fee di Aplikasi Anda
Variabel `platform_fee` (potongan komisi platform Scalev, misalnya 1% atau 5% tergantung paket langganan) disimpan sebagai variabel konfigurasi internal di backend aplikasi Anda.

**Rumus Kalkulasi Omset Bersih di Database Apps Anda:**
* `Platform Fee = product_price * CONFIG_PLATFORM_FEE_RATE`
* `Estimasi Net Settlement = gross_revenue - service_fee - payment_fee - Platform Fee`

---

## 7. Tabel Referensi Variabel Kanonikal Payment Method

Berikut adalah daftar nilai kanonikal (*canonical string values*) untuk field `payment_method` yang dikirimkan oleh API dan Webhook Scalev:

| Kategori | Nama Metode Pembayaran | Kode Kanonikal (`payment_method`) |
| :--- | :--- | :--- |
| **Virtual Account** | BCA Virtual Account | `va_bca` |
| | BNI Virtual Account | `va_bni` |
| | BRI Virtual Account | `va_bri` |
| | Mandiri Virtual Account | `va_mandiri` |
| | Permata Virtual Account | `va_permata` |
| | CIMB Niaga Virtual Account | `va_cimb` |
| | BSI Virtual Account | `va_bsi` |
| | Maybank Virtual Account | `va_maybank` |
| | Bank Neo Commerce (BNC) | `va_bnc` |
| | Danamon Virtual Account | `va_danamon` |
| **QRIS & E-Wallet** | QRIS (Semua Aplikasi) | `qris` |
| | GoPay | `gopay` |
| | OVO | `ovo` |
| | DANA | `dana` |
| | ShopeePay | `shopeepay` |
| | LinkAja | `linkaja` |
| **Lainnya / Generic** | Deferred PayLink Page | `payment_link` |
| | OTC / Alfamart | `alfamart` |
| | Credit / Debit Card | `card` |
| | Transfer Bank Manual | `bank_transfer` |
| | Cash on Delivery | `cod` |

---

## 8. Checklist Implementasi Tim Developer

Gunakan checklist ini untuk menguji dan memverifikasi integrasi sebelum sistem dijalankan secara live:

- [ ] **Pendaftaran Allowed Origins**: Daftarkan seluruh URL domain LP di menu **Settings > Storefront API > Allowed Origins** Scalev.
- [ ] **Modul Pembuatan Produk API**: Buat fungsi backend untuk memanggil `POST /v3/stores/{store_id}/products` yang menghasilkan `variant_unique_id` unik untuk setiap advertiser per sesi event.
- [ ] **Tabel Database Pemetaan**: Pastikan database aplikasi Anda memiliki kolom pencatat `variant_unique_id`, `advertiser_id`, `session_id`, `batch_id`, dan `scalev_order_id`.
- [ ] **Form Submit & PayLink Redirection**: Pasang skrip JS checkout publik di browser LP yang menangkap respon `redirect_url` dari API `POST /v3/stores/{store_id}/public/checkout`.
- [ ] **Meta CAPI & Deduplikasi Event ID**: Pastikan `event_id` yang sama dikirimkan ke Meta Pixel Browser (`fbq`) dan endpoint relay Scalev (`POST /v3/stores/{store_id}/public/analytics/meta/events`), serta domain telah masuk dalam Allow List Meta Events Manager.
- [ ] **Receiver Webhook Terverifikasi**: Buat endpoint HTTPS webhook di backend aplikasi Anda yang melakukan validasi HMAC-SHA256 via header `X-Scalev-Hmac-Sha256` menggunakan Signing Secret.
- [ ] **Pengolahan Webhook Dua Tahap**: Simpan rincian item dari `order.created` terlebih dahulu, lalu aktifkan presensi/tiket peserta saat event `payment.received` masuk.
- [ ] **Kalkulasi Finansial Internal**: Atur konfigurasi variabel `SCALEV_PLATFORM_FEE_RATE` di backend aplikasi Anda untuk menghitung omset bersih akhir secara otomatis.
