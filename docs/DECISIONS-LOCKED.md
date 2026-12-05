# DECISIONS-LOCKED — Keputusan Teknis Terkunci (`K1`–`K63`) & Pertanyaan Terbuka (`O1`–`O10`)

> **Cara pakai (hemat token & anti-regresi):** Jangan baca seluruh file jika hanya menyentuh 1 area.
> Lompat langsung ke sub-bab domain yang sedang diubah, atau grep keyword / kode `Kxx` sebelum mengedit.
>
> Dipindahkan secara **100% lossless** dari `STATE.md` §3 agar `STATE.md` tetap ramping tanpa kehilangan pelajaran teknis atau alasan desain yang sudah disepakati bersama pengguna. **Jangan mengubah keputusan di sini tanpa keputusan baru.**

---

## 1. Auth, Session, RBAC & Security

| # | Keputusan | Alasan ringkas |
|---|---|---|
| K1 | **Password pakai bcrypt di PostgreSQL**, bukan PBKDF2 di Worker | `workerd` memotong PBKDF2 di 100.000 iterasi dan CPU free plan hanya 10ms; 600k ≈ 250ms → login pasti gagal. Detail: `docs/AMENDMENTS.md` A1 |
| K2 | **Backend satu origin dengan frontend** (Cloudflare Pages Functions) sampai domain sendiri tersedia | Cookie refresh `HttpOnly`+`Secure`+`SameSite=Lax` tidak terkirim antar situs; `*.pages.dev` ↔ `*.workers.dev` akan merusak login. Kode tetap handler murni sehingga bisa pindah ke Worker terpisah tanpa ditulis ulang |
| K19 | **CSRF strict**: endpoint cookie-authenticated wajib mengirim header `Origin` yang cocok | `SameSite=Lax` saja tidak cukup sebagai satu-satunya pertahanan (04 §8). Login dikecualikan karena belum terautentikasi cookie, dan mewajibkannya akan mematikan login dari klien non-browser tanpa menambah pertahanan |
| K20 | Hash token sesi memakai **SHA-256**, bukan bcrypt/PBKDF2 | Token 256 bit acak tidak dapat ditebak, jadi KDF lambat hanya membakar CPU di setiap refresh (free plan) tanpa menambah keamanan |
| K21 | Access JWT **diverifikasi sendiri** dengan public key yang diturunkan dari private key | Tidak perlu hosting JWKS atau secret tambahan; `kid` tetap diperiksa sehingga rotasi kunci mematikan token lama |
| K32 | Peran untuk menulis konfigurasi dibaca dari **baris `users`**, bukan dari claim token | Klaim yang berbohong tidak menolong (04 §5); sama seperti pola `admin_create_user` |
| K40 | **Access JWT hanya di memori**; token awal hanya dari refresh cookie | `AGENTS.md §2`. Tidak ada `localStorage`/`sessionStorage`/cookie yang ditulis JavaScript; memuat ulang halaman menukar cookie menjadi token baru |
| K51 | Penolakan Report Tax untuk staff ditampilkan sebagai halaman **"Tidak punya akses"**, bukan dengan menyembunyikan menu | Sidebar dipaku dokumen dan tidak boleh diubah sepihak per peran. Pagarnya di dalam RPC `tax_report`; menyembunyikan menu hanya memberi rasa aman palsu *(catatan: sidebar & izin dinamis mengikuti Fitur 2.0 / `app_roles`)* |

---

## 2. Webhook, Master Order, Parser & Konfigurasi

