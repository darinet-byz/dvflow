# Panduan Integrasi Fonnte WhatsApp API Gateway untuk AI Agent

Dokumen teknis ini disusun sebagai pedoman arsitektur dan implementasi bagi pengembang sistem yang membangun agen kecerdasan buatan (AI Agent) terintegrasi dengan kanal komunikasi WhatsApp. Integrasi ini memanfaatkan Fonnte sebagai *WhatsApp API Gateway* yang mengotomatisasi pengiriman dan penerimaan pesan melalui arsitektur WhatsApp Web Engine. Pedoman ini mencakup skema otentikasi dual-token, spesifikasi lengkap *REST API endpoints*, alur *event-driven webhook* untuk pemrosesan interaktif real-time, strategi penanganan latensi pemrosesan kecerdasan buatan (*LLM latency*), batasan retensi data media, hingga panduan stabilitas pengiriman nomor.

---

## 1. Arsitektur Umum & Skema Otentikasi Token

Infrastruktur API Fonnte beroperasi di atas protokol HTTP RESTful yang berpusat pada domain utama `https://api.fonnte.com/`. Komunikasi data antara backend aplikasi native dan gateway Fonnte berlangsung secara dua arah (*duplex*):
* **Outbound Traffic (Pesan Keluar):** Aplikasi backend mengirimkan instruksi via permintaan HTTP REST API dengan payload berformat *form-data* atau JSON.
* **Inbound Traffic (Pesan Masuk & Event):** Gateway Fonnte meneruskan pesan masuk, perubahan status pengiriman, dan status koneksi perangkat ke backend aplikasi secara *asynchronous* melalui callback *webhook*.

### Model Otentikasi Dual-Token
Untuk menjamin isolasi hak akses dan keamanan sistem, Fonnte menerapkan skema otentikasi ganda yang membedakan kredensial tingkat manajemen akun dari kredensial operasional perangkat:

1. **Account Token (Token Akun):**
   * **Scope:** Kredensial administratif tingkat global yang terikat pada akun pengembang Fonnte.
   * **Penggunaan:** Digunakan khusus pada *Device API* untuk fungsi manajemen sistem, seperti pendaftaran instance perangkat baru (`/add-device`), mengambil seluruh daftar perangkat (`/get-devices` atau `/fetch-devices`), pemesanan paket lisensi otomatis (`/order`), dan perpanjangan deposit.
2. **Device Token (Token Perangkat):**
   * **Scope:** Kredensial operasional yang dihasilkan secara spesifik untuk satu instance nomor WhatsApp yang terhubung.
   * **Penggunaan:** Digunakan pada *WhatsApp API* harian untuk eksekusi pengiriman pesan (`/send`), pengambilan kode QR koneksi (`/qr`), pemutusan sesi (`/disconnect`), pemindaian profil perangkat (`/device`), validasi nomor (`/validate`), serta pengelolaan antrean pesan (`/delete-message`, `/reset-message`).

### Spesifikasi Header HTTP & Load Balancing Native
Seluruh pemanggilan REST API wajib menyertakan kredensial otorisasi pada HTTP Header dengan sintaks berikut tanpa menggunakan awalan *Bearer*:

```http
Authorization: TOKEN
```

Untuk skema pengiriman lalu lintas tinggi (*high-throughput messaging*) atau distribusi beban pesan AI Agent, Fonnte mendukung *load balancing* native dengan menggabungkan beberapa Device Token yang dipisahkan oleh tanda koma pada header:

```http
Authorization: TOKEN_DEVICE_1,TOKEN_DEVICE_2,TOKEN_DEVICE_3
```

Sistem gateway Fonnte secara otomatis akan mendistribusikan antrean pengiriman pesan secara acak/rotasi (*rotator*) ke perangkat-perangkat aktif yang terdaftar di bawah akun yang sama.

---

## 2. Spesifikasi Operasional REST API Endpoints

Berikut adalah rincian teknis *endpoints* utama yang digunakan oleh backend aplikasi dan AI Agent.

