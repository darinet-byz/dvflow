# Panduan Integrasi OrderOnline.id untuk Aplikasi Custom (Vibe Coding)

Dokumen ini merupakan panduan arsitektur dan teknis komprehensif untuk mengintegrasikan aplikasi kustom yang dibangun menggunakan metode **vibe coding** (seperti Cursor, Windsurf, Bolt, atau Claude Code) dengan ekosistem **OrderOnline.id**.

---

## 1. Pendahuluan & Ringkasan Arsitektur Integrasi

OrderOnline.id menyediakan platform manajemen pesanan dan checkout e-commerce yang fleksibel. Dalam skenario pengembangan aplikasi modern berbasis *vibe coding*, integrasi dilakukan melalui dua saluran utama:

1. **Inbound / Polling & Action (Open API REST)**: Aplikasi custom melakukan request ke Open API OrderOnline untuk mengambil data profil, katalog produk, data wilayah/kecamatan (subdistrict), serta membuat pesanan baru (*create order*).
2. **Outbound / Event-Driven (Webhook Listener)**: OrderOnline mengirimkan pemberitahuan real-time via HTTP POST JSON ke endpoint listener aplikasi custom setiap kali terjadi perubahan status pesanan atau pembayaran.

---

## 2. Arsitektur Otentikasi & Pengelolaan Token

OrderOnline.id menerapkan mekanisme otentikasi dua tahap berbasis **Personal Access Token (PAT)** dan **JSON Web Token (JWT)**.

### 2.1 Skema Pertukaran Token
API REST OrderOnline (`/v1/*`) membutuhkan JWT access token aktif melalui rute otentikasi.

* **Endpoint Otentikasi**: `POST /v1/auth` (Base URL: `https://api.orderonline.id`)
* **Header Request**:
  * `Content-Type: application/json`
  * `Authorization: Bearer <PERSONAL_ACCESS_TOKEN>`
* **Response Success (200 OK)**:
```json
{
  "status": "success",
  "data": {
    "token": "<JWT_ACCESS_TOKEN>",
    "expires_in": 3600
  }
}
```

### 2.2 Strategi Pengelolaan Token pada Aplikasi Custom
1. **Penyimpanan Aman**: Simpan `PERSONAL_ACCESS_TOKEN` di environment variable (`.env`), bukan di dalam kode sumber.
2. **Caching JWT Access Token**: JWT token yang didapatkan dari `POST /v1/auth` hendaknya disimpan dalam memory cache (seperti Redis atau in-memory variable) beserta stempel waktu kedaluwarsanya (`expires_in`).
3. **Penanganan Auto-Refresh (401 Unauthorized)**: Jika request ke REST API mengembalikan status HTTP `401 Unauthorized`, aplikasi custom harus otomatis memicu re-otentikasi ke `POST /v1/auth` untuk memperbarui JWT token sebelum mengulang request (retry mechanism).

---

## 3. Spesifikasi Open API REST OrderOnline.id v1

Setiap request ke endpoint REST API wajib menyertakan header:
`Authorization: Bearer <JWT_ACCESS_TOKEN>`

### 3.1 Profile API
* **Get User Profile**: `GET /v1/profile`
  * Mengambil rincian akun pengguna, nama bisnis, email, dan konfigurasi toko.

### 3.2 Orders API
* **Get List of Orders**: `GET /v1/orders`
  * **Query Parameters**: `status` (unpaid, processing, confirmed, shipped, completed, canceled), `date_start`, `date_end`, `page`, `limit`.
* **Get Order Details**: `GET /v1/orders/{submission_id}`
  * Mengambil rincian data pesanan spesifik berdasarkan ID pengajuan (`submission_id`).
* **Create a New Order**: `POST /v1/orders`
  * **Payload Request Body**:
```json
{
  "product_id": "prod_12345",
  "variation_kode": "VAR-BLUE-L",
  "customer_name": "Pelanggan Contoh",
  "customer_phone": "081200000000",
  "customer_email": "pelanggan@example.com",
  "shipping_address": "Jl. Merdeka No. 45",
  "subdistrict_id": 1234,
  "payment_method": "bank_transfer",
  "courier_code": "jne",
  "qty": 1
}
```

### 3.3 Products API
* **Get List of Products**: `GET /v1/products`
  * Mengambil daftar seluruh produk beserta varian, stok, dan skema harga.
* **Get Product Details**: `GET /v1/products/{product_id}`
  * Mengambil informasi mendalam dari satu produk tertentu.

### 3.4 Subdistricts & Logistics API
* **Get List of Subdistricts**: `GET /v1/subdistricts`
  * Digunakan untuk autocomplete atau dropdown pencarian lokasi kecamatan pada form checkout kustom.
* **Get Subdistrict Details**: `GET /v1/subdistricts/{subdistrict_id}`
  * Menampilkan informasi wilayah dan perhitungan tarif ongkos kirim kurir real-time.

---

## 4. Arsitektur Webhook Listener & Handling Transisi Peristiwa

Webhook OrderOnline.id beroperasi secara *event-driven* asinkron melalui permintaan `HTTP POST JSON` saat terjadi perubahan status bisnis pesanan.

### 4.1 Pemicu Peristiwa (Event Triggers)
* `order.created`: Terjadi saat formulir checkout berhasil dikirimkan oleh pembeli.
* `payment.confirmed`: Terjadi ketika pembayaran terkonfirmasi (misal via mutasi bank Moota).
* `order.status_updated`: Terjadi saat status pesanan berubah menjadi *Processing*, *Confirmed*, *Shipped*, *Completed*, atau *Canceled*.
* `order.returned`: Terjadi saat ekspedisi menyatakan barang retur (*Return to Seller* / RTS), mencatat stempel waktu pada atribut `Returned at`.