| # | Keputusan | Alasan ringkas |
|---|---|---|
| K7 | `orders.event_type` **diturunkan dari `kind`** ("seminar"→"Seminar Offline"), bukan dari nama baris konfigurasi | CHECK constraint Data Dictionary memaku dua literal itu, jadi mengganti nama event type di konfigurasi tidak merusak ingestion |
| K8 | Parser memakai **SEMUA baris konfigurasi (termasuk nonaktif)** | Menonaktifkan produk tidak boleh mencabut akses peserta yang sudah Paid. `active` hanya menggerbangi selector/generator dan rule tax baru |
| K9 | **Ambiguitas kode = invalid**, bukan dipilih salah satu | Parser dilarang fuzzy guess; kandidat dicatat di `webhook_logs` untuk diagnosa |
| K13 | Kolom `*_normalized` adalah **generated column**, bukan kolom yang ditulis pemanggil | Menghapus seluruh kelas bug "normalisasi ditulis tidak konsisten". Detail: A5 |
| K14 | **Semantik merge webhook berulang**: `null` = "tidak disebutkan", bukan "kosongkan" | Sejalan dengan `shouldRecalculateTax()` di `packages/shared`; mencegah satu webhook parsial menghapus data benar. Detail: A7 |
| K15 | `upsert_order_webhook` menerima **satu argumen `jsonb` berbentuk objek kanonik** | Antarmuka RPC tetap stabil saat field kanonik bertambah, dan memaksa pemanggil mengirim objek kanonik (bukan key provider) |
| K23 | **`app_status` diturunkan dari status ORDER**, tidak pernah dari `payment.status` | PRD §52: `pending`→Pending, `processing`/`complete`→Paid, `cancelled`→Cancelled. `payment.status` (`unpaid`/`paid`) tidak dipakai dan tidak disimpan. Ditegaskan pengguna 2026-10-13 |
| K24 | `product_raw` = **nama produk di OrderOnline** (`payload.product_data.name`) | Keputusan pengguna 2026-10-13; memakai key yang teramati pada sample, bukan ditebak |
| K25 | Adapter hanya membaca **key yang teramati**; nilai yang tidak ada menjadi `null` | 03 §2 dan 06 §13. Tidak ada fallback "cari yang mirip" di lapisan mana pun |
| K26 | Storefront banyak produk → `product_raw` **NULL**, order tetap tersimpan, parse `invalid` | Perilaku ini bukan tebakan: itu jalur yang sudah dikontrak untuk produk tak terbaca (01 §9). Akses acara ikut tertutup, jadi tidak ada peserta yang dilayani berdasarkan data karangan |
| K27 | `paymentIdentifier` = label provider bila ada, jika tidak `payment.method` | Key keduanya teramati. Konsekuensinya didokumentasikan di VA-1: pada CO Form identifier = `payment.method` apa adanya (`bank_transfer`), jadi operator mendaftarkan nilai itu di Konfigurasi Tax |
| K28 | `webhook_logs` **tanpa PII**: hanya Order ID, status, produk, pembayaran, dan alasan kegagalan | 04 §14 dan 02 §12 meminta konteks seperlunya. Log bukan tempat menyimpan nama/WA/email; `parse_candidates` tetap dicatat supaya ambiguitas kode dapat didiagnosa (K9) |
| K29 | Konfigurasi: **baca langsung lewat RLS, tulis lewat backend**. Tidak ada `GET /api/config/*` | `02 §14` dan K11. Menambah GET hanya akan menduplikasi permukaan akses yang sudah ada, karena RLS sudah memberi `authenticated` hak baca |
| K30 | `DELETE` konfigurasi = `active=false`, tanpa endpoint hard delete | `01 §8` dan `03 §12`; order historis harus tetap dapat dijelaskan baris lama |
| K31 | Pemeriksaan identitas & ambiguitas dilakukan **eksplisit di handler** sebelum menulis | Pesannya jadi tepat (`CODE_TAKEN` vs `CODE_AMBIGUOUS`), dan guard ambiguitas tidak salah melaporkan duplikat sebagai ambiguitas. Unique index database tetap jaring terakhir (dipetakan ke `CODE_TAKEN`) |
| K53 | `Delete` konfigurasi dilabeli **"Nonaktifkan"**, dan barisnya tetap terlihat dengan status | Baris tidak dihapus (01 §8); menyebutnya "Hapus" akan membuat operator mengira datanya hilang, padahal ia masih dipakai untuk menjelaskan order lama |
| K54 | `eventTypes` (KODE) dan `eventTypeNames` (NAMA) dipisah di daftar konfigurasi | Generator butuh kode (`SO`) karena nama kanonik memakai kode; filter butuh nama (`Seminar Offline`) karena itulah isi kolom `orders.event_type`. Menukar keduanya membuat generator menolak semua input dan filter tidak pernah cocok — bug ini ditemukan test, bukan di produksi |