### 2.1. Outbound Messaging (`POST https://api.fonnte.com/send`)
Endpoint utama untuk mengeksekusi pengiriman pesan keluar baik berupa teks, media lampiran, lokasi, polling, maupun balasan terkutip (*quote reply*).

| Nama Parameter | Tipe Data | Status | Deskripsi & Aturan Penggunaan |
| :--- | :--- | :--- | :--- |
| `target` | String | **Wajib** | Nomor tujuan WhatsApp (misal `'08123456789'`), ID Grup (`'120363379743282885@g.us'`), atau ID Rotator. Untuk banyak nomor (*bulk*), pisahkan dengan koma (`'0812...,0898...'`). Mendukung parsial variabel dengan format `'0812...\|Nama\|Var1'`. |
| `message` | String | Opsional | Isi teks pesan (maksimal 60.000 karakter UTF-8). Mendukung emoji, pemformatan standar WA (bold `*`, italic `_`, strikethrough `~`), dan pemanggilan variabel (`{name}`, `{var1}`). |
| `url` | String | Opsional | Tautan URL publik berkas media (gambar, dokumen, audio, video). Wajib menunjuk langsung ke berkas biner (bukan halaman HTML). *Hanya tersedia untuk paket Super, Advanced, dan Ultra.* |
| `file` | Binary | Opsional | Berkas biner lokal yang diunggah langsung melalui `CURLFile` dari server lokal/form submission. *Hanya tersedia untuk paket Super, Advanced, dan Ultra.* |
| `filename` | String | Opsional | Menyesuaikan nama tampilan berkas lampiran yang diterima pengguna (khusus dokumen non-gambar & non-video, misal `'Invoice.pdf'`). |
| `schedule` | Integer | Opsional | Unix timestamp dalam satuan detik (UTC+0) untuk menjadwalkan pengiriman pesan di masa mendatang. |
| `delay` | String | Opsional | Jeda waktu pengiriman antar target pada pesan massal dalam satuan detik. **Wajib dikirimkan dalam tipe String**, baik angka tunggal (misal `'5'`) maupun rentang acak (`'5-15'`). *Jika dikirim sebagai Integer, API akan mengembalikan status error.* |
| `typing` | Boolean | Opsional | Bernilai `true` untuk mengaktifkan indikator "mengetik..." (*typing status*) pada WhatsApp penerima sebelum pesan terkirim (default: `false`). |
| `duration` | Integer | Opsional | Durasi penayangan indikator ketikan dalam satuan detik (default: 1 detik). |
| `countryCode` | String | Opsional | Kode negara untuk menggantikan digit pertama angka 0 pada target (default: `'62'`). Setel ke `'0'` jika ingin menonaktifkan pemfilteran otomatis. |
| `inboxid` | Integer | Opsional | ID pesan masuk yang diperoleh dari payload Webhook. Digunakan untuk merespons pesan secara spesifik dengan fitur balasan terkutip (*quote reply*). |
| `followup` | Integer | Opsional | Menunda pengiriman pesan selama `x` detik setelah permintaan dibuat (minimal 60 detik). |
| `connectOnly` | Boolean | Opsional | Jika `true` (default), permintaan akan ditolak jika perangkat disconnected. Jika `false`, pesan disimpan di antrean server dan dikirim saat perangkat terhubung. |
| `sequence` | Boolean | Opsional | Bernilai `true` untuk memaksa pesan dikirim secara berurutan sesuai urutan array/request. Mengabaikan fungsi `delay`, `schedule`, dan `followup`. |
| `data` | String (JSON) | Opsional | String JSON yang menggabungkan banyak permintaan pesan menjadi satu panggilan HTTP POST tunggal. |
| `preview` | Boolean | Opsional | Mengontrol pratinjau tautan (*link preview*). Default: `true`. Setel `false` jika tidak ingin Fonnte melakukan parsing pada URL dalam pesan. |

---