### 4.2 Contoh Payload Webhook JSON
```json
{
  "event": "order.status_updated",
  "order_id": "ORD-987654",
  "submission_id": "sub_88321",
  "status": "processing",
  "customer": {
    "name": "Pelanggan Contoh",
    "phone": "081200000000",
    "email": "pelanggan@example.com"
  },
  "product": {
    "product_id": "prod_12345",
    "title": "Kemeja Casual",
    "variation_kode": "VAR-BLUE-L",
    "price": 150000,
    "qty": 1
  },
  "payment": {
    "method": "bank_transfer",
    "amount": 150000,
    "unique_code": 321,
    "status": "paid"
  },
  "logistics": {
    "courier": "jne",
    "waybill_number": "JNE123456789",
    "returned_at": null,
    "request_claim_date": null
  },
  "timestamp": "2026-12-06T15:30:00Z"
}
```

### 4.3 Praktik Terbaik Handling Webhook
1. **Immediate Acknowledgment (Async Processing)**: Kembangkan listener yang langsung mengembalikan HTTP Status `200 OK` atau `202 Accepted` dalam kurun waktu < 1 detik. Pemrosesan logika berat (seperti kirim email/WA atau sintesis AI) harus dimasukkan ke antrean (*queue worker* seperti BullMQ/Redis).
2. **Penanganan Idempotensi**: Gunakan kombinasi `order_id` + `event` + `timestamp` sebagai kunci idempotensi untuk mencegah pemrosesan ulang pesan yang sama akibat pengiriman ulang otomatis (*retry*).
3. **Verifikasi Keamanan**: Gunakan `Secret Token` pada header HTTP custom untuk memvalidasi bahwa payload benar-benar berasal dari server OrderOnline.id.

---

## 5. Ekosistem Integrasi Pihak Ketiga

| Platform | Metode Koneksi | Kredensial Utama | Fungsi Utama |
| :--- | :--- | :--- | :--- |
| **Moota V2** | REST API & Webhook | API Token, Secret Token | Rekonsiliasi otomatis mutasi bank transfer & auto-update status pembayaran. |
| **WatZap.id** | REST API & Gateway | API Key, Number Key | Broadcast WhatsApp otomatis, follow-up terjadwal, & validasi nomor WA (*WhatsApp Validator*). |
| **Meta CAPI** | Server-to-Server | Access Token CAPI, Pixel ID | Pelacakan event *Purchase* secara server-side berbasis perubahan status pesanan nyata. |
| **Cekat.ai** | Open API | Header `api_key` | Sinkronisasi data pesanan untuk bot layanan pelanggan berbasis AI. |
| **Mailketing** | Webhook / Embed Form | Webhook Catch URL | Penambahan kontak pembeli secara otomatis ke milis pemasaran email. |

---

## 6. Keamanan Sistem & Anti-Spam

OrderOnline.id memproteksi formulir dan API dari ancaman transaksi fiktif melalui:
1. **Google reCAPTCHA v3 (Invisible Captcha)**: Menilai *risk score* pembeli di latar belakang tanpa mengganggu alur checkout.
2. **Order Limit / Rate Limiting**: Membatasi frekuensi pemesanan berdasarkan IP Address dan Nomor Telepon.
3. **Character Length Validation**: Validasi batas minimal karakter nama dan alamat untuk memfilter entri data fiktif.

---

## 7. System Prompt untuk Agent Vibe Coding (Cursor / Windsurf)

Salin prompt berikut ke dalam file instruksi agent AI Anda:

```text
Anda adalah Expert Full-Stack Engineer yang bertugas mengintegrasikan aplikasi kustom ini dengan OrderOnline.id API v1 & Webhook.

PRINSIP INTEGRASI:
1. REST API Client:
   - Kelola otentikasi JWT via POST /v1/auth menggunakan Personal Access Token dari process.env.ORDERONLINE_PAT.
   - Cache JWT Access Token hingga mendekati waktu kedaluwarsa.
   - Tangani HTTP 401 Unauthorized dengan otomatis merefresh token dan melakukan retry request.
2. Webhook Listener:
   - Buat endpoint POST /api/webhooks/orderonline.
   - Validasi Secret Token pada Header HTTP custom.
   - Langsung respon HTTP 200 OK, lalu teruskan payload ke Async Queue Worker (BullMQ/Redis).
   - Terapkan Idempotency Check berbasis order_id & timestamp.
3. Penanganan Error & Logging:
   - Catat seluruh kegagalan request API & webhook ke sistem logging terstruktur.
```

---

## 8. Kode Boilerplate Integrasi (TypeScript / Node.js)

Berikut adalah contoh implementasi TypeScript siap pakai untuk klien REST API dan listener Webhook.
```typescript
import express, { Request, Response } from 'express';
import axios from 'axios';

// 1. REST API CLIENT
export class OrderOnlineClient {
  private baseURL = 'https://api.orderonline.id/v1';
  private patToken: string;
  private*token: string;

  constructor(patToken: string) {
    this.patToken = patToken;
  }

  public async getOrders(params?: Record<string, any>) {
    const response = await axios.get(`${this.baseURL}/orders`, { params });
    return response.data;
  }
}

// 2. WEBHOOK LISTENER
const app = express();
app.use(express.json());

app.post('/api/webhooks/orderonline', async (req: Request, res: Response) => {
  const payload = req.body;
  console.log('Received Webhook:', payload.event, payload.order_id);
  res.status(200).json({ status: 'success' });
});

export default app;
```