---

## 3. Tax, KPI, Query & Arsitektur Baca/Tulis

| # | Keputusan | Alasan ringkas |
|---|---|---|
| K4 | **KPI**: Conversion Rate = Paid ÷ Leads, Attendance Rate = Hadir ÷ Paid | PRD menamai KPI tapi tidak memberi formula; ini turunan paling langsung dari rule yang ada. Keduanya `NULL` bila penyebut 0, bukan 0 |
| K10 | Aritmetika tax yang **dipersist dihitung di SQL**; TypeScript hanya cermin untuk tampilan | Satu sumber kebenaran; keduanya diuji terhadap angka 05 §E01/E02 yang sama |
| K11 | **Semua penulisan lewat backend**; browser hanya membaca | `02 §14` memaksa memilih satu implementasi konsisten. Menghapus lima permukaan policy UPDATE |
| K16 | Sort/group RPC memakai **dynamic SQL dengan whitelist**, bukan nama kolom dari pemanggil | Delapan kolom sort presensi tidak dapat dinyatakan sebagai `ORDER BY` statis tanpa CASE raksasa; whitelist menjaga larangan "arbitrary DB-column sorting" |
| K17 | **Teks pencarian diperlakukan literal**: `%`, `_`, `\` di-escape | Mengetik `%` tidak boleh berarti "tampilkan semua baris" (melengkapi L06 di sisi perilaku) |
| K18 | Handler backend hanya berbicara dengan **port `Db`**, bukan PostgREST langsung | Membuat handler dapat diuji tanpa infrastruktur dan membuat perpindahan Worker ↔ Pages Functions tidak menyentuh logika |
| K41 | **Tidak ada endpoint baca di backend** untuk Order/Presensi/Dashboard/Report Tax/konfigurasi | `02 §14` + K29: browser membaca langsung dari Supabase lewat RLS memakai access JWT. Yang lewat backend hanya penulisan dan hal yang butuh service key |
| K43 | Tabel Order dibaca lewat RPC `orders_page`, bukan query PostgREST yang disusun di browser | Satu definisi filter (PRD §41), whitelist sort ditegakkan server, ringkasan dihitung dari himpunan yang sama, dan tidak ada permukaan escaping kedua. Dicatat sebagai A9 |
| K44 | Produk/Pengiklan/Event Type/Sesi = **pilihan dari konfigurasi aktif**; Batch, Kota, Payment Method = teks | Yang pertama tidak boleh diketik bebas maupun di-hardcode dan hanya baris aktif ditawarkan (D02). Yang kedua nilainya berasal dari order, dan dokumen tidak menentukan sumber daftar pilihannya — jadi tidak dikarang |
| K45 | Payment method dicocokkan **sama persis** (mengabaikan besar/kecil huruf dan spasi tepi), tanpa pencocokan mendekati | Sejalan dengan aturan identifier tax (01 §11). Saran ejaan ditampilkan dari identifier fee rule yang aktif |
| K46 | KPI Presensi memakai filter yang sama **tanpa** filter Hadir/Belum Hadir | Filter itu pemilih BARIS, bukan filter KPI: kalau ikut menyaring, memilih "Hadir" akan selalu menampilkan "Belum Hadir = 0" dan angkanya kehilangan arti. Pembuangannya eksplisit lewat `toCommonFilters`, bukan tersembunyi |
| K47 | Dashboard menyorot **satu** KPI: Paid | Guideline §43 membolehkan satu atau maksimal dua; Paid adalah angka yang paling menentukan tindakan operasional |
| K55 | Pencarian & pengurutan daftar konfigurasi dikerjakan **di klien** | Tabel konfigurasi adalah data acuan yang jumlahnya kecil dan sudah dibaca utuh untuk pilihan filter. Aturan "jangan memuat seluruh database" menyasar data operasional tak terbatas (Order, Presensi) |

---

## 4. Akses Peserta, QR, Scanner & Frontend UI

| # | Keputusan | Alasan ringkas |
|---|---|---|
| K3 | **Halaman peserta = halaman tiket ringan terpisah** | Worker validasi → 302. Webinar langsung ke Zoom (server-side), Seminar ke halaman tiket kecil + QR client-side |
| K33 | Halaman peserta dirender server sebagai HTML minimal: escaping eksplisit + CSP tanpa `script-src` | React tidak meng-escape di jalur ini, jadi L07 harus dijaga manual (04 §9). Nama/kota/produk berasal dari webhook — input tak terpercaya |
| K34 | Pencarian scanner memfilter **hanya `Seminar Offline`**, bukan status | `03 §10` hanya melarang order webinar muncul. Order Pending justru perlu terlihat supaya operator tahu sebab penolakannya; check-in-nya tetap ditolak server (`ORDER_NOT_PAID`) |
| K35 | `GET /checkin/:orderId` **tidak pernah mengubah apa pun** | `03 §9`: mutasi hanya lewat POST. Halaman itu untuk orang yang membuka isi QR dengan kamera biasa |
| K36 | `webinar_destination` wajib HTTPS; pengecualian localhost hanya lewat `ALLOW_INSECURE_WEBINAR_DESTINATION=true` | `05 §F08`. Destination yang tidak aman diperlakukan sama seperti destination yang tidak ada: tanpa presensi, tanpa redirect |
| K37 | **QR = SVG satu `<rect>` per modul gelap**, dibuat di browser | SVG dirender semua browser tanpa canvas/WASM/API khusus. Satu rect per modul membuat hasilnya dapat DIPERIKSA: test membaca markupnya kembali, menyusun matriks, lalu mendekodenya (K38) |
| K38 | `jsqr` dipakai **hanya sebagai decoder pembanding** di test & verifikasi, bukan saat runtime | Encoder boleh dari library (`qrcode`), tetapi keyakinannya harus datang dari implementasi LAIN. Tanpa decoder independen, "QR-nya benar" hanya klaim |
| K39 | Skrip QR dibangun **terpisah** sebagai IIFE klasik satu berkas (`vite.ticket.config.ts`) | Sebagai bagian build multi-entry, skrip itu keluar sebagai ES module yang mengimpor chunk runtime — gagal bila dimuat `<script src>` biasa. Satu berkas klasik juga lebih tahan gagal di Wi-Fi acara |
| K42 | Warna badge jenis acara (Seminar ungu, Webinar biru) memakai nilai yang **dipilih di sini** | Guideline §18 menyebut keduanya tanpa memberi hex, dan §3 tidak memuatnya. Nilainya dipilih dengan saturasi rendah agar sejalan soft tone lain, dan dicatat supaya tidak dianggap bahasa visual baru |
| K48 | Test render (jsdom + testing-library) menguji **kontrak tampilan**: urutan kolom PRD §45, T1–T10 §103, dan tidak adanya kontrol signup/forgot (A10) | Kontrak yang berbentuk tampilan tidak tertangkap test logika. Ini menutup butir yang ditunda di P7 |
| K49 | Pembacaan QR memakai **`jsqr`**, bukan `BarcodeDetector` | `BarcodeDetector` tidak ada di Firefox dan Safari. Satu jalur yang jalan di semua browser lebih penting daripada kecepatan yang tidak terasa bedanya untuk scan tiket. Konsekuensinya `jsqr` naik dari devDependency menjadi dependency runtime |
| K50 | QR yang sama tidak diproses ulang selama **3 detik** | Ini jeda TEKNIS, bukan aturan produk: server tetap idempoten dan scan berulang tetap sah (peserta boleh keluar-masuk). Tanpa jeda, QR yang masih di depan kamera mengirim puluhan permintaan per detik dan operator tidak sempat membaca hasilnya |
| K52 | Halaman konfigurasi memakai **bagian bertumpuk**, bukan tab | Guideline tidak mendefinisikan pola tab, jadi tidak ada komponen baru yang dikarang. Satu bagian = satu sumber daya = satu aksi `+ Tambah`, sesuai PRD §62 |
| K60 | Kamera: kegagalan dibedakan per sebab (konteks tidak aman / izin ditolak / tanpa kamera / kamera sibuk) | Aplikasi berjalan di BROWSER, jadi kamera hanya ada di konteks aman (HTTPS) dan setelah izin diberikan. "Gagal" generik tidak memberi panitia langkah apa pun; setiap jenis punya langkahnya sendiri, dan tombol coba lagi hanya muncul bila percobaan ulang memang masuk akal |

---

## 5. Deploy, Testing, Tooling & Database Lokal

| # | Keputusan | Alasan ringkas |
|---|---|---|
| K5 | **Deploy lewat GitHub → Cloudflare auto-deploy** | Disiplin migrasi (`06 §7`) butuh file berversi; Pages Git memberi preview per branch + rollback |
| K6 | **Verifikasi DB pakai Supabase lokal via Docker** | Membuktikan migration, RLS, dan idempotency tanpa menyentuh data nyata |
| K12 | `vitest` dipatok **4.1.11**, bukan 3.2.7 | Versi 3 menarik `tinypool`/`@vitest/mocker` dengan 2 advisory critical; 4.1.11 di luar rentang terdampak |
| K22 | Unit test memakai `Db` **tiruan in-memory**; integrasi memakai PostgREST nyata | Unit test menguji perilaku HTTP handler (cepat, tanpa Docker); semantik database diuji oleh pgTAP + test integrasi. Pembagian ini eksplisit supaya tidak ada klaim cakupan yang berlebihan |
| K56 | Setiap rute di luar `/api` memerlukan **berkas Pages Function sendiri** | `/access/*` dan `/checkin/*` tidak tertutup oleh `functions/api/[[path]].ts`. Tanpa berkasnya, keduanya jatuh ke fallback SPA dan mengembalikan `index.html` — bukan halaman peserta. Ditemukan `scripts/smoke-pages-local.mjs`, bukan setelah deploy. Handler bersama ada di `functions/_lib/handler.ts` (folder berawalan `_` tidak dirutekan) |
| K57 | `_headers` hanya berlaku untuk **aset statis** | Response Pages Functions mengatur headernya sendiri, sehingga halaman peserta tetap memakai CSP-nya yang lebih ketat (tanpa `unsafe-inline` untuk skrip) |
| K58 | `.dev.vars` **wajib** memakai nilai satu baris (bentuk dotenv), bukan blok multi-baris | Bentuk multi-baris membuat berkas "terbaca" tetapi nilainya tidak sampai ke Worker: gejalanya webhook selalu 404 dengan secret yang sebenarnya benar. Nilai PEM ditulis lewat `JSON.stringify` sehingga `\n` menjadi escape |
| K59 | Perubahan konfigurasi deploy diuji lewat `scripts/smoke-pages-local.mjs` terhadap `wrangler pages dev` | Inilah satu-satunya cara membuktikan prioritas routing Functions vs fallback SPA, penerapan `_headers`, dan webhook end-to-end lewat jalur deploy — tanpa menunggu deploy sungguhan |
| K61 | Assertion pgTAP **tidak boleh** ditulis di dalam blok `DO` | pgTAP menghitungnya sebagai bagian rencana tetapi tidak mencetak hasilnya, sehingga berkas gagal dengan "Bad plan. You planned N tests but ran M". Assertion cron ditulis sebagai pernyataan biasa, dan berkas itu memang memerlukan pg_cron (retensi adalah syarat, bukan pelengkap) |
| K62 | `wrangler` dinaikkan ke **4.149.0**, lebih baru dari batas "2 minggu" | Versi 4.102–4.143 membawa advisory `undici` (3 high). Batas 2 minggu ada untuk menghindari rilis yang belum teruji, bukan untuk mempertahankan versi yang sudah diketahui rentan. `wrangler` adalah devDependency — ia tidak pernah masuk bundle produksi — dan smoke test jalur deploy dijalankan ulang setelah kenaikan ini untuk memastikan perilakunya tidak berubah |
| K63 | `signing_keys_path` di Supabase **lokal** dibiarkan nonaktif | Sudah dicoba: menunjuk berkas JWK ES256 buatan kita sendiri membuat container `supabase_auth` UNHEALTHY di CLI 2.90, sehingga seluruh stack gagal start. **Efek sampingnya penting:** pembacaan data lewat browser (K41) belum dapat dijalankan terhadap Supabase lokal — PostgREST menolak access JWT kita dengan `PGRST301`. Di project sungguhan jalur ini didukung lewat Dashboard. Untuk pengembangan frontend lokal, arahkan `VITE_SUPABASE_*` ke project dev sungguhan yang signing key-nya sudah dipasang, atau teliti dulu format JWK yang diterima CLI versi ini |

---

## 6. Pertanyaan yang SENGAJA Belum Diputuskan (Jangan Dikarang)

| # | Pertanyaan | Status saat ini |
|---|---|---|
| O1 | Webhook terlambat (Paid lalu datang Pending): ikut dokumen apa adanya, atau ada aturan "Paid tidak boleh turun"? | Mengikuti dokumen apa adanya (status terakhir menang) + transisi dicatat di `webhook_logs`. Perlu keputusan pengguna bila ingin berbeda |
| O2 | `net_amount` bisa negatif bila flat fee > gross | Formula diikuti apa adanya, tidak diklem; skema tidak memberi CHECK pada `net_amount` |
| O3 | `ALLOW_MASTER_ADMIN_CREATE_MASTER` | Tetap `false` (default dokumen) — sudah diuji: `MASTER_ADMIN_CREATE_FORBIDDEN` |
| O4 | Apakah KPI **Gross/Tax/Net** di Dashboard menjumlah seluruh order atau hanya Paid? | Sementara menjumlah **seluruh order yang lolos filter** (konsisten dengan "semua KPI mengikuti filter aktif"); perlu keputusan pengguna. Terdokumentasi di `0016_read_rpcs.sql` *(catatan: laporan uang pasca-A15 mengikuti `AMENDMENTS.md` A15)* |
| O5 | Order storefront memuat **banyak produk**, sedangkan Master Order hanya punya satu `product_raw` | **Dianggap selesai secara praktis** (2026-10-13): webhook yang dipakai adalah **CO Form**, dan satu produk = satu sesi seminar/webinar. Order storefront berisi banyak produk tetap belum ditangani — jangan dikarang bila nanti muncul |
| O6 | Asal `product_raw` pada payload | **Dijawab pengguna (2026-10-13):** `product_raw` = nama produk di OrderOnline (`payload.product_data.name` pada CO Form). Pola `KM01SO392 - S1 - Solo` dikonfirmasi sebagai pola yang akan diterapkan |
| O7 | **Urutan/struktur pola** produk: tetap `[P][A][T][BATCH] - [SESSION] - [CITY]`, atau diubah? | **Diputuskan pengguna 2026-10-13: pakai pola dokumen apa adanya.** Mapping kode→nama tetap dari Konfigurasi Produk. Alasan lengkap di `VA-1` *(format 2 & 3 ditambah di A75 & A96)* |
| O8 | **`payment_identifier` diturunkan dari apa?** | **Terjawab sebagian:** identifier = label provider bila ada, jika tidak `payment.method` (`bank_transfer`, `qris`, …). Operator mendaftarkan nilai itu di Konfigurasi Tax (06 §15) — sudah diuji end-to-end dengan fee rule nyata. Sisa pertanyaan hanya **granularitas** (fee per bank) yang menunggu `payment.data`/`channels` terisi di sample |
| O9 | Apakah fee dihitung dari `total_price` (termasuk ongkir) atau nilai produk saja? | Sementara memakai `total_price` — basis fee pembayaran adalah yang dibayar pelanggan. Satu baris di adapter bila keputusannya berbeda |
| O10 | ~~Gambar QR pada halaman tiket peserta belum dirender~~ | **Selesai di P7** (K37–K39), termasuk verifikasi artefaknya (`npm run verify:ticket-qr`) |