### 2.2. Manajemen Sesi Perangkat (`POST https://api.fonnte.com/qr` & `/disconnect`)
* **Mengambil QR Code / Pairing Code (`/qr`):**
  * Parameter `type`: `"qr"` (default) atau `"code"` (pairing code).
  * Parameter `whatsapp`: Nomor WhatsApp (wajib diisi jika `type: "code"`).
  * *Response Success (Unconnected):* Mengembalikan data Base64 pada atribut `url` yang dapat langsung diinjeksikan ke elemen `<img src="data:image/png;base64,...">`.
* **Pemutusan Sesi (`/disconnect`):**
  * Memutus koneksi instance WhatsApp Web dari gateway Fonnte secara langsung.

---

### 2.3. Validasi Nomor & Tata Kelola Antrean Pesan
* **Validasi Nomor WhatsApp (`POST /validate`):**
  * Parameter `target`: String nomor tujuan yang dipisahkan koma (maksimal 500 nomor per request).
  * Response mengembalikan dua array pemisah: `registered` (nomor aktif WA) dan `not_registered`.
* **Menghapus Pesan dari Antrean (`POST /delete-message`):**
  * Parameter `id`: ID pesan Fonnte. Menghapus pesan dengan status *pending* atau *waiting*.
  * *Catatan Penting:* Pesan dengan status *processing* tidak dapat dihapus secara langsung. Untuk membatalkannya, backend harus memutus koneksi perangkat terlebih dahulu via `/disconnect` agar status pesan kembali menjadi *pending*, kemudian memanggil `/delete-message`.
* **Jadwal Ulang Antrean (`POST /reset-message`):**
  * Mengubah timestamp `schedule` atau durasi `delay` pada pesan yang sedang dalam antrean *waiting*.

---

### 2.4. Manajemen Instance & Lisensi (Account Token)
* **Tambah Perangkat (`POST /add-device`):** Membuat instance perangkat baru (maksimal 10 free device per akun). Parameter: `name`, `device` (nomor 8-15 digit), `autoread`, `personal`, `group`.
* **Update Konfigurasi Perangkat (`POST /update-device`):** Memperbarui nama dan tautan callback Webhook (`webhook`, `webhookstatus`, `webhookconnect`).
* **Hapus Perangkat (`POST /delete-device`):** Menghapus instance perangkat permanen (memerlukan verifikasi kode otentikasi yang dikirim ke WhatsApp pemilik akun).
* **Cek Status Devices (`POST /fetch-devices` atau `/device`):** Mengambil metrik sisa kuota, status koneksi (`connect`/`disconnect`), tanggal kadaluarsa paket, dan token perangkat.
* **Auto-Order & Potong Deposit (`POST /order`):** Otomatisasi pembelian/upgrade paket lisensi perangkat (`plan`), perpanjangan durasi (`duration`), dan penambahan kuota AI (`ai-quota`) dengan memotong saldo deposit akun tanpa konfirmasi manual.

---

## 3. Arsitektur Event-Driven Webhook untuk AI Agent

Untuk membangun AI Agent interaktif yang mampu merespons pesan masuk pengguna secara otomatis dan real-time, aplikasi backend wajib menyediakan endpoint HTTP POST publik sebagai penerima callback Webhook dari Fonnte.

### Konfigurasi Prasyarat Webhook
Callback Webhook pesan masuk hanya akan dikirimkan oleh server Fonnte apabila dua opsi pada pengaturan perangkat Fonnte diaktifkan:
1. `autoread` = **On**: Wajib diaktifkan. Jika setelan ini Off, Fonnte tidak akan meneruskan pesan masuk ke Webhook.
2. `inbox` = **On**: Wajib diaktifkan agar Fonnte menyimpan log pesan masuk dan menghasilkan atribut `inboxid`. Atribut `inboxid` diperlukan jika AI Agent hendak membalas pesan dengan teknik *quote reply*.

*Catatan Keamanan & Operasional:* Pengaktifan URL Webhook secara otomatis menonaktifkan fitur *Autoreply* bawaan dashboard Fonnte. Seluruh logika pemrosesan dialihkan 100% ke aplikasi backend. Untuk memverifikasi keaslian paket data callback, pengembang dapat mengaktifkan **Secret Key Webhook** pada dashboard Fonnte yang akan disisipkan dalam paket payload.

---

### Skema Payload Callback Webhook

#### A. Webhook Pesan Masuk (`webhook`)
Dikirimkan saat ada percakapan masuk dari pengguna individu atau grup:
* Atribut utama: `device`, `sender`, `message`, `name`, `member`, `location`, `pollname`, `choices`, `url`, `filename`, `extension`, `timestamp`, `inboxid`.

#### B. Webhook Status Pesan (`webhookstatus`)
Mengirimkan pembaruan status pengiriman pesan secara real-time:
* Atribut utama: `device`, `id` (ID pesan), `stateid`, `status` (`sent`, `delivered`, `read`), dan `state`.

#### C. Webhook Status Koneksi (`webhookconnect`)
Mengirimkan pemberitahuan jika sesi perangkat terhubung atau terputus:
* Atribut utama: `device`, `status` (`connect` atau `disconnect`), `timestamp`, dan `reason`.

---

### Syarat Performa Receiver & Mekanisme Retries
1. **Respons Instant HTTP 200 OK:** Server penerima Webhook aplikasi wajib langsung membalas dengan status kode `HTTP 200 OK` sesegera mungkin setelah menerima JSON payload. 
2. **Pola Asynchronous Queueing:** Jangan memproses eksekusi LLM/AI secara synchronous di dalam handler Webhook. Teruskan payload ke antrean pemrosesan latar belakang (*background job queue* seperti Redis/RabbitMQ/Celery).
3. **Mekanisme Retry Fonnte:** Jika server aplikasi mengembalikan kode status error (`4xx` atau `5xx`) atau mengalami *timeout* HTTP, Fonnte akan melakukan percobaan ulang (*retry mechanism*) sebanyak **hingga 15 kali per menit**. Tanpa pola asynchronous, retries ini akan memicu ledakan eksekusi pesan ganda pada AI Agent.

---

## 4. Penanganan Latency LLM & Simulasi Human-Like Presence

Model kecerdasan buatan (LLM) memerlukan waktu pemrosesan (*inference time*) berkisar antara 1 hingga 5+ detik untuk menghasilkan respons. Dalam komunikasi WhatsApp, kekosongan respons tanpa indikator dapat membuat pengguna merasa diabaikan atau menganggap sistem error.

Fonnte menyediakan dua mekanisme untuk menampilkan indikator "mengetik..." (*typing indicator*) yang menyimulasikan kehadiran manusia saat AI Agent sedang berpikir:

### Strategi 1: Parameter `typing` pada POST `/send`
Saat AI Agent selesai menyusun jawaban dan siap mengirim pesan via `/send`, setel parameter `typing: true` dan tentukan durasi penayangannya melalui parameter `duration` (dalam satuan detik).

### Strategi 2: Penggunaan Typing API Terpisah
Jika pemrosesan AI Agent membutuhkan waktu relatif lama (misalnya pencarian dokumen RAG atau kalkulasi kompleks), worker aplikasi dapat memanggil *Typing API* terlebih dahulu segera setelah menerima Webhook, baru kemudian mengeksekusi pengiriman pesan utama setelah jawaban LLM siap.

---

## 5. Kebijakan Retensi Data, Batas Kinerja, & Mitigasi Stabilitas Sesi

### Kebijakan Retensi Data Media Fonnte
Fonnte menerapkan pembersihan data otomatis secara berkala pada infrastruktur cloud-nya:
* **Lampiran Berkas Webhook (Sangat Krusial):** Berkas media (gambar/dokumen/audio/video) yang dikirimkan oleh pengguna WhatsApp dan diterima via Webhook **hanya disimpan di server Fonnte selama 30 menit**. Backend aplikasi AI Agent wajib langsung mengunduh biner berkas tersebut dan memindahkannya ke *cloud storage* mandiri (AWS S3, Google Cloud Storage, atau local storage) segera setelah callback diterima.
* **Berkas Sementara API & Pesan Terjadwal:** Berkas yang diunggah via API atau terikat pada pesan terjadwal disimpan selama **7 hari** sebelum dihapus otomatis.
* **Masa Tenggang Akun:** Akun Fonnte tanpa instance perangkat aktif akan memasuki masa tenggang selama **30 hari** sebelum seluruh data akun dihapus permanen.

---

### Batas Kinerja Threshold (Rate Limits)
* **Kecepatan Maksimal:** Gateway Fonnte membatasi kecepatan pengiriman maksimal sebesar **10 pesan per detik** (atau ±600 pesan per menit per instance perangkat).
* **Alokasi Paket Free:** Akun tingkat pengembangan (*free plan*) menerima kuota 1.000 pesan per bulan dengan watermark *branding*. Paket berbayar (*Lite, Regular, Master, Super, Advanced, Ultra*) menghapus watermark dan meningkatkan kuota bulanan hingga *unlimited*.

---

### Praktik Stabilitas Pengiriman & Keamanan Sesi
Untuk menjaga kestabilan sesi pengiriman nomor WhatsApp AI Agent, backend wajib menerapkan aturan berikut:

1. **Jeda Waktu Acak (*Random Delay*):** Selalu gunakan nilai rentang string acak pada parameter `delay` (misalnya `'delay': '5-15'` atau `'10-30'`) agar ritme pengiriman meniru pola pengetikan manusia.
2. **Penggunaan Token Rotator:** Manfaatkan fitur multi-token header (`Authorization: TOKEN1,TOKEN2`) untuk membagi beban pengiriman lalu lintas pesan ke beberapa nomor WhatsApp sekunder.
3. **Simulasi Indikator Ketikan:** Selalu aktifkan `typing: true` sebelum pesan dikirimkan.
4. **Pengelompokan Pesan Dinamis (*Variable Target Parsing*):** Gunakan sintaks variabel `target` (`0812...|Nama|Var1`) atau parameter `data` JSON untuk mengelompokkan banyak pesan ke dalam satu panggilan API.
5. **Respons Percakapan Masuk:** Utamakan AI Agent untuk merespons percakapan yang diinisiasi oleh pengguna (*inbound chat*).

---

## 6. Alur Kerja Implementasi Backend AI Agent (Step-by-Step Pipeline)

Berikut adalah ringkasan langkah demi langkah bagi pengembang sistem dalam mengimplementasikan integrasi WhatsApp AI Agent:

1. **Inbound Webhook Event:** Terima JSON Payload dari Fonnte di HTTP POST endpoint `/api/v1/fonnte/webhook`.
2. **Immediate Response:** Kembalikan status HTTP `200 OK` ke Fonnte sesegera mungkin (< 500ms).
3. **Media Offloading:** Jika payload berisi URL media (gambar/dokumen), segera unduh dan simpan berkas biner ke cloud storage mandiri sebelum batas simpan 30 menit kadaluarsa.
4. **Push to Job Queue:** Masukkan pesan dan konteks (`sender`, `message`, `inboxid`) ke antrean pemrosesan latar belakang (misalnya Redis / RabbitMQ).
5. **Worker AI Processing:** Worker mengambil job dari queue, mengeksekusi LLM Engine / RAG Pipeline, dan menyusun teks balasan.
6. **Outbound API Call:** Kirim pesan balasan via `POST https://api.fonnte.com/send` dengan header `Authorization: DEVICE_TOKEN`, menyertakan parameter `inboxid` (quote reply), `typing: true`, dan `duration`.

Dengan mengimplementasikan arsitektur sesuai panduan ini, sistem WhatsApp AI Agent yang dibangun akan memiliki tingkat keandalan tinggi, terhindar dari kendala retensi media, responsif terhadap latensi LLM, serta memiliki stabilitas operasional yang optimal.
