# AMENDMENTS — deviasi terkunci dari dokumen kontrak

Versi: 1.0
Status: **Mengikat.** Dibaca bersama `docs/01-IMPLEMENTATION-DECISIONS.md`.

Dokumen ini mencatat **satu-satunya** tempat implementasi menyimpang dari dokumen sumber,
beserta alasannya. Tujuannya: mencegah agent berikutnya "memperbaiki" kode agar cocok dengan
dokumen lama, dan mencegah deviasi baru dibuat tanpa catatan.

Aturan: kalau kode berbeda dari dokumen sumber **dan** tidak ada di daftar ini, maka **kode
yang salah** (`00-AI-AGENT-BUILD-CONSTITUTION.md §1`).

---

## A1 — Algoritma password: PBKDF2 → bcrypt

**Menggantikan:** `01-IMPLEMENTATION-DECISIONS.md §1` dan `04-RBAC-AUTH-AND-SECURITY.md §3`
(PBKDF2-SHA256, 600.000 iterasi, Web Crypto, di Worker).

**Amendemen:** password di-hash dan diverifikasi di **PostgreSQL** memakai **bcrypt**
(`pgcrypto`, `gen_salt('bf', 12)`). Cloudflare Worker **tidak pernah** menghitung hash; ia
memanggil fungsi database `verify_login` / `admin_create_user` / `change_password`.

**Alasan (batas platform, bukan preferensi):**

1. `workerd` membatasi PBKDF2 pada **100.000 iterasi**; 600.000 akan melempar error runtime.
2. Cloudflare Workers free plan membatasi **CPU 10 ms per request**, sedangkan 600.000 iterasi
   PBKDF2-SHA256 memerlukan ratusan milidetik. Login akan gagal dengan *exceeded CPU time*.

Memindahkan hashing ke database menghilangkan keduanya sekaligus, tetap gratis, dan tetap
memenuhi standar (bcrypt cost 12 diterima OWASP sebagai alternatif PBKDF2).

**Yang TIDAK berubah:** password tetap case-sensitive, username case-insensitive + unik,
minimal 8 karakter, tanpa aturan kompleksitas tambahan, ganti password wajib menyertakan
password lama, dan ganti password mencabut seluruh session user.

**Konsekuensi keamanan yang harus dijaga:** hash hanya hidup di database. `password_hash`
di-REVOKE tingkat kolom dari `anon` + `authenticated`, dan fungsi verifikasi bersifat
`SECURITY DEFINER` yang hanya boleh dieksekusi `service_role`.

---

## A2 — Kolom kredensial di `users`

**Menggantikan:** `02-DATABASE-SCHEMA-AND-DATA-DICTIONARY.md §2`
(`password_hash`, `password_salt`, `password_iterations`).

**Amendemen:**

```text
password_hash   TEXT NOT NULL      -- string bcrypt lengkap: $2a$12$<salt><digest>
password_algo   TEXT NOT NULL DEFAULT 'bcrypt'
```

`password_salt` dan `password_iterations` **dihapus**.

**Alasan:** bcrypt menyimpan salt dan cost factor **di dalam** string hash, sehingga dua kolom
itu menjadi kolom mati yang menyesatkan (dan `password_iterations = 600000` akan salah
menggambarkan keadaan sebenarnya).

**Aturan yang tetap berlaku:** hash dan salt tidak pernah dapat di-SELECT dari browser; tidak
ada plaintext password di mana pun.

---

## A3 — Claim access JWT: tambah `iss` dan `aud`

**Menggantikan:** `04-RBAC-AUTH-AND-SECURITY.md §4` (claim: `sub`, `role`, `app_user_id`,
`app_role`, `exp`, `iat`).

**Amendemen:** token wajib memuat tambahan:

```json
{
  "iss": "https://<project-ref>.supabase.co/auth/v1",
  "aud": "authenticated",
  "kid": "<APP_JWT_KEY_ID>"
}
```

Header: `{ "alg": "ES256", "typ": "JWT", "kid": "<APP_JWT_KEY_ID>" }`.

**Alasan:** Supabase memvalidasi `iss` terhadap project dan memvalidasi `aud`. Token yang
hanya memuat claim versi dokumen akan **ditolak dengan 401 oleh PostgREST** — seluruh query
browser mati walaupun unit test hijau.

**Yang TIDAK berubah:** `role = "authenticated"`, `app_role`, `app_user_id = users.id`,
`sub = users.id`, masa hidup 30 menit, hanya di memori, dan privat key hanya di Worker.

**Cara trust:** public key di-import ke project Supabase sebagai signing key (memakai `kid`
yang sama). Tidak perlu hosting JWKS.

---

## A4 — Objek database tambahan (fungsi)

**Menggantikan:** `02-DATABASE-SCHEMA-AND-DATA-DICTIONARY.md §15` (urutan migrasi 16 langkah).

**Amendemen:** urutan migrasi diperluas untuk memuat objek berikut, yang **seluruhnya adalah
fungsi, bukan tabel** — sehingga tidak melanggar larangan "report source table" (`§16`) dan
tidak menyimpan data sendiri:

| Objek | Jenis | Alasan keberadaannya |
|---|---|---|
| `normalize_code`, `normalize_payment_identifier`, `app_role`, `is_app_user` | fungsi helper | satu definisi normalisasi, dipakai bersama RLS + RPC |
| `calc_tax_amount` | fungsi | aritmetika tax yang dipersist harus tunggal sumbernya |
| `presensi_page` | RPC baca (SECURITY INVOKER) | urut berdasarkan `total_activity` / `latest_activity` tidak mungkin lewat PostgREST biasa |
| `dashboard_summary` | RPC baca (SECURITY INVOKER) | seluruh KPI wajib mengikuti satu set filter yang sama (`PRD §41`) |
| `tax_report` | RPC baca (SECURITY INVOKER + cek peran) | breakdown 7 dimensi; RLS tidak bisa menolak satu halaman, jadi cek peran ada di dalam fungsi |
| `upsert_order_webhook` | RPC tulis (SECURITY DEFINER) | upsert idempoten + snapshot tax kondisional dalam satu transaksi |
| `checkin_seminar` | RPC tulis (SECURITY DEFINER) | idempotensi seminar bebas race (`ON CONFLICT`) |
| `verify_login`, `admin_create_user`, `change_password` | RPC tulis (SECURITY DEFINER) | A1: hashing dan verifikasi password di database |

**Alasan:** semuanya diperlukan oleh kontrak lain (idempotensi `M01`/`M02`, satu-set-filter
`PRD §41`, penolakan Report Tax untuk staff `04 §1`), tetapi `00 §5` melarang objek yang tidak
tercantum di Data Dictionary. Dicatat di sini supaya tidak dianggap pelanggaran.

**Aturan tetap:** tidak ada tabel baru, tidak ada kolom baru di luar Data Dictionary, dan
fungsi tulis di-REVOKE dari `anon`/`authenticated` (hanya `service_role`).

---

## A5 — Kolom `*_normalized` dihitung database (generated), bukan ditulis pemanggil

**Menggantikan:** cara tulis `02 §2` (`username_normalized`), `§4`/`§5`
(`code_normalized`), `§8` (`identifier_normalized`).

**Amendemen:** keempat kolom tetap ada dengan nama, tipe, `NOT NULL`, dan
`UNIQUE` persis seperti Data Dictionary, tetapi didefinisikan sebagai
`GENERATED ALWAYS AS (...) STORED` dan **tidak dapat ditulis** oleh pemanggil:

```text
users.username_normalized                = lower(trim(username))
products/advertisers/event_types/
sessions_config.code_normalized          = public.normalize_code(code)
payment_fee_rules.identifier_normalized  = public.normalize_payment_identifier(identifier)
```

**Alasan:** `01 §11` dan `(A4)` menuntut **satu** definisi normalisasi yang
dipakai bersama parser, RLS, dan RPC. Kalau kolomnya kolom biasa, setiap jalur
tulis (Worker dengan `service_role`, RPC, script developer) wajib menghitungnya
sendiri; satu kelalaian menghasilkan baris yang tidak pernah cocok dengan parser
— kegagalan yang sunyi dan sangat sulit dilacak. Sebagai generated column,
ketidakcocokan itu mustahil.

**Konsekuensi:** dua fungsi normalisasi (`normalize_code`,
`normalize_payment_identifier`) harus dibuat **sebelum** tabel yang memakainya,
sehingga keduanya berada di `0001_extensions.sql`, bukan `0014`. Keduanya
`IMMUTABLE` dan `search_path`-nya dipaku.

**Yang TIDAK berubah:** tidak ada kolom baru, tidak ada kolom yang hilang, dan
`orders.*` tetap kolom biasa karena nilainya berasal dari parser TypeScript.

---

## A6 — `set_updated_at()` dan trigger `updated_at`

**Menggantikan:** cara `updated_at` diisi pada `02 §2–§9`.

**Amendemen:** satu fungsi trigger `public.set_updated_at()` menetapkan
`updated_at = now()` pada `BEFORE UPDATE` di `users`, `products`, `advertisers`,
`event_types`, `sessions_config`, `payment_fee_rules`, `orders`, `app_settings`.

**Alasan:** alternatifnya adalah menulis `updated_at` di setiap RPC dan di
setiap `UPDATE` yang dilakukan Worker lewat PostgREST. Itu berarti kolom yang
sama dipelihara di banyak tempat, dan satu jalur tulis yang lupa akan
menghasilkan urutan data yang salah tanpa error. Trigger menghilangkan seluruh
kelas bug tersebut. `updated_at` adalah kolom Data Dictionary, jadi tidak ada
kolom baru yang diperkenalkan.

**Yang TIDAK berubah:** `created_at` dan `paid_at` **tidak** ikut disentuh
trigger — keduanya sengaja hanya berubah lewat jalur yang eksplisit
(`upsert_order_webhook`).

---

## A7 — Semantik merge webhook berulang

**Mengisi kekosongan:** dokumen menetapkan webhook berulang harus UPSERT pada
baris yang sama (C02, C14, M01), tetapi tidak menetapkan bagaimana field
opsional digabung.

**Amendemen:** pada `upsert_order_webhook`:

1. `null` pada field opsional kanonik (`customerName`, `phone`, `email`,
   `paymentMethod`, `paymentProvider`, `paymentIdentifier`) berarti
   **"tidak disebutkan"**, bukan "kosongkan" — nilai lama dipertahankan.
2. Blok hasil parsing produk hanya ditulis bila `productRaw` dikirim; itulah
   satu-satunya saat hasil parsing benar-benar berlaku. Saat parse invalid,
   field normalized menjadi `NULL` sesuai `01 §9`.
3. `grossAmount`, `rawStatus`, dan `appStatus` selalu ditulis.
4. `created_at` dan `paid_at` tidak pernah diturunkan setelah terisi.
5. Bila tax dihitung ulang karena `grossAmount` berubah sementara webhook
   **tidak** menyebut identifier pembayaran, pencocokan fee rule memakai
   identifier yang **tersimpan**, bukan `NULL`.

**Alasan:** poin (1) mengikuti preseden yang sudah dikunci di
`packages/shared/src/domain/tax.ts` — di sana identifier `null` juga berarti
"tidak disebutkan", bukan "berubah". Tanpa aturan ini, satu webhook parsial dari
provider akan menghapus data yang sudah benar — persis kegagalan yang dicegah
`shouldRecalculateTax()`.

**Yang TIDAK berubah:** status tetap "yang terakhir menang" (STATE.md O1), dan
`orders.created_at` tetap timestamp terima lokal yang pertama.

---

## A9 — RPC baca tambahan: `orders_page`

**Menambahkan:** objek database baru di luar daftar A4 dan `02 §15`.

**Amendemen:** satu fungsi baca `public.orders_page(...)` (SECURITY INVOKER, hanya
`authenticated` yang boleh mengeksekusi), ditulis di migrasi `0020_orders_page.sql`.

**Alasan:** tabel Master Order sebenarnya dapat dibaca browser langsung lewat
PostgREST, tetapi itu berarti memindahkan **empat** hal ke dalam JavaScript:

1. predikat filter yang sama dengan Dashboard (PRD §41: seluruh angka mengikuti
   satu set filter) — dua salinan yang bisa menyimpang;
2. whitelist kolom sort (CLAUDE.md §15) — di browser ia hanya kepercayaan pada UI,
   sedangkan di fungsi ia ditegakkan server;
3. teks pencarian yang harus disusun menjadi bahasa filter PostgREST — permukaan
   escaping kedua, padahal `packages/api` sudah punya satu;
4. ringkasan Total Result / Paid / Pending, yang harus konsisten dengan barisnya
   dalam satu transaksi.

**Yang TIDAK berubah:** tidak ada tabel atau kolom baru; RLS tetap berlaku
(fungsi SECURITY INVOKER); fungsi ini hanya dapat dibaca `authenticated`, sama
seperti RPC baca lain di A4.

---

## A8 — Nilai warna badge jenis acara (Seminar / Webinar)

**Mengisi kekosongan:** `UI-UX-Design-Guideline-OrderOnline-App.md` §18 menetapkan
"Seminar → purple soft" dan "Webinar → blue soft", tetapi §3 (Color System) **tidak memuat
kedua warna itu**, dan tidak ada nilai hex di mana pun.

**Amendemen:** dua pasang token ditambahkan di `apps/web/src/styles.css`:

```text
--color-webinar: #3b6fd4   --color-webinar-soft: #eaf2ff
--color-seminar: #6d4ad6   --color-seminar-soft: #f1ecff
```

**Alasan:** aturannya ada, nilainya tidak. Saturasi dipilih rendah supaya sejalan dengan soft
tone lain yang sudah ditetapkan (`success-soft`, `warning-soft`, `danger-soft`, `primary-soft`),
karena guideline §18 juga melarang badge dengan saturasi terlalu tinggi.

**Yang TIDAK berubah:** warna semantik lain tetap apa adanya (`#4f46f5`, `#35c96c`, `#ef5b5b`,
`#f5b94c`, dst.), batas pemakaian tiap warna tetap seperti §3, dan "Belum Hadir" sengaja memakai
netral — bukan kuning — karena kuning sudah bermakna Pending dan PRD §107 menegaskan keduanya
kondisi yang berbeda.

---

## VA-1 — Pemetaan payload OrderOnline yang sudah TERVERIFIKASI (dan yang belum)

Status: **sebagian.** Dua sample nyata sekarang ada di repo:

- `docs/Reference-Webhook-Order-From-Checkout-Form`
- `docs/Reference-Webhook-Order-Form-Storefront`

Keduanya **bukan kontrak** — hanya pengamatan. Yang boleh dipakai:

| yang diamati | checkout form | storefront |
|---|---|---|
| bentuk body | `{ type, action, payload }` | dokumen order langsung (tanpa envelope) |
| `type` | `"form"` (di dalam `payload`) | `"storefront"` |
| Order ID | `payload.order_id` (number) | `order_id` (number) |
| status | `payload.status` | `status` |
| payment | `payload.payment.method`, `.status` | `payment.method`, `.status`, `.providers.{name,label,account_name,account_number}` |
| nama/kontak | `customer_data.*` | `customer_data.*` |
| uang | `total_price`, `product_price` | `total_price`, `product_price` |
| waktu | `created_at`/`updated_at` string `"YYYY-MM-DD HH:mm:ss"` | `$date` ISO (Extended JSON) |
| produk | `product_data.name` / `.code` (tunggal) | `products[]` (jamak) |

### Keputusan pengguna, 2026-10-13

| Pertanyaan | Jawaban |
|---|---|
| Dari mana `product_raw` diambil? | **Nama produk di OrderOnline** — pada CO Form: `payload.product_data.name` |
| Pola `KM01SO392 - S1 - Solo` dipakai? | **Ya**, pola itu yang akan diterapkan. Semua produk di OrderOnline akan dinamai konsisten supaya aplikasi dapat membedahnya (event, batch, sesi, kota, pengiklan) |
| Webhook mana yang akan dipakai? | **CO Form** (`{ type, action, payload }`), karena 1 produk = 1 sesi seminar/webinar |

`product_data.code` (contoh `"121"`) BUKAN kode kanonik kita — itu id produk internal
OrderOnline. Yang dibaca hanya `product_data.name`.

### Pemetaan yang DIPAKAI adapter (`packages/api/src/webhooks/adapter.ts`)

Hanya key yang teramati pada sample. Nilai yang tidak ada menjadi `null` — tidak pernah
dicari "yang mirip".

| Kanonik | CO Form | storefront | Catatan |
|---|---|---|---|
| `orderId` | `payload.order_id` | `order_id` | dikirim sebagai angka; teks juga diterima |
| `customerName` | `payload.customer_data.name` | `customer_data.name` | |
| `phone` | `payload.customer_data.phone` | idem | |
| `email` | `payload.customer_data.email` | idem | |
| `productRaw` | `payload.product_data.name` | **`null`** | storefront memuat banyak produk (lihat di bawah) |
| `rawStatus` | `payload.status` | `status` | PRD §52 |
| `paymentMethod` | `payload.payment.method` | `payment.method` | |
| `paymentProvider` | — (tidak ada di CO Form) | `payment.providers.label`, fallback `.name` | |
| `paymentIdentifier` | `paymentProvider` bila ada, jika tidak `paymentMethod` | idem | ↓ lihat konsekuensinya |
| `grossAmount` | `payload.total_price` | `total_price` | termasuk ongkos kirim — lihat catatan |
| `sourceCreatedAt` | `payload.created_at` | `created_at` | |
| `sourceUpdatedAt` | `payload.updated_at` | `updated_at` | |

**Status order, bukan status pembayaran.** `payment.status` (`unpaid`/`paid`) **tidak dipakai
untuk apa pun** dan tidak disimpan. `app_status` diturunkan dari `status` ORDER
(`pending`→Pending, `processing`/`complete`→Paid, `cancelled`→Cancelled — PRD §52). Sudah
diimplementasikan di `packages/shared/src/domain/status.ts` dan diuji C03–C07.

**Konsekuensi `paymentIdentifier` pada CO Form.** Karena CO Form tidak memuat
`payment.providers`, identifier yang dihasilkan adalah `payment.method` **apa adanya**:
`bank_transfer`, `qris`, dan seterusnya. Operator karena itu mendaftarkan identifier di
Konfigurasi Tax dengan nilai yang persis sama — memang itu alur yang diminta `06 §15`
("capture exact canonical payment identifier; add fee rule"). `supabase/seed.sql` sudah
diselaraskan (`bank_transfer`, bukan `bank transfer`) supaya tidak ada tax `unmapped` palsu
saat pengembangan.

**Konsekuensi `grossAmount`.** `total_price` adalah nilai transaksi yang dibayar pelanggan
(termasuk ongkir); `total_product_price` hanya produk. Untuk fee pembayaran, basis yang benar
adalah yang dibayar. Bila ternyata fee seharusnya dihitung dari nilai produk saja, satu baris
di adapter berubah — dan itu perlu keputusan, bukan tebakan.

**Zona waktu.** Format `"2026-09-15 02:31:33"` tidak memuat keterangan zona dan diperlakukan
sebagai **UTC**. Belum terverifikasi apakah platform mengirim waktu lokal (WIB). Dampaknya kecil:
kolom `source_*_at` tidak dipakai untuk filter, sort, maupun perhitungan apa pun —
`orders.created_at` (waktu terima lokal) yang memegang peran itu.
**Diperbarui A24:** data produksi menunjukkan `source_created_at` memang UTC (selisih ~1 detik dari waktu terima),
dan filter tanggal kini memakai `coalesce(source_created_at, created_at)` dalam hari WIB.

### Yang MASIH KURANG sebelum adapter boleh disebut production-ready (`06 §13`)

1. sample status `processing`/`complete` dan `cancelled` — semua sample hanya `pending`.
   Pemetaannya sudah pasti (PRD §52) dan sudah diuji, tetapi belum pernah dilihat bentuk
   payload aslinya: bila provider menaruh data tambahan pada transisi itu, kita tidak tahu;
2. payment method kedua — semua sample hanya `bank_transfer`. **Informasi provider (15 Okt 2026,
   lihat A16):** e-payment dikirim sebagai `payment.method = "instant"`; payload `instant` nyata
   tetap dibutuhkan untuk memastikan bentuknya;
3. **granularitas `paymentIdentifier`** — sebagian terjawab oleh provider: kode channel ada di
   `payment.channels` (`bca_va`, `bri_va`, `bni_va`, `bsi_va`, `permata_va`, `echannel` = Mandiri,
   `gopay`, `ovo`, `dana`, `shopeepay`, `alfamart`, `credit_card`). Adapter memakai kode itu
   bila ada tepat satu; bentuk array nyata (string vs objek) belum terlihat, karena itu isinya
   dicatat di `webhook_logs.summary.payment_channels` dan selain satu kode dikenal identifier
   tetap `instant` + warning `payment_channel_undetermined` (tidak menebak);
4. Order storefront berisi banyak produk. Tidak menghambat selama CO Form yang dipakai
   (keputusan pengguna), tetapi tetap **tidak boleh dikarang** bila order seperti itu muncul.
   Perilaku sekarang: order tersimpan, `product_raw` NULL, parse `invalid`, akses acara ditolak —
   yaitu perilaku yang memang sudah dikontrak untuk produk tak terbaca (01 §9).

### Soal urutan/struktur pola (rekomendasi: JANGAN diubah)

Pertanyaan yang diajukan pengguna: apakah tiap field dipisah `-`, dan apakah urutannya
diubah (mis. Nama Event sebelum Batch)? Rekomendasinya **tetap seperti dokumen**:

1. **Mapping kode → nama sudah configuration-driven**, jadi tidak perlu fitur baru.
   `KM` berarti "Kuliner Masteri" karena ada baris di tabel `products`; `01` karena ada
   baris di `advertisers`; `SO`/`WO` di `event_types`; `S1`/`S2`/`ST` di `sessions_config`.
   Semuanya dapat di-CRUD dari layar Konfigurasi tanpa mengubah kode (CLAUDE.md §4).
   Yang **tidak** dapat dikonfigurasi adalah *struktur* pola — dan itu memang sebaiknya
   tetap begitu.
2. **Pola ini adalah kontrak dengan manusia yang menamai produk di OrderOnline.** Aplikasi
   hanya bisa membedah nama bila penulisannya mekanis. Setiap derajat kebebasan tambahan
   menambah cara manusia menghasilkan string yang akhirnya ditolak parser
   (`product_parse_status = invalid`), dan penolakan itu berarti peserta yang sudah
   membayar kehilangan akses. Struktur yang dapat dikonfigurasi akan membuat aturan
   "kode ambigu = invalid" (K9) jauh lebih sulit ditalar dan sulit diuji.
3. **Generator yang menghapus risiko penulisan tangan.** Menu Product Name Generator
   menghasilkan string ini persis, jadi operator cukup menyalin-tempel ke OrderOnline.
   Keterbacaan string mentah karena itu tidak perlu dibayar dengan mengubah pola.
4. **Mengubahnya berarti menulis ulang parser, generator, dan test**, serta membuat produk
   yang sudah dinamai dengan pola lama tidak lagi terbaca. Itu biaya nyata untuk manfaat
   yang sudah ditutup oleh generator.

Konsekuensi yang harus disadari: bagian `[BATCH]` menempel pada segmen pertama **tanpa
pemisah** (`KM01SO392`), jadi batch wajib berupa deretan karakter tanpa ` - `. Itu sudah
ditangani parser (batch tetap string, `001` tidak kehilangan leading zero) dan sudah diuji.

Bila pengguna tetap ingin struktur lain, itu **perubahan requirement**: harus dicatat di
`AMENDMENTS.md`, diikuti penulisan ulang parser + generator + test, dan sebaiknya dilakukan
sebelum ada produk nyata yang dinamai memakai pola lama.

---

## Blocker (bukan amendemen)

`BLOCKED_BY_EXTERNAL_ORDERONLINE_PAYLOAD` — **sebagian besar terbuka**. Adapter sudah memetakan
seluruh field yang dibutuhkan untuk berjalan (`VA-1`), dan ingestion sudah diuji end-to-end
termasuk idempotensi dan snapshot tax. Yang masih kurang adalah butir 1–3 di `VA-1`: verifikasi
bentuk payload pada transisi status lain, payment method kedua, dan granularitas identifier
untuk fee per bank. Karena itu integrasi webhook **tetap tidak boleh** disebut production-ready
(`06 §13`).


## A10 ? Revisi operasional pengguna, 13 Oktober 2026

Permintaan pengguna menggantikan pembatasan MVP terkait export, sidebar, provisioning, dan retensi:

- Semua tabel memiliki export CSV UTF-8 sesuai filter/pencarian dan sort aktif, mencakup seluruh halaman hasil. Export hanya kolom operasional yang ditampilkan; kredensial tidak pernah diekspor.
- Konfigurasi Zoom memetakan nama produk webinar persis ke URL HTTPS Zoom di app_settings. Link followup adalah /access/{{order_id}}; tetap menggunakan pemeriksaan Paid, parsing produk, dan pencatatan presensi yang sudah ada. Endpoint GET/POST /api/webinar-destinations hanya untuk pengguna aktif. Team boleh memakai menu ini sesuai daftar pembatasan pengguna.
- Add Team hanya untuk Admin Master: daftar profil aman (GET /api/internal/users), tambah username/password/role lewat endpoint provisioning yang sudah ada. Display name awal memakai username. Admin Master dapat membuat ketiga role; ALLOW_MASTER_ADMIN_CREATE_MASTER=true di produksi.
- Label role: master_admin = Admin Master, admin = Admin, staff = Team. Identifier database/JWT tetap agar akun dan sesi lama kompatibel. Admin tidak dapat Add Team; Team tidak dapat Add Team, Konfigurasi Produk, Konfigurasi Tax, Report Tax. Route guard dan menu disabled melengkapi backend/RLS. Pembacaan kode untuk filter/generator tetap tersedia.
- Retensi attendance_events menjadi 60 hari melalui migrasi 0021; master order dan retensi webhook_logs 7 hari tetap. Data yang sudah terhapus sebelumnya tidak dipulihkan.
- Mobile: kontrol dapat membungkus, field mengikuti kontainer, modal dapat digulir, tabel tetap menggulir di dalam kontainernya. Warna, tipografi, dan alur selain revisi ini tetap.


## A11 ? Multi-connection OrderOnline API & Webhook (2026-10-13)

User requested API/webhook settings supporting more than one connection. Admin Master and Admin can create/edit named connections, enable/disable delivery, save a personal access token, test authentication and copy a per-connection webhook URL. Team cannot access these credentials. API tokens are optional for inbound webhooks, encrypted with AES-256-GCM using backend-only INTEGRATION_ENCRYPTION_KEY (base64 32 bytes); retain this key across deployments and back it up securely. Tokens and webhook secrets are excluded from lists and CSV exports. Blank token edits preserve the saved token.

POST https://api.orderonline.id/v1/auth tests the saved personal access token according to https://developers.orderonline.id/reference/auth (checked 2026-10-13). No automatic historical import or remote webhook registration is implied: paste the generated URL into OrderOnline's order webhook settings. Tests discard upstream JWTs and sanitize provider errors.

Migration 0022 adds service-only connection/source tables and a wrapper around existing ingestion. Multiple managed connections cannot overwrite each other's Order IDs. Existing global Order ID participant links and legacy environment-secret webhook remain compatible; legacy webhook order ownership cannot be inferred retroactively. Existing payload/status limitations still apply. Last received time tracks successful managed ingestion. Deployment requires migration 0022 and INTEGRATION_ENCRYPTION_KEY before publishing the new app.


## A12 — Scoped Zoom & Seminar Barcode/QR Ticket Configuration, Full CRUD, and Sidebar Placement (2026-10-13)

Atas permintaan eksplisit pengguna:

1. **Konfigurasi Link Zoom Berjenjang (`/konfigurasi-zoom`)**:
   - Selain pemetaan `product_raw` persis (`webinar_destination::<product_raw>`), `app_settings` kini mendukung aturan cakupan (`webinar_destination::__scope__::<product_code|*>:<batch|*>:<session_code|*>`).
   - Operator dapat mengatur 1 link Zoom untuk semua produk & sesi (`*:*:*`), per produk, per batch, per sesi, atau kombinasinya.
   - Saat peserta membuka `GET /access/:orderId` untuk order `Webinar Online` yang `Paid`, sistem mencari aturan yang paling spesifik (`exact product_raw` > `product+batch+session` > `product+batch` > `product+session` > `product` > `batch+session` > `batch` > `session` > `global *:*:*`).
2. **Konfigurasi Barcode / Tiket QR Seminar (`/konfigurasi-tiket`)**:
   - Menu baru `Konfigurasi Barcode / Tiket` di bawah `KONFIGURASI` (terbuka untuk seluruh role aktif termasuk `Team`, sama seperti `Konfigurasi Zoom`).
   - Menyimpan aturan cakupan tiket seminar (`seminar_ticket::__scope__::<product_code|*>:<batch|*>:<session_code|*>`) berisi info opsional (`venue`, `schedule`, `notes`, `active`) serta menyediakan template link `/access/{{order_id}}` dan fitur **Preview Tiket QR** di browser.
   - Saat peserta membuka `GET /access/:orderId` untuk order `Seminar Offline` yang `Paid`, halaman tiket QR menampilkan `Lokasi`, `Jadwal`, dan `Catatan` dari aturan yang paling spesifik. Drawer detail `Order` dan `Presensi Acara` juga menampilkan pintasan salin/buka link `/access/:orderId`.
3. **Kelengkapan CRUD (Edit & Delete Permanen)**:
   - **Add Team**: Admin Master dapat mengedit (`PATCH /api/internal/users/:id`) dan menghapus permanen (`DELETE /api/internal/users/:id`) member lain (tidak boleh menghapus/menonaktifkan akun sendiri).
   - **Konfigurasi Produk & Tax**: selain tombol `Nonaktifkan`/`Aktifkan` (soft-deactivate), tersedia tombol `Hapus` dengan modal konfirmasi yang memanggil `DELETE /api/config/:resource/:id?permanent=true`. FK `orders.fee_rule_id` diubah menjadi `ON DELETE SET NULL` di migrasi `0023` agar snapshot tax order historis tetap utuh.
   - **Konfigurasi Zoom, Konfigurasi Tiket, dan API & Webhook**: masing-masing dilengkapi tombol `Hapus` dengan modal konfirmasi (`DELETE /api/webinar-destinations`, `DELETE /api/seminar-tickets`, `DELETE /api/integrations/orderonline/:id`).
4. **Penempatan Menu Sidebar**:
   - `Product Name Generator` (`/generator`) dipindahkan dari kategori `KONFIGURASI` ke kategori `OPERASIONAL`.


## A13 — Perbaikan pasca-audit, 14 Oktober 2026

Lengkapnya ada di `docs/Fitur-2.0/09-RUNBOOK-MIGRASI-PRODUKSI.md` dan dok 08 bagian "Audit lanjutan".

1. **Kode tidak boleh mendahului database.**
   - Migrasi 0029 menambah `schema_version()`.
   - CI menahan deploy bila versi database lebih kecil dari migrasi tertinggi.
   - Objek skema yang hilang (`PGRST202`/`PGRST205`/`42883`/`42703`/`42P01`) kini menjadi `503 SCHEMA_OUT_OF_DATE`, bukan 500 bisu.
2. **Remap order unmapped bersifat permanen.**
   - `batch_remap_orders` hanya menyentuh order `invalid`.
   - Nama produk asli order disimpan sebagai alias ke target remap. Tanpa itu, webhook berikutnya (mis. Pending → Paid) mem-parse ulang nama asli dan membatalkan remap, sehingga peserta Paid ditolak.
   - Ini satu-satunya perubahan perilaku produk di A13. Mekanismenya memakai tabel alias yang sudah ada, tanpa kolom baru.
3. **Kode toko koneksi tidak dapat diubah setelah dibuat.** Kode itu menjadi awalan Order ID; mengubahnya akan memecah satu order menjadi dua baris.
4. **Hapus anggota tim memakai RPC `admin_delete_user`.** Role penuh (developer/owner/master_admin) hanya dapat dihapus Developer.
5. **Edit rule Zoom/tiket yang mengganti scope membuang key lama** (`original_key`), sehingga tidak ada rule ganda.
6. **Data trial dihapus total atas keputusan pengguna** (`scripts/wipe-trial-data.mjs`). Kode legacy (`KM`/`BM`) tidak lagi dipertahankan, dan constraint kode ketat 0028 divalidasi penuh.
7. **Kode error kontrak Fitur 2.0 dipakai:** `ROLE_IN_USE`, `SYSTEM_ROLE_CANNOT_BE_DELETED`, `FORBIDDEN_PRODUCT_ACCESS`. `USERNAME_TAKEN`/`IDENTIFIER_TAKEN` dibedakan dari `CODE_TAKEN`.
8. **Masih terbuka (keputusan produk):** sidebar 15 item menyimpang dari CLAUDE.md §5 (10 item).

## A14 — Jenis acara HYBRID, 14 Oktober 2026

Atas permintaan eksplisit pengguna (migrasi `0030_hybrid_event_kind.sql`).

**Konfigurasi.** Ada pilihan **Cara Hadir** ketiga untuk Type: `hybrid`. Satu Order ID Hybrid yang Paid berlaku untuk dua jalur.

**Link peserta `/access/[KODE/]{order_id}`:**
- Halaman tiket QR tampil seperti seminar, ditambah tombol **"Gabung via Zoom"** yang mengarah ke link yang sama dengan `?via=zoom`.
- Tombol hanya muncul bila link Zoom untuk order itu sudah dikonfigurasi. Sumbernya Konfigurasi Zoom, dengan aturan cakupan yang sama seperti webinar.
- Order Seminar Offline mengabaikan `?via=zoom`. Order Webinar Online tetap langsung diarahkan ke Zoom.

**Presensi:**
- Check-in di lokasi tetap satu kali per order (`attendance_type='seminar'`, idempoten).
- Setiap klik Zoom tercatat sebagai baris baru (`attendance_type='webinar'`).
- Peserta dianggap **hadir bila ada salah satu**. Aturan ini sudah dipakai presensi, dashboard, dan laporan (`has_attendance`), jadi tidak ada perubahan query.

**Validasi:**
- `checkin_seminar` dan pencarian Scan QR menerima order Seminar Offline maupun Hybrid.
- Rule Zoom berbasis nama produk menerima produk Online maupun Hybrid.

**Skema.** Tidak ada tabel atau kolom baru. Yang diperluas hanya `event_types.kind` (`hybrid`) dan `orders.event_type` (`Hybrid`).

**Perbaikan ikutan.** Pilihan filter "Event Type" di Order, Presensi, dan Dashboard kini memakai nilai yang benar-benar tersimpan di order (Seminar Offline/Webinar Online/Hybrid), bukan nama baris konfigurasi. Sebelumnya, Type dengan nama lain (mis. "Workshop") tidak pernah cocok saat difilter.

## A15 — Platform Fee, E-payment Fee Tax, dan laporan uang hanya order Paid (15 Oktober 2026)

Atas permintaan eksplisit pengguna (migrasi `0031_platform_fee_and_epayment_tax.sql`).

**Potongan per order.** Semua komponen disimpan sebagai snapshot dan dibulatkan 2 desimal. Mengubah tarif tidak mengubah order lama.

| Komponen | Rumus | Kapan |
|---|---|---|
| E-payment Fee (`tax_amount`, kolom lama) | flat Rp, atau % dari gross | rule metode bayar cocok |
| E-payment Fee Tax (`epayment_tax_amount`) | flat Rp, atau % dari E-payment Fee (mis. PPN 1% untuk VA) | rule punya tipe+nilai |
| Platform Fee (`platform_fee_amount`) | PLATFORM FEE % global × gross | order **Paid** dan rule dicentang "Kena Platform Fee" |
| Net | gross − tiga potongan di atas | |

**Konfigurasi.**
- PLATFORM FEE (%) adalah satu nilai global di Konfigurasi Tax, disimpan di `app_settings` dengan key `fee_setting::platform_fee_percent`.
- Tiap metode pembayaran memiliki Nama, Identifier, centang Platform Fee, E-payment Fee (flat/%), dan E-payment Fee Tax (flat/%, opsional).
- Form menampilkan contoh perhitungan untuk order Rp100.000, memakai rumus yang sama dengan server (`calculateFees` di shared).

**Kapan dihitung.**
- Aturan hitung ulang 01 §12 tetap berlaku.
- Ditambah satu kondisi: perhitungan ulang juga terjadi saat order **berubah menjadi Paid**. Dengan begitu platform fee memakai tarif saat order dibayar.

**Laporan.**
- Report Tax dan nominal Dashboard (Gross, potongan, Net) hanya menjumlahkan order **Paid**.
- Leads, Pending, dan Cancelled di Dashboard tetap menghitung semua status.
- Label Blueprint dipertahankan. "Total Tax" di Report Tax sekarang berarti jumlah ketiga potongan, dan rinciannya ditampilkan di sebelahnya.

**Batasan.** Penentuan VA, QRIS, atau bank transfer dilakukan lewat identifier dan centang per rule, bukan deteksi otomatis. Sampel webhook nyata yang tersedia baru `bank_transfer` (VA-1).

## A16 — Kode metode bayar OrderOnline dan katalog Konfigurasi Tax (15 Oktober 2026)

Sumber: informasi provider OrderOnline yang diteruskan pengguna. Migrasi `0032_payment_methods_catalog.sql`.

**Identifier (adapter webhook).**
- Bank transfer: `payment.method = "bank_transfer"`, sehingga identifier `bank_transfer`. Bila storefront mengirim `providers.label`, label itu yang dipakai.
- E-payment: `payment.method = "instant"`, dan identifier diambil dari kode di `payment.channels`.
- Daftar kode channel: `credit_card`, `bsi_va`, `bca_va`, `bni_va`, `bri_va`, `permata_va`, `echannel` (Mandiri; kodenya hanya `echannel`), `gopay`, `ovo`, `dana`, `shopeepay`, `alfamart`.
- Hanya dipakai bila `channels` berisi tepat satu kode dari daftar ini. Selain itu identifier tetap `instant`. Daftar ada di `packages/shared/src/domain/payment-channels.ts`.

**Katalog.** Migrasi menulis 14 metode bayar dalam keadaan nonaktif dengan nilai 0, tanpa menimpa rule yang sudah ada. Isinya bank_transfer, 12 channel di atas, dan cadangan `instant`.
- Platform Fee dicentang untuk semua metode kecuali bank_transfer.
- E-payment Fee Tax awal 1% untuk VA (termasuk `echannel`).
- Operator menyalakan tiap metode lewat toggle dan mengisi nilainya.

**Fee kombinasi.**
- E-payment Fee boleh Flat, Persentase, atau Persentase + Flat (`percentage_flat` = gross × persen + `fee_flat_value`).
- Bagian flat dibekukan di `orders.fee_flat_value_snapshot`.
- E-payment Fee Tax tetap flat atau persentase.

**UI.**
- Kode metode dipilih dari daftar, tidak diketik bebas.
- Baris diurutkan sesuai katalog.
- Status aktif berupa toggle on/off di baris.

**Masih menunggu.** Payload `instant` nyata untuk memastikan bentuk `channels`. QRIS tidak ada di daftar provider; di Midtrans biasanya masuk `gopay`, sehingga dipastikan dari transaksi nyata.

## A17 — Pemetaan order dikunci walau alias dihapus (16 Oktober 2026)

Keputusan pengguna: alias produk tetap boleh dihapus, tetapi order yang sudah terpetakan tidak boleh menjadi Unmapped pada webhook berikutnya. Migrasi `0034_keep_order_mapping.sql`.

**Pengecualian terhadap aturan "parse invalid → kolom NULL" (CLAUDE.md §4).** Bila webhook berikutnya untuk order yang **sudah valid** membawa nama produk yang **sama** (tanpa membedakan huruf besar/kecil dan spasi tepi) dan hasil parse-nya invalid, misalnya karena alias sudah dihapus:
- pemetaan produk, pengiklan, tipe, batch, sesi, dan kota dipertahankan;
- status, pembayaran, dan potongan tetap diperbarui seperti biasa;
- `webhook_logs.payload_sanitized.mapping_kept = true`.

**Tetap mengikuti hasil parse:**
- order dengan nama produk yang **berbeda** (produk memang berganti);
- order **baru** dengan nama yang aliasnya sudah dihapus. Order seperti ini menjadi Unmapped.

## A18 — Kapasitas database, batas list 500 baris, default tanggal 30 hari (16 Oktober 2026)

**Kapasitas (Supabase Free, batas 500 MB).** Benchmark lokal dengan 20.000 order sintetis yang realistis lewat `upsert_connected_order`, semua migrasi aktif:

| Komponen | Ukuran | Masa simpan |
|---|---|---|
| Order (data + 29 indeks, termasuk 9 GIN trigram untuk pencarian, + baris sumber toko) | **±3,2 KB per order** | permanen |
| Log webhook | ±0,5 KB per webhook | 7 hari (cron) |
| Presensi | kecil per baris | 30 hari (cron) |

Database dasar di produksi ±13 MB. Setelah dikurangi ruang log webhook 7 hari dan cadangan aman 20%, kapasitas **±120.000 order dengan aman**, dan batas keras di sekitar **150.000 order**. Lewat dari 500 MB, Supabase membuat database read-only. Mulai rencanakan upgrade ke Pro (8 GB, ±2 juta order) atau arsip order lama saat ukuran database mendekati **400 MB** (Dashboard Supabase → Database → Usage).

**Batas list.**
- Pagination Order dan Presensi hanya bisa dibuka sampai **500 baris**: 10 halaman × 50, atau 5 × 100 (`MAX_LIST_ROWS`).
- Guard ada di server: `orders_page`/`presensi_page` → `DF011 PAGE_LIMIT` (0035). Order Unmapped juga ditolak setelah halaman 10.
- Kartu ringkasan tetap menampilkan total asli, dan UI menyarankan mempersempit filter.
- Export CSV tidak dibatasi.

**Default tanggal.**
- Dashboard, Order, Presensi, dan Report Tax dibuka dengan **30 Hari Terakhir**. "Clear All" kembali ke 30 hari.
- "Semua tanggal" masih bisa dipilih manual: lewat preset di panel tanggal, atau ✕ pada chip tanggal.

## A19 — Tiket QR disederhanakan, jumlah tiket, stempel check-in (16 Oktober 2026)

**Jumlah tiket.**
- `orders.quantity` (0036): bilangan bulat 1–10000, default 1.
- Sumbernya CO Form `payload.customer_data.quantity`; angka dalam string ikut dikonversi.
- Nilai tidak wajar (0, negatif, pecahan, teks) dari adapter menjadi `null` (tidak menebak). `null` berarti nilai tersimpan dipertahankan.
- RPC menolak quantity tidak valid dengan `INVALID_PAYLOAD`. Storefront tidak dipetakan (VA-1).

**Halaman tiket peserta** (`/access/:orderId`). Urutan tetap:
1. Nama Peserta (besar)
2. Order ID (sekali)
3. Produk
4. Batch
5. Kota
6. Sesi
7. Catatan (opsional)
8. QR
9. **N TIKET** (besar)

Yang tidak lagi ditampilkan: nama pengiklan, label jenis acara, dan Order ID besar di bawah QR.

**Sesudah check-in.**
- Semua info tetap tampil. QR diganti stempel **CHECK-IN BERHASIL** beserta waktu (WIB).
- Skrip `ticket-qr.js` memeriksa ulang halaman yang sama tiap 15 detik (GET tanpa efek samping; CSP ditambah `connect-src 'self'`) dan memuat ulang ketika muncul `data-checked-in="true"`.
- Tidak ada endpoint baru.

**Hybrid.** Tombol penuh **JOIN SECARA ONLINE (ZOOM)**. Tombol hanya muncul bila link Zoom dikonfigurasi.

**Scanner.**
- Respons check-in membawa `quantity`.
- Kartu hasil scan menampilkan jumlah tiket besar.
- Toast: "Check-in berhasil · N tiket" / "Sudah check-in sebelumnya · N tiket".

**Konfigurasi Barcode / Tiket.**
- Isinya cakupan (produk/batch/sesi) + **Catatan Opsional** saja. Lokasi, Jadwal, dan Aktif dihapus.
- Nilai lama yang sudah tersimpan diabaikan dan tidak dihapus.
- Aturan tiket tidak pernah lagi menolak peserta Paid (cabang "tiket nonaktif" dihapus).
- Konfigurasi Zoom tidak berubah.

## A20 — Role Advertiser: hanya order hasil iklannya sendiri (16 Oktober 2026)

**Kebutuhan.** Role baru **Advertiser** (`advertiser`):
- Seperti Pimpro: hanya produk yang ditugaskan (atau Semua Produk).
- Tambahan: hanya order dengan **kode pengiklan miliknya**. Produk dengan beberapa pengiklan tidak tercampur.
- Pimpro tidak berubah: tetap level produk dan melihat semua pengiklan di produknya.

**Keputusan pengguna.**
- 1 akun = 1 pengiklan (master Pengiklan).
- Produk dipilih seperti Pimpro.
- Yang terlihat = produk terpilih **DAN** `orders.advertiser_code` = kode pengiklannya.

**Implementasi (0037).**
- `users.advertiser_id` (FK `advertisers`, restrict) dengan CHECK: role `advertiser` ⇔ pengiklan terisi.
- Pengiklan yang dipegang akun dihitung "dipakai" (`master_is_used`), jadi tidak bisa dihapus atau diganti kodenya.
- Izin awal role = salinan izin Pimpro saat migrasi. Tetap bisa diubah di Konfigurasi Role.
- `actor_can_order(actor, product_code, advertiser_code)` / `can_access_order` dipasang di RLS `orders`. Presensi, Dashboard, Order, Report Tax, dan export ikut otomatis.
- `checkin_seminar` memakai pemeriksaan yang sama. Worker mencerminkannya (`ProductAccess.advertiserCode`, `productFilter`, `assertOrderAccess`) untuk scanner search dan check-in.
- Akun Advertiser hanya melihat pengiklannya sendiri di dropdown filter dan Product Name Generator (RLS `advertisers`).
- Order Unmapped tidak bisa dibuka akun Advertiser, karena order itu belum punya kode pengiklan.
- Add Team: pilihan **Pengiklan** muncul dan wajib diisi hanya untuk role Advertiser.

**Keamanan.** `admin_create_user`/`admin_update_user` versi 0024 ternyata masih bisa dieksekusi `PUBLIC`. Versi itu dihapus; versi baru hanya untuk `service_role`.

**Catatan.** Konfigurasi Zoom/Tiket tetap level produk. Role Advertiser bawaan tidak punya izin `config.*` (sama dengan Pimpro).

## A21 — Label role mengikuti Konfigurasi Role (16 Oktober 2026)

- Add Team menampilkan label lama "Team" (dari A10), padahal di Konfigurasi Role role itu bernama "Staff (Legacy)".
- Sumber nama role sekarang satu: `app_roles.name` (Konfigurasi Role).
  - Add Team mengambil nama dari `/api/roles`, untuk pilihan role maupun tabel.
  - Sidebar memakai `profile.role_name` dari server.
- Label A10 "staff = Team" dan "master_admin = Admin Master" diganti menjadi nama di Konfigurasi Role. ID role tidak berubah.
- Mengganti nama role di Konfigurasi Role otomatis mengubah labelnya di semua tempat.

## A22 — Status Scanner Stick berdasarkan data yang benar-benar diterima (16 Oktober 2026)

- Dulu mode Scanner Stick langsung menampilkan "SCANNER STICK AKTIF", padahal belum ada alat yang tersambung.
- Scanner USB/Bluetooth dikenali browser sebagai keyboard ("keyboard wedge"). Browser tidak bisa mendeteksi keyboard yang tersambung (WebHID memblokir perangkat keyboard).
- Status sekarang (`useScannerStick`):
  - **Menunggu scanner**: belum ada data dari alat. Petunjuk: scan QR apa saja untuk tes koneksi.
  - **Scanner terhubung**: halaman menerima tembakan scan secepat alat (rata-rata jeda ≤ 60 ms per karakter, minimal 4 karakter, diakhiri Enter), plus jam scan terakhir. Ketikan tangan tidak mengubah status.
  - **Halaman tidak fokus**: jendela/tab lain sedang aktif, jadi ketikan scanner tidak sampai ke halaman ini.
- Pemrosesan check-in tidak berubah.
- Lepasnya alat tidak bisa dideteksi browser. Status "terhubung" berarti pernah menerima scan di sesi halaman ini; jam scan terakhir yang menjadi petunjuk.

## A23 — Ringkasan Presensi tanpa izin Dashboard + QR Tes Scanner (16 Oktober 2026)

**Ringkasan Presensi.**
- Masalah: kartu Hadir/Belum Hadir/Attendance Rate di halaman Presensi memakai `dashboard_summary` yang mewajibkan izin Dashboard. Akun dengan izin Presensi saja (mis. Staff) melihat tabel, tetapi kartunya error "Anda tidak memiliki akses ke data ini".
- RPC baru `presensi_summary` (0038) cukup dengan izin `operasional.presensi`. Filter dan definisinya sama (Hadir dihitung dari order Paid yang punya presensi).
- RPC ini hanya mengembalikan `paid`, `sudah_hadir`, `belum_hadir`, `attendance_rate`. Angka keuangan Dashboard tetap butuh izin Dashboard.
- Scope produk/pengiklan ikut RLS.

**QR Tes Scanner.**
- Tombol "QR Tes Scanner" di halaman Scan QR menampilkan QR berisi `DVFLOW-TES-SCANNER`, bisa juga diunduh untuk dicetak.
- Payload ini dikenali sebelum parsing Order ID: tidak dikirim ke server dan tidak mencatat presensi, jadi bisa dipindai berulang.
- Hasilnya "QR tes terbaca". Pada mode Scanner Stick, scan ini sekaligus mengubah status menjadi "Scanner terhubung" (A22).

## A24 — Filter tanggal: tanggal order OrderOnline dalam hari WIB (16 Oktober 2026)

**Temuan.** Hari ini OrderOnline mencatat 54 leads, sedangkan aplikasi menampilkan 45.
- Tidak ada webhook yang gagal: 85 webhook hari ini, semuanya `accepted`.
- Database berisi 54 order dengan tanggal order hari ini.

**Penyebab 1: batas hari UTC.** Filter `o.created_at >= $2::date` dievaluasi di zona sesi database (UTC).
- Akibatnya "hari ini" baru mulai pukul 07:00 WIB.
- 10 order antara 00:00–06:59 WIB masuk ke hari sebelumnya, termasuk 4 order Paid (31 → 27).

**Penyebab 2: tanggal terima, bukan tanggal order.** `created_at` adalah waktu order diterima aplikasi.
- Contoh: `MTIX-283503758` dibuat di OrderOnline 12 Okt tetapi baru tersinkron 16 Okt, sehingga terhitung di 16 Okt.

**Perbaikan (0039).**
- Semua RPC baca dengan filter tanggal sekarang memakai `coalesce(source_created_at, created_at)` dengan batas 00:00–24:00 Asia/Jakarta: `orders_page`, `export_orders_page`, `presensi_page`, `export_presensi_page`, `dashboard_summary`, `presensi_summary`, `tax_report`.
- Ditambah indeks ekspresi `orders_order_date_idx`.
- Urutan default tabel tetap `created_at`.

**Catatan status.** "Paid" di aplikasi = status order `processing`/`complete` (PRD §52). OrderOnline dapat menampilkan order `processing` sebagai "unpaid" di sisi pembayaran. Karena itu Paid aplikasi bisa lebih besar daripada "paid" OrderOnline. Hari ini: 30 vs 27, dengan 3 order processing yang di OrderOnline masih unpaid.

## A25 — Jumlah Tiket di Dashboard (16 Oktober 2026)

- **Leads** = jumlah Order ID (tidak berubah).
- **Paid** = jumlah Order ID berstatus `processing`/`complete` (tidak berubah). Tidak pernah dobel: 1 Order ID = 1 baris, dan perubahan `processing` → `complete` hanya memperbarui baris yang sama.
- **Jumlah Tiket** (baru) = total `orders.quantity` (A19) dari order Paid, yaitu tiket terjual. Keputusan pengguna: order Pending/Cancelled tidak dihitung. `dashboard_summary` (0040) mengembalikan `paid_tickets`.
- **Batasan data lama:** order yang belum menerima webhook lagi sejak 0036 masih bernilai default 1, karena log webhook lama tidak menyimpan quantity. Nilainya otomatis benar saat order itu menerima webhook berikutnya. Mulai A25, `quantity` ikut dicatat di `webhook_logs`.

## A26 — Koreksi jumlah tiket order lama dari nominal: SEKALI JALAN (16 Oktober 2026)

- **Keputusan pengguna:** isi jumlah tiket order lama dari nominal, **hanya sekali ini**. Ke depan jumlah tiket selalu dari webhook (`customer_data.quantity`, A19). Nominal **tidak** dipakai untuk menghitung tiket di kode mana pun.
- **Rumus satu kali:** `floor(gross_amount / 150000)`. Harga tiket saat itu 150.000; kode unik transfer 3 digit ikut terbuang oleh pembulatan ke bawah.
- **Batasan:** hanya menaikkan nilai yang lebih kecil dari hasil hitung, jadi nilai dari webhook tidak ditimpa.
- **Pelaksanaan:** dijalankan langsung ke produksi dalam satu transaksi (bukan migrasi, supaya tidak terulang di database lain). Backup lokal ada di `.local-backups/quantity-backfill-*.json`. Skrip dihapus setelah dijalankan.
- **Hasil:** 2 order diubah dari 1 menjadi 2 tiket, keduanya masih Pending: `MTIX-283753354` (300.371) dan `MTIX-283760387` (300.000). Tidak ada order bernominal di bawah 150.000.

## A27 — Link peserta selalu memakai kode toko (16 Oktober 2026)

- **Keputusan awal** (Fitur 2.0 dok 07, A13): Order ID disimpan `KODE-nomor` dan link peserta `/access/{kodeToko}/{{order_id}}`, supaya order dua toko tidak pernah tertukar. Server dan halaman API & Webhook sudah mengikutinya.
- **Celah yang ditemukan:**
  - Konfigurasi Zoom dan Konfigurasi Tiket masih menampilkan template lama `/access/{{order_id}}`.
  - Drawer detail Order dan Presensi membuat link `/access/MTIX-283…`.
- **Perbaikan:**
  - Kedua halaman konfigurasi menampilkan satu link `/access/{KODE}/{{order_id}}` per koneksi OrderOnline aktif. Daftar Zoom dan Tiket kini mengembalikan `stores`: hanya nama dan kode, tanpa token atau secret.
  - Drawer membuat `/access/MTIX/283818331` (`participantAccessPath`). Order lama tanpa kode toko tetap `/access/<order_id>`.
- **Kompatibilitas:** link lama `/access/<nomor>` tetap dilayani hanya bila nomor itu unik di semua toko. Bila bentrok, link ditolak "tidak ditemukan", tidak pernah menebak toko.

## A28 — Bar filter seragam & default "Hari Ini" (17 Oktober 2026)

- **Satu komponen** `StandardFilterBar` untuk Dashboard, Order, Presensi, dan Report Tax. Susunannya:
  - **Baris 1:** Cari (bila ada) · Tanggal · kontrol tampilan (Report Tax: "Kelompokkan per").
  - **Baris 2:** Produk · Pengiklan · Seminar & Webinar · Batch · Sesi · Kota · filter khusus halaman (Order: Status, Payment method; Presensi: Hadir/Belum Hadir).
  - **Baris 3:** chip filter aktif · Clear All.
- Semua kontrol selebar 190px; di layar sempit selebar layar. "More Filters" di Order dihapus, jadi tidak ada filter yang tersembunyi.
- Default tanggal semua halaman bertanggal = **Hari Ini** (menggantikan 30 Hari Terakhir dari A18). Clear All kembali ke Hari Ini. Preset lain dan "Semua tanggal" tetap bisa dipilih.

## A29 — Peserta OTS: bayar di lokasi seminar (17 Oktober 2026)

**Keputusan pengguna.**
- Fitur tersendiri, tidak disambungkan ke order Pending: lokasi ramai, dan mencari nama terlalu lama.
- Pembayaran cukup dicatat di dvflow; OrderOnline tidak disentuh.
- Peserta langsung hadir.
- Data yang dicatat: nominal + metode bayar.
- Salah input bisa diedit langsung.

**Model data (0041).** Setiap pendaftaran OTS adalah satu order baru:
- `orders.source = 'ots'`, Order ID `OTS-000001` dari sequence `ots_order_seq`;
- Paid, `quantity = 1`, `gross = net = nominal`, tanpa e-payment fee, pajak, maupun platform fee;
- metode `ots_tunai` / `ots_transfer` / `ots_qris`; petugas di `ots_collected_by`;
- langsung check-in seminar dengan sumber `seminar_ots`.

Karena tersimpan sebagai order biasa, OTS otomatis masuk Leads, Paid, Jumlah Tiket, Gross/Net, Presensi, Report Tax, scope produk, dan filter tanggal.

**Pengecualian aturan.** "No Master Order edit/delete" tidak berlaku untuk order `source = 'ots'`:
- Edit lewat `save_ots_registration` (izin `action.ots`).
- Hapus lewat `delete_ots_registration` (izin `action.ots` + `action.delete_master`).
- Order OrderOnline tetap tidak bisa diedit atau dihapus.
- Webhook menolak menimpa order OTS.

**Keamanan dan izin.**
- Kode toko `OTS` dicadangkan (constraint di `orderonline_connections.slug`), sehingga Order ID OTS tidak pernah tabrakan dengan toko (A27).
- Izin baru `action.ots` ("Pendaftaran OTS") diberikan ke Manajer dan Admin; role lain diatur lewat Konfigurasi Role.
- Order OTS tidak punya pengiklan, jadi tidak terlihat oleh akun Advertiser (A20).

**UI.** Tidak ada menu baru. Halaman Scan QR punya tombol **Peserta OTS** yang membuka drawer berisi:
- form dengan pilihan Acara (dari order seminar/hybrid 30 hari terakhir); acara dan nominal diingat per perangkat;
- Nama, No WA (opsional), Nominal, dan Metode;
- daftar **OTS hari ini** (total nominal, nama petugas) dengan tombol Edit/Hapus.

Order/Presensi menampilkan badge OTS. Detail order OTS tidak menampilkan link tiket.

## A30 — Tampilan Apps Lapangan di HP (17 Oktober 2026)

**Keputusan pengguna.**
- Tampilan seperti aplikasi hanya untuk petugas lapangan: role **Pimpro, Staff, Member**.
- Diatur lewat izin **"Tampilan Apps Lapangan"** (`ui.field_app`) yang bisa dicentang atau dilepas di Konfigurasi Role.
- Role lain tidak mendapat opsi ini dan tetap memakai tampilan web responsif, termasuk di HP. Tidak perlu PWA/install.

**Izin (0042).**
- `ui.field_app`, modul "Tampilan", default dicentang untuk pimpro/staff/member.
- `save_role_permissions` menolaknya untuk role lain, dan role master tidak pernah menerimanya walaupun "semua izin".
- Worker memberi pesan "hanya untuk role Pimpro, Staff, dan Member". Konfigurasi Role hanya menampilkan checkbox ini untuk tiga role tersebut.

**Kapan aktif.** Role ∈ {pimpro, staff, member} **dan** izin dicentang **dan** layar < 768px.

**Kerangka.** `FieldAppShell`:
- header ringkas, konten selebar layar, safe-area iPhone;
- tab bawah **Presensi · OTS · [SCAN] · Cari Peserta · Akun**, dengan tombol Scan besar di tengah; tab tanpa izin tidak tampil;
- halaman di luar tab (mis. Dashboard) diarahkan ke Scan.

**Layar.**
- **Scan:** tanpa tombol OTS dan pencarian manual (keduanya punya tab sendiri).
- **OTS** `/ots`: `OtsPanel` layar penuh.
- **Cari Peserta** `/cari-peserta`: `ManualSearch` + kartu hasil; logika sama dengan Scan lewat `useCheckin`.
- **Presensi:** kartu, bukan tabel; filter dilipat di balik tombol "Filter (n)"; KPI sebaris.
- **Akun:** profil, password, **Buka tampilan web lengkap** (preferensi per perangkat, kembali lewat tombol "Tampilan aplikasi"), dan Logout.

**Sidebar tidak berubah.** `/ots` dan `/cari-peserta` adalah layar lapangan, bukan menu sidebar baru; keduanya dijaga `RoleGuard` (`action.ots`, `action.manual_checkin`).

## A31 — Filter Kota & Batch tidak membedakan huruf besar/kecil (18 Oktober 2026)

- **Laporan pengguna:** filter Kota membedakan "Solo" dan "solo".
- **Penyebab:** tujuh RPC baca (`orders_page`, `export_orders_page`, `presensi_page`, `export_presensi_page`, `dashboard_summary`, `presensi_summary`, `tax_report`) memakai `o.city = $9` dan `o.batch = $7`, yaitu sama persis. Data produksi sendiri sudah konsisten; masalahnya ada pada teks filter yang diketik bebas.
- **Perbaikan (0043):** `lower(btrim(o.city)) = lower(btrim($9))` dan hal yang sama untuk batch, sehingga konsisten dengan Payment method yang sejak awal mengabaikan huruf besar/kecil.
- Pencocokan tetap utuh, bukan sebagian: "Sol" tidak menemukan "Solo". Frontend dan Worker tidak berubah.

## A32 — Batch berbagai panjang & cakupan Zoom/Tiket (18 Oktober 2026)

**Pertanyaan pengguna:** batch bisa 1, 2, 3, 4 karakter atau lebih. Apakah aman?

**Hasil uji parser:**
- Awalan kode berlebar tetap: produk 4 huruf + pengiklan 2 digit + tipe 2 huruf, dikunci `MASTER_CODE_RULES`. Seluruh sisa blok kode menjadi batch, tanpa batas panjang.
- Terbaca benar: `5`, `58`, `392`, `1001`, `123456`, `001` (nol di depan utuh), dan `58A`, juga tanpa spasi atau dengan huruf kecil.
- Batch kosong ditolak.
- Dikunci di `packages/shared/test/batch-length.test.ts`.

**Aturan tetap:** batch adalah teks, jadi `058` ≠ `58` (CLAUDE.md §4). Penulisan batch di nama produk OrderOnline harus konsisten.

**Penyamaan cakupan Zoom/Tiket:**
- Batch pada cakupan dicocokkan tanpa membedakan huruf besar/kecil (`candidateSettingKeys` dan penyimpanan memakai huruf besar), sehingga `58a` = `58A`, konsisten dengan filter (A31).
- Batch cakupan kini boleh huruf/angka, maksimal 10 karakter. Sebelumnya hanya angka, sehingga batch seperti `58A` tidak bisa dibuatkan aturan.
- Aturan lama tidak terpengaruh, karena batch produksi berupa angka.

## A33 — Nol di depan batch diabaikan (18 Oktober 2026)

**Keputusan pengguna.** Menggantikan CLAUDE.md §4 ("batch harus teks agar `001` tidak kehilangan nol") dan aturan A32 "058 ≠ 58".
- Nol **di depan** batch tidak berarti: `058` = `0058` = `00058` = `58`.
- Nol di tengah/belakang tetap berarti: `508`, `580`, `100`, `101`.

**KHUSUS batch.**
- Kode pengiklan tetap 2 angka dengan nol di depan (`01`, `02`, …). Parser memotong awalan berlebar tetap (produk 4 + pengiklan 2 + tipe 2) **sebelum** menormalkan sisanya, sehingga pengiklan tidak pernah tersentuh.
- Kode sesi, produk, Order ID, kode toko, dan payment identifier juga tidak berubah.

**Satu definisi di dua lapisan.**
- TypeScript: `normalizeBatch()` di `packages/shared/src/domain/text.ts`.
- SQL: `public.normalize_batch()` (0044).
- Aturannya: trim → hapus nol di depan selama masih ada karakter sesudahnya → huruf besar. `000` menjadi `0`, tidak pernah kosong.

**Dipakai di:**
- Parser (batch order dari webhook). `product_raw` tetap disimpan apa adanya.
- Product Name Generator (`058` menghasilkan `…SO58 - …`).
- Cakupan Zoom/Tiket (aturan `058` = `58`).
- Filter Batch di tujuh RPC baca (0044).
- Pengaman: `update orders` menormalkan batch lama; di produksi saat migrasi 0 baris berubah, karena belum ada batch diawali 0.

**Pemisah ` - `** tetap penanda tiga bagian **[kode+batch] - [sesi] - [kota]**. Penulisan tanpa spasi juga dibaca. Nama kota tidak boleh mengandung ` - ` (generator menolaknya). `Solo-Baru` tanpa spasi tetap aman.

## A34 — OTS cepat untuk meja registrasi (20 Oktober 2026)

**Keputusan pengguna.** Form OTS dibuat untuk meja registrasi acara tatap muka yang ramai, tanpa dropdown 200 produk.

**Konteks acara — sekali per perangkat.**
- Produk dipilih lewat pencarian/combobox (kode atau nama), bukan dropdown panjang.
- Pilihan **Acara Terakhir** (order seminar/hybrid 30 hari terakhir) mengisi produk + batch + sesi + kota sekaligus.
- Batch, sesi, dan kota wajib. Batch disimpan lewat `normalize_batch` (`058` = `58`).
- Konteks diingat per perangkat; ditampilkan sebagai satu baris `Meja: ...`.
- Jenis acara OTS selalu `Seminar Offline`.

**Data peserta.**
- Nama, No HP, Jumlah Tiket, Harga per tiket, dan Metode.
- Harga per tiket memakai 4 preset UI: 99.000, 100.000, 149.000, 150.000.
- Jumlah tiket 1–100; total bayar = harga × jumlah tiket.
- Metode memakai kode OTS yang sudah ada: `ots_tunai`, `ots_transfer`, `ots_qris` dengan label Tunai / Bank Transfer / QRIS. Bukan identifier fee OrderOnline (`bank_transfer`/`instant`).
- Simpan = order OTS Paid, `quantity = N`, `gross = net = harga × N`, langsung check-in `seminar_ots`.

**Akses baca konfigurasi (0046).** `can_read_configuration()` juga menerima `action.ots`, sehingga role yang hanya diberi izin OTS tetap bisa memuat daftar produk/sesi untuk form. Ini bukan izin menulis konfigurasi; produk tetap dibatasi `can_access_product`.

**RPC (0045).**
- `save_ots_registration` menerima `p_quantity` dan `p_unit_price` (dua parameter default di akhir).
- Pemanggil lama (11 argumen) tetap bisa memanggil fungsi yang sama selama masa transisi.
- Server menghitung ulang total dari harga satuan × jumlah tiket; total dari browser tidak dipercaya.
- Order OTS tetap tanpa e-payment fee, tax, atau platform fee.

**Edit.** OTS lama dengan nominal di luar 4 preset menampilkan opsi sementara `Tersimpan: Rp X` agar nominal tidak berubah diam-diam.

## A35 — Export Meta Conversion Audience (20 Oktober 2026)

**Keputusan pengguna.** Export data konversi untuk Meta Ads dari halaman Order, mengikuti filter yang aktif.

**Perilaku.**
- Tombol baru **Export Meta (Paid)** di samping Export CSV pada tabel Order. Tidak ada menu baru.
- Filter tanggal, pencarian, produk, pengiklan, jenis acara, batch, sesi, kota, dan payment method tetap berlaku.
- `app_status` selalu **dipaksa Paid**. Pending/Cancelled tidak pernah masuk file, walaupun tabel sedang menampilkannya.
- Kalau filter Status = Pending/Cancelled, tombol dinonaktifkan karena hasilnya pasti kosong.
- Format mengikuti `docs/Reference-Meta-Conversion-Audience-Format.md`:
  `order_id,fn,email,phone,ct,country,value,currency,event_name,event_time,data_processing_options`.
- CSV UTF-8 tanpa BOM, tanpa formula guard `'` (agar `+62` tidak rusak), plaintext (Meta yang menghash).
- Baris tanpa email dan tanpa No HP dilewati.
- Izin tetap `action.export_data`. Tidak ada migrasi database untuk fitur ini.

**Keamanan.** File contoh asli berisi PII dan sudah dihapus dari repo setelah formatnya dicatat di dokumen referensi. File export tidak boleh di-commit.


## A36 — Role legacy Admin Master & Staff dihapus (22 Oktober 2026)

**Keputusan pengguna.** Role `master_admin` ("Admin Master (Legacy)") dan `staff` ("Staff (Legacy)") dihapus. Keduanya sisa role MVP yang di-seed ulang di 0024 hanya untuk kompatibilitas. User-nya dipindah ke role yang setara.

**Pemetaan (migrasi 0047).**
- `master_admin` → `owner`. Aksesnya identik: penuh, semua produk, kelola Role & Tim, tanpa Reset Data.
- `staff` → `member`. User eks-Staff **ikut checklist izin Member yang sekarang**. Izin tidak digabung; perbedaannya dicatat di `RAISE NOTICE` migrasi.
- Penugasan produk per-user (`user_product_access`, `has_all_product_access`) tidak berubah. Sesi tetap berlaku karena role dibaca ulang dari database pada request berikutnya (0027).

**Keamanan.** ID `master_admin` dihapus dari semua daftar role penuh yang di-hardcode (`actor_has_permission`, `actor_can_product`, `save_role_permissions`, `admin_*_user`, `isMasterAdminRole`). Tanpa itu, role kustom baru ber-ID `master_admin` akan otomatis mendapat akses penuh.

**Lain-lain.**
- Tingkat "Master Admin" sekarang = `developer` atau `owner`. `scripts/create-master-admin.mjs` membuat akun `owner`.
- `ui.field_app` (A30) hanya untuk `pimpro` dan `member`.
- Klaim JWT `app_role = master_admin | admin | staff` di dokumen MVP (CLAUDE.md §8, 01/04) sudah digantikan role dinamis Fitur 2.0. Klaim itu hanya informasi; otorisasi selalu dari database.
- Deploy tertahan oleh `check-schema-version` sampai 0047 diterapkan di database produksi.

## A37 — Report Spend Iklan (22 Oktober 2026)

**Kebutuhan pengguna.**
- Pengiklan melaporkan biaya iklan per **batch**, lalu apps menghitung performanya dari order realtime.
- Satu batch mencakup semua sesi (seminar maupun webinar) dengan produk + kode pengiklan + batch yang sama.
- Diakses oleh akun Advertiser (hanya pengiklannya sendiri, A20) dan role managerial.

**Keputusan pengguna.**
- **Input:** pilih produk, isi batch, rentang tanggal (default kemarin s/d kemarin, karena yang dilaporkan H-1; bisa diubah dan dirapel beberapa hari), dan biaya iklan.
- **Pajak Iklan (PPN):** PPN tiap akun iklan berbeda, jadi pengiklan mengisinya per report dalam persen (mis. 11; 0 bila tanpa PPN). Spend yang diinput adalah angka **sebelum PPN**. Pajak = Spend × PPN%, Total Spend = Spend + Pajak. Form mengisi otomatis PPN dari report terakhir pengiklan itu.
- **Siapa:** input hanya role Advertiser. Role lain hanya melihat; role yang boleh melihat dipilih lewat checklist Konfigurasi Role. Checkbox "Input Biaya Iklan" hanya muncul untuk role Advertiser.
- **Order yang dihitung:** tanggal order (WIB, A24) di dalam rentang report.
  - Leads = jumlah Order ID (semua status).
  - Paid = order di rentang itu yang statusnya Paid **sekarang** (live; ikut naik bila order Pending dibayar belakangan).
  - Omzet = gross order Paid.
- **Turunan:** Profit/Boncos = Omzet − Total Spend (spend + PPN). Persentase = Profit ÷ Total Spend × 100 (total spend 0 → "-").
- **Data kosong:** tidak ada order = **0**, tidak pernah "tidak valid".
- **Rentang bertumpuk** (produk + batch + pengiklan sama): muncul notif "Tanggal, produk, dan batch sudah ada" dengan tombol **Cek Report** (tampilkan report yang ada) dan **Tambahkan Data Ini** (tetap simpan).
- **Total:** spend, PPN, dan Total Spend dijumlahkan; setiap order dihitung **sekali** walau tercakup beberapa report.
- **Koreksi:** Advertiser bisa edit dan hapus report miliknya sendiri.
- **Belum termasuk:** dashboard level produk + batch + semua pengiklan. Tata letaknya dibahas terpisah.

**Implementasi (0048).**
- Tabel baru `ad_spend_reports` (Data Dictionary §12a). Batch disimpan ternormalisasi (A33). Produk/pengiklan yang punya report dianggap dipakai (`master_is_used`).
- Izin baru:
  - `operasional.report_spend` "Report Spend Iklan".
  - `action.input_spend` "Input Biaya Iklan", dibatasi ke role `advertiser` di `save_role_permissions` (seperti `ui.field_app`) dan tidak ikut diberikan otomatis ke developer/owner.
  - Keduanya diberikan bawaan ke role `advertiser`.
- RPC `save_ad_spend_report` / `delete_ad_spend_report` (service_role, lewat Worker) mewajibkan akun memegang pengiklan. Cek tumpang tindih memakai advisory lock per (pengiklan, produk, batch).
- RPC baca `ad_spend_report` (security definer): scope produk + pengiklan diterapkan ulang persis seperti RLS, karena role yang hanya punya izin report ini tidak lolos RLS `orders`.
- `can_read_configuration()` ditambah `operasional.report_spend` supaya dropdown produk terbaca.
- Worker: `POST/PATCH/DELETE /api/ad-spend-reports` (API Contract §12a), error `AD_SPEND_OVERLAP` (409) dan `AD_SPEND_NOT_FOUND` (404).

**Menu baru.** "Report Spend Iklan" di seksi OPERASIONAL, setelah Product Name Generator (perubahan sidebar atas permintaan pengguna).

**Catatan deploy.** Deploy tertahan oleh `check-schema-version` sampai 0048 diterapkan di database produksi.

## A38 — Pengelompokan menu sidebar (23 Oktober 2026)

**Permintaan pengguna.** Menu sudah banyak (18 item untuk Owner/Developer), jadi sidebar dikelompokkan ulang per
alur kerja. Ini menggantikan urutan/seksi sidebar di CLAUDE.md §5 dan 05 §K02. Route, izin, dan halaman **tidak**
berubah; hanya urutan dan judul seksi. Gaya: judul seksi saja (tanpa accordion), semua menu langsung terlihat.

| Seksi | Item |
|---|---|
| (tanpa judul) | Dashboard Resume |
| ACARA | Scan QR, Presensi Acara |
| ORDER | Order, Order Unmapped |
| LAPORAN & PAJAK | Report Spend Iklan, Report Tax, Konfigurasi Tax |
| PRODUK & ACARA | Konfigurasi Produk, Product Name Generator, Konfigurasi Zoom, Konfigurasi Barcode / Tiket |
| SISTEM | Add Team, Konfigurasi Role, API & Webhook, Reset Data |
| AKUN | Profil, Logout |

Seksi yang semua itemnya tidak boleh diakses role tersebut tetap disembunyikan (mis. Manajer/Admin bawaan tidak
melihat LAPORAN & PAJAK dan SISTEM).

**Catatan operasional (23 Oktober 2026).** Run GitHub Actions lama milik `b630774` (A36, dulu gagal di cek skema)
di-re-run setelah deploy `2d19aef`, sehingga production kembali ke kode A36 (tanpa Report Spend Iklan dan sidebar
A38). `deploy.yml` kini menolak deploy bila commit yang dibangun bukan ujung `main` saat itu. Bila deploy tertahan
cek skema, terapkan migrasi lalu picu deploy baru (push/`workflow_dispatch`), **jangan** re-run run lama.

## A39 — Resume Batch: tiket Paid per sesi (24 Oktober 2026)

**Kebutuhan pengguna.** Satu batch berisi beberapa sesi: seminar (mis. 4 kota → 6 sesi) atau webinar (mis. 4 sesi).
Dibutuhkan resume jumlah peserta tiap sesi dari **semua pengiklan**. Ini mengisi catatan A37 "dashboard level
produk + batch + semua pengiklan".

**Keputusan pengguna.**
- **Metrik:** hanya **tiket Paid** = `sum(orders.quantity)` order Paid (definisi sama dengan Jumlah Tiket, A25).
- **Tampilan:** tabel total per sesi + kota (semua pengiklan + OTS); klik sesi → drawer rincian per pengiklan.
- **Menu baru:** "Resume Batch" di seksi ACARA setelah Presensi Acara (perubahan sidebar atas permintaan pengguna).

**Perilaku.**
- Filter wajib Produk + Batch (batch ternormalisasi, A33); opsional Jenis acara. Tanpa filter tanggal.
- Baris = (sesi, kota, jenis acara); kota tidak membedakan huruf (A31). Urut S1, S2, …, S10 lalu kota.
- Hanya order `product_parse_status = 'valid'`. Sesi tanpa tiket Paid tidak tampil (tidak ada daftar jadwal sesi di konfigurasi).
- Order OTS tampil sebagai baris "OTS" di rincian (tidak punya pengiklan, A29).
- Scope: produk per akun; akun Advertiser hanya melihat ordernya sendiri (A20), jadi angkanya bukan total semua pengiklan.

**Implementasi (0049).**
- Izin `operasional.resume_batch` "Resume Batch", bawaan untuk Manajer dan Admin; role lain lewat Konfigurasi Role.
- RPC baca `batch_session_summary(p_product_code, p_batch, p_event_type)` (security definer): scope diterapkan ulang
  lewat `actor_can_order`, karena role yang hanya punya izin ini tidak lolos RLS `orders`. Produk/batch kosong → `INVALID_ARGUMENT`.
- `can_read_configuration()` ditambah `operasional.resume_batch` supaya dropdown produk terbaca.
- Tidak ada tabel/kolom baru dan tidak ada endpoint Worker baru (baca langsung lewat RPC).

**Catatan deploy.** Deploy tertahan `check-schema-version` sampai 0049 diterapkan di database produksi.

**Revisi urutan (0050, 24 Oktober 2026).** Atas permintaan pengguna, baris dikelompokkan per **kota** (abjad), lalu
sesi S1, S2, …, S10 di dalam kota; kolom Kota dipindah ke paling kiri. Hanya urutan yang berubah.

## A40 — Hapus massal Order Unmapped (24 Oktober 2026)

**Permintaan pengguna.** Order Unmapped bisa dipilih lewat checklist lalu dihapus sekaligus. Penghapusan otomatis
90 hari tetap dipakai.

**Perilaku.**
- Tombol **Hapus (n)** muncul di samping "Petakan Terpilih" saat ada order dicentang, hanya bagi pemegang izin
  `action.delete_master`. Ada modal konfirmasi sebelum menghapus.
- Hanya order yang **masih** unmapped (`product_parse_status = 'invalid'`) yang dihapus, beserta presensi dan sumber
  tokonya. Order yang sudah ter-mapping di antara memilih dan menekan Hapus dilewati (`skipped_count`).
- Order yang dihapus bisa muncul lagi bila OrderOnline mengirim webhook baru untuk order itu.
- **Pengecualian aturan "No Master Order delete"** ini hanya berlaku untuk order unmapped. Order ter-mapping tetap
  tidak bisa dihapus.

**Izin.** `operasional.order_unmapped` + `action.delete_master` + akses semua produk; dicek di Worker dan diulang di RPC.

**Retensi otomatis 90 hari: tidak berubah.** Cron `dvflow_unmapped_orders_retention` (0026, setiap hari 03:45 UTC)
menjalankan `purge_expired_unmapped_orders(90)`: order unmapped yang diterima lebih dari 90 hari lalu (`created_at`)
dihapus beserta presensinya. Dicek di produksi 24 Okt 2026: aktif, run terakhir `succeeded`.

**Implementasi (0051).** RPC `delete_unmapped_orders(p_actor_id, p_order_ids)` (service_role saja; baris dikunci
`for update` supaya remap/webhook bersamaan tidak memetakan order di tengah penghapusan). Endpoint
`POST /api/orders/unmapped/delete` (API Contract §12b).

## A41 — Retensi presensi kembali 30 hari (24 Oktober 2026)

Atas permintaan pengguna, retensi `attendance_events` kembali ke **30 hari** sesuai CLAUDE.md §4. Ini menggantikan
60 hari dari A10 (migrasi 0021). Migrasi 0052 memperbarui job `dvflow_attendance_retention` (tetap 03:17 UTC).
- Master Order tidak terhapus; hanya baris presensi yang lebih tua dari 30 hari.
- Saat diterapkan (24 Okt 2026) tidak ada presensi produksi yang berumur lebih dari 30 hari, jadi tidak ada data yang hilang.

## A42 — Produk webinar: label "Kota / Live Zoom" + halaman tunggu link Zoom (25 Oktober 2026)

**Konfigurasi produk webinar: tidak berubah.** Pola `KODE - SESI - KOTA` tetap wajib untuk webinar:
- **Sesi** memakai kode yang terdaftar: S1, S2, … untuk webinar multi-sesi, atau mis. `ST` (Sesi Tunggal). Sesi tetap
  dipakai untuk memilih link Zoom (aturan cakupan produk+batch+sesi) dan untuk Resume Batch.
- **Kota** adalah teks bebas dan tidak dipakai untuk mencari link Zoom. Untuk webinar, isi dengan teks yang konsisten,
  mis. `Live Zoom`.

Input kota pada Product Name Generator, Alias Produk, dan Remap Order Unmapped kini berlabel **"Kota / Live Zoom"**.
Label lain tidak berubah (OTS seminar, kolom tabel, drawer).

**Halaman tunggu webinar.** Order Webinar Online yang Paid dan produknya valid, tetapi link Zoom-nya belum dikonfigurasi,
kini mendapat halaman yang menenangkan, bukan halaman error. Isinya:
- maskot DVFLOW dari halaman login, tanpa logo Meta Ads;
- nama peserta;
- Order ID;
- teks "Halo, Link Zoom akan bisa diakses mendekati jadwal pelaksanaan webinar. Jadi tenang saja yaa 😊".

Perilaku 01 §15 tetap: status 503 (kode `WEBINAR_DESTINATION_NOT_CONFIGURED`), tidak ada presensi, tidak ada
redirect. Halaman ini memakai CSP tanpa skrip dan hanya memuat nama + Order ID (04 §12).

Order yang tidak dikenal, belum Paid, atau produknya invalid tetap mendapat halaman error lama. Apps tidak menyimpan
jadwal acara, jadi halaman tidak menyebut tanggal/jam.

## A43 — Report Spend Iklan: tiket Paid per sesi × pengiklan (26 Oktober 2026)

**Permintaan pengguna.** Di bawah card Report Spend Iklan ditampilkan tabel jumlah peserta tiap sesi dan tiap pengiklan.

**Keputusan pengguna.**
- **Bentuk:** matriks. Baris = Kota + Sesi + Jenis acara, kolom = tiap pengiklan + Total, baris Total di bawah.
- **Metrik:** tiket Paid = `sum(orders.quantity)` order Paid (definisi A25, sama dengan Resume Batch A39).
- **Cakupan:** order yang sama dengan card: order yang tercakup report spend sesuai filter (produk + pengiklan +
  batch + tanggal order WIB dalam rentang report). Tiap order dihitung sekali walau tercakup beberapa report.

**Perilaku.**
- Urutan baris: kota (abjad, tidak membedakan huruf A31), lalu S1, S2, …, S10 (sama dengan 0050).
- Sesi tanpa tiket Paid tidak tampil; pengiklan tanpa tiket di satu sesi tampil 0.
- Akun Advertiser hanya melihat kolom pengiklannya sendiri (A20); scope produk per akun tetap berlaku.
- Tabel list report spend tetap di bawahnya, tidak berubah.

**Implementasi (0053).** RPC `ad_spend_report` (signature sama) mendapat kunci baru `sessions`
(`tickets`, `advertisers[]`, `rows[]`). `summary` dan `rows` tidak berubah. Tidak ada tabel/kolom/endpoint baru.

**Catatan deploy.** Deploy tertahan `check-schema-version` sampai 0053 diterapkan di database produksi.

## A44 — Akun Advertiser: produk dikontrol bersama (26 Oktober 2026)

**Permintaan pengguna.** Satu produk/event bisa punya beberapa pengiklan dan dikontrol bersama. Setiap pengiklan
di produk yang sama boleh saling melihat hasil iklan produk itu, tetapi tidak melihat produk yang tidak ia pegang.
Contoh: pengiklan 1 memegang A+B, pengiklan 2 memegang A+C. Di A keduanya saling lihat; di B hanya pengiklan 1 yang
melihat, di C hanya pengiklan 2.

**Keputusan pengguna.**
- Berlaku di **semua menu** (Order, Presensi, Dashboard, Resume Batch, Report Spend, Scanner/check-in, export).
- "Memegang produk" = produk yang dicentang di Add Team (akses produk akun yang sudah ada).
- Akun Advertiser **Semua Produk** melihat semua pengiklan di semua produk.

Ini **menggantikan** aturan A20 "hanya order dengan kode pengiklan miliknya" untuk membaca data. Scope baca akun
Advertiser kini level produk, sama seperti Pimpro. Catatan A39 "angkanya bukan total semua pengiklan" tidak berlaku
lagi.

**Tetap.**
- 1 akun = 1 pengiklan (`users.advertiser_id`).
- Input, edit, dan hapus Report Spend hanya untuk pengiklan akun sendiri. Report pengiklan lain terlihat tanpa tombol Edit/Hapus.
- Product Name Generator hanya menawarkan pengiklan akun sendiri.
- Order Unmapped dan alias produk tetap tertutup bagi akun Advertiser.

**Implementasi (0054).**
- `actor_can_order` = `actor_can_product` (signature tetap). RLS `orders`/presensi, `checkin_seminar`, dan
  `batch_session_summary` ikut otomatis.
- RLS `advertisers` dan `ad_spend_reports` tidak lagi dibatasi pengiklan akun.
- `ad_spend_report` tanpa batas pengiklan akun; flag `own` tetap ada.
- Worker: `allowsOrder`/`productFilter` hanya memeriksa produk.
- Report Spend menampilkan filter Pengiklan juga untuk akun Advertiser.

**Catatan deploy.** Deploy tertahan `check-schema-version` sampai 0054 diterapkan di database produksi.

## A45 — Report Spend Iklan: Jumlah Tiket di kartu & kolom Total Tiket (27 Oktober 2026)

**Permintaan pengguna.** Kartu "Paid" diganti "Jumlah Tiket". Angka Paid (jumlah Order ID) memang bisa berbeda dari
tabel sesi (jumlah tiket = `sum(quantity)`) — mis. 8 order Paid berisi 9 tiket karena satu order berisi 2 tiket.

**Keputusan pengguna.**
- Kartu: Total Spend, Profit/Boncos, Leads, **Jumlah Tiket**, Total Omzet, % Profit/Boncos. Kartu Paid dihapus.
- Tabel tiket per sesi tidak berubah: Kota, Sesi, Jenis, per pengiklan, Total (jumlah tiket).
- Tabel list report menambah kolom **Total Tiket** setelah Paid.

**Perilaku.**
- Kartu Jumlah Tiket = `sessions.tickets`: `sum(quantity)` order Paid, tiap order dihitung sekali walau tercakup
  beberapa report (A25/A43). Nilainya selalu sama dengan baris Total tabel sesi.
- Total Tiket per report = `sum(quantity)` order Paid report itu, baris-level seperti Leads/Paid/Omzet per report.
- Tidak ada tabel/kolom database baru; `summary` dan `sessions` RPC tidak berubah.

**Implementasi (0055).** `ad_spend_report` menambah kunci `tickets` di tiap baris `rows`; `schema_version()` = 55.

**Catatan deploy.** Deploy tertahan `check-schema-version` sampai 0055 diterapkan di database produksi.

## A46 — Performa / Analitik + perbandingan pengiklan (27 Oktober 2026)

**Permintaan pengguna.** Dua kebutuhan baru:
1. Di Report Spend Iklan, saat filter Produk + Batch dipilih, tampilkan **perbandingan performa antar pengiklan**
   untuk produk dan batch tersebut.
2. Menu baru **Performa / Analitik** yang menampilkan **setiap pengiklan secara individual** (bukan total gabungan
   semua pengiklan), dengan kartu metrik, grafik garis harian/bulanan/tahunan, dan track record bulan ke bulan
   serta tahun ke tahun.

**Keputusan pengguna.**
- **Report Spend:** kartu “Perbandingan Pengiklan” muncul saat Produk + Batch dipilih. Isinya satu baris per
  pengiklan dengan spend, PPN, total spend, leads, paid, tiket, omzet, profit, ROI, cost/tiket, dan share tiket.
  Angka memakai report/order yang sama dengan KPI di atasnya, sehingga total baris = summary.
- **Level 1 Performa:** area berisi **semua pengiklan** (toggle Kartu/Tabel), bukan KPI agregat semua pengiklan.
  Setiap kartu menampilkan 7 metrik: Spend, Omzet, Profit/Boncos, Closing Rate, Tiket Terjual, ROAS, dan Top 2
  Produk. Klik kartu/baris → detail pengiklan.
- **Level 2 Performa:** 7 kartu metrik, **dua grafik garis kecil** (Uang: Spend vs Omzet; Volume: Tiket vs Leads),
  tabel periode dengan Δ vs periode sebelumnya dan Δ vs tahun lalu, Top 2 Produk, breakdown produk dan batch.
- **Metrik:** Spend diprorata harian; Omzet = `sum(gross_amount)` order Paid; Profit = Omzet − (Spend + PPN);
  **Closing Rate = Tiket ÷ Leads** (boleh >100% bila satu order berisi beberapa tiket); **ROAS = Omzet ÷
  (Spend + PPN)**; **Top 2 Produk berdasarkan tiket terjual** (`sum(quantity)` Paid), omzet sebagai info pendukung.
  Tiket/omzet hanya order Paid; leads semua status. Tiket/omzet memakai **semua order Paid** pengiklan, dengan
  indikator coverage berapa tiket yang tercakup report spend.
- **Periode default:** Bulan Berjalan. Granularitas otomatis: ≤31 hari Harian, 32 hari–24 bulan Bulanan, >24 bulan
  Tahunan; bisa dioverride.
- **Izin:** `operasional.analytics`, default Manajer + Admin; role lain dapat dicentang di Konfigurasi Role.
  Owner/Developer otomatis. Advertiser, Pimpro, Staff, dan Member tidak mendapat default.
- **Tanpa library chart baru:** grafik memakai SVG native. Tabel tetap menjadi fallback aksesibilitas.

**Catatan konsistensi angka.**
- Report Spend tetap menampilkan **nilai report penuh** bila rentangnya beririsan dengan filter (perilaku A37).
  Halaman Performa memakai **porsi harian di dalam rentang** yang dipilih. Contoh: report 28 Agu–3 Sep, filter
  September → Report Spend Rp 7.000.000, Performa Rp 3.000.000 (3/7).
- Report yang bertumpuk tetap dijumlahkan seperti summary Report Spend.
- Data spend historis baru ada sejak A37 (22 Okt 2026); bulan sebelumnya menampilkan tiket/omzet dengan spend “—”
  dan indikator coverage, bukan nol yang menyesatkan.
- Bucket bulan/tahun yang belum penuh (mis. bulan berjalan) ditandai “sebagian”; Δ dan YoY-nya ditampilkan “—”
  agar tidak membandingkan periode parsial dengan periode penuh.

**Implementasi (0056).**
- Izin `operasional.analytics` + seed Manajer/Admin; `can_read_configuration()` ditambah izin ini agar dropdown
  produk/pengiklan terbaca.
- `ad_spend_report` menambah kunci `comparison` (`totals`, `rows[]`); `summary`, `rows`, `sessions` tidak berubah.
- RPC baru `advertiser_performance(p_advertiser_code, p_product_code, p_batch, p_date_from, p_date_to, p_granularity)`:
  mode dashboard (tanpa advertiser) mengembalikan `advertisers[]` + `top_products`; mode detail mengembalikan
  `summary`, `rows[]` (dengan `prev`/`yoy`), `products[]`, `batches[]`, `top_products[]`.
- Scope produk lewat `actor_can_product` (A44); order OTS (tanpa pengiklan) tidak masuk analitik pengiklan.
- **Tidak ada index baru di migrasi ini.** `orders` adalah tabel produksi yang aktif ditulis; index khusus analitik
  dibuat terpisah dengan `CREATE INDEX CONCURRENTLY` bila volume data menuntut. Query memakai index yang sudah ada.
- `schema_version()` = 56.

**Catatan deploy.** Deploy tertahan `check-schema-version` sampai 0056 diterapkan di database produksi. Migrasi
bersifat aditif: tidak ada DROP, DELETE, atau perubahan data.

## A47 — Sidebar accordion (27 Oktober 2026)

**Permintaan pengguna.** Daftar menu sidebar semakin panjang (19 item). Menu dikelompokkan dan **anak menu baru
muncul setelah judul grup diklik**.

**Keputusan pengguna.** Accordion grup dulu; konsolidasi halaman menjadi tab tidak dilakukan sekarang.

**Perilaku.**
- Dashboard Resume tetap langsung terlihat. Seksi berjudul (ACARA, ORDER, LAPORAN & PAJAK, PRODUK & ACARA, SISTEM,
  AKUN) menjadi tombol grup.
- Hanya **satu grup terbuka** pada satu waktu; klik judul menutup/membuka.
- Grup dari halaman aktif otomatis terbuka saat halaman dimuat atau berpindah.
- Status grup yang terbuka disimpan di `localStorage` (`dvflow.sidebar.open`); bila penyimpanan diblokir, sidebar
  tetap bekerja.
- Tombol memakai `aria-expanded`/`aria-controls`; tetap bekerja di drawer HP.
- Route, izin, label item, dan urutan item **tidak berubah**. Ini menggantikan gaya A38 “judul seksi saja tanpa
  accordion”.

**Implementasi.** `navigation.ts` menambah `collapsible`; `Sidebar.tsx` merender grup; test navigasi dan sidebar
diperbarui. Tidak ada perubahan database.

## A48 — Performa / Analitik: scope pengiklan per role (28 Oktober 2026)

**Permintaan pengguna.**
1. Admin, Manajer, dan role di atasnya melihat seluruh pengiklan.
2. Advertiser hanya melihat performa pengiklannya sendiri.
3. Pimpro melihat analitik semua pengiklan di produk yang dicentang.

**Keputusan pengguna.**
- Pembatasan “hanya dirinya” **hanya berlaku di halaman Performa / Analitik**.
- A44 tetap berlaku di Order, Presensi, Dashboard, Report Spend, export, dan check-in: akun Advertiser masih
  boleh membaca order semua pengiklan di produk yang sama.
- Report Spend **tidak diubah**, termasuk kartu Perbandingan Pengiklan.
- Pimpro melihat **semua** pengiklan yang punya data di produknya (bukan pilihan sebagian pengiklan).

**Perilaku.**
- Izin `operasional.analytics` tetap menjadi gerbang menu. Default: Manajer + Admin (0056), ditambah Advertiser
  + Pimpro (0057). Owner/Developer otomatis. Role lain dapat dicentang di Konfigurasi Role.
- Scope data ditentukan dari akun, bukan dari checkbox role:
  - akun dengan `users.advertiser_id` → hanya kode pengiklan itu;
  - akun tanpa pengiklan → scope produk lewat `actor_can_product`;
  - Owner/Developer dan akun “Semua Produk” → seluruh pengiklan sesuai scope produknya.
- Akun Advertiser yang memanggil detail pengiklan lain ditolak `DF006 FORBIDDEN`.
- Halaman Performa untuk Advertiser langsung menampilkan detail pengiklannya; filter Pengiklan dan tombol
  “Semua pengiklan” disembunyikan.
- Untuk Pimpro/akun berproduk terbatas, pilihan dropdown Pengiklan diambil dari hasil RPC (pengiklan yang punya
  data di produknya), bukan dari seluruh tabel `advertisers`.

**Implementasi (0057).**
- Migrasi `0057_analytics_advertiser_scope.sql` menambah default izin Advertiser + Pimpro dan mengganti RPC
  `advertiser_performance` dengan filter pengiklan akun. Tidak ada tabel/kolom/index baru.
- `PerformancePage.tsx` membaca `profile.advertiser_code`, `has_all_product_access`, dan
  `allowed_product_codes`; `advertiser_performance` tetap menjadi satu-satunya sumber angka.
- Test: `supabase/tests/27_analytics_scope.sql` dan tambahan di `apps/web/test/performance.test.tsx`.
- `schema_version()` = 57.

**Catatan deploy.** Deploy tertahan `check-schema-version` sampai 0057 diterapkan di database produksi.

## A49 — Revisi tampilan tabel, Add Team, dan sidebar (28 Oktober 2026)

**Permintaan pengguna.**
1. Hapus badge “Tertinggi” di tabel Perbandingan Pengiklan karena urutan sudah menunjukkan peringkat.
2. Baris “Total” pada tabel dibuat berbeda dari baris data: lebih tinggi, tetap bold, ukuran font sama.
3. Kolom “Akses Produk” di Add Team tidak perlu menampilkan nama pengiklan; tag produk harus proporsional
   saat akun memegang banyak produk.
4. Menu sidebar sulit dibaca: font terlalu kecil, warna tidak aktif terlalu pucat, hover kurang jelas.

**Perilaku.**
- **Report Spend:** badge “Tertinggi” dihapus. Urutan tabel (Tiket/Omzet/Profit/ROI/Spend) tetap menentukan
  peringkat.
- **Baris Total:** memakai komponen bersama `TableTotalRow`; padding vertikal 14px (baris data 8px, ±1,75x),
  font tetap 13px, teks bold, latar `primary-soft` lembut, dan garis atas 2px. Diterapkan pada tabel Tiket Paid
  per Sesi dan Perbandingan Pengiklan (Report Spend) serta Resume Batch.
- **Add Team:** info “Pengiklan: …” dihapus dari kolom Akses Produk dan dari export kolom tersebut; info tetap
  tersedia di modal Edit Member. Maksimal 4 badge produk ditampilkan; sisanya menjadi badge netral
  `+N produk` dengan daftar lengkap di `title`. Akun “Semua Produk” tetap satu badge. Export CSV tetap memuat
  seluruh kode produk.
- **Sidebar:** item menu dan header grup memakai 12px; header grup memakai `text-ink` dan tracking 0.06em; semua
  teks menu/accordion memakai `ink`; hover item `primary` 30%; hover header grup `primary` 15%; item aktif tetap
  gradien indigo + teks putih. Lebar sidebar tetap 230px; padding item dan tracking tipis disesuaikan agar label
  terpanjang tetap satu baris.

**Implementasi.**
- `apps/web/src/ui/Table.tsx` (`TableTotalRow`), `ReportSpendPage.tsx`, `ResumeBatchPage.tsx`,
  `TeamPage.tsx`, `Sidebar.tsx`.
- Test: `report-spend.test.tsx`, `team-advertiser.test.tsx`, `sidebar-accordion.test.tsx`.
- Tidak ada perubahan database/API.

## A50 — Delegasi Manajemen Tim (28 Oktober 2026)

**Permintaan pengguna.** Manajer tim boleh menambah anggota baru dan mengatur akses produk anggota tersebut.

**Keputusan.**
- Pemegang `team.manage` dapat membuka Add Team, melihat daftar tim, dan menambah anggota.
- Role yang boleh diberikan: `Member`, `Pimpro`, `Advertiser`, dan role kustom yang permission-nya subset dari pemberi. `Owner`, `Developer`, `Manajer`, dan `Admin` diblokir.
- Produk yang boleh diberikan: hanya produk yang juga dipegang pemberi. “Semua Produk” hanya untuk akun dengan akses semua produk.
- Edit/hapus akun dan Konfigurasi Role tetap Developer/Owner.
- Username tetap unik case-insensitive untuk semua akun, termasuk yang nonaktif.

**Implementasi (0058).** `actor_has_permission` tidak lagi mengecualikan `team.manage`; `config.roles` tetap master-only. Helper `actor_can_assign_role` + `actor_can_assign_products`; `admin_create_user` mendukung `team.manage` dengan batas di atas. `save_role_permissions` menolak `config.roles` untuk non-master. API menyesuaikan `GET/POST /api/internal/users` dan `GET /api/roles`; Test API + pgTAP.

**Catatan deploy.** Deploy tertahan `check-schema-version` sampai 0058 diterapkan.

## A51 — Performa / Analitik: tiga grafik soft line (28 Oktober 2026)

**Permintaan pengguna.** Hapus tabel periode di bawah grafik; ganti dengan grafik garis soft: Spend x Waktu, Omzet x Waktu, Profit x Waktu.

**Perilaku.**
- Tabel “Periode” dihapus dari halaman detail.
- Tiga grafik memakai bucket waktu yang sama dengan filter (harian/bulanan/tahunan).
- Garis tipis/transparan (`soft`), bukan garis solid tebal.
- Profit negatif didukung; garis nol ditampilkan.
- Grafik lama Uang dan Volume digantikan.

**Implementasi.** `PerformancePage.tsx` menghapus `PeriodTable`; `TrendChart` mendukung domain negatif + prop `soft`. Test halaman diperbarui. Tidak ada perubahan database.

## A52 — Halaman Status Produk dan Status Pengiklan (28 Oktober 2026)

**Permintaan pengguna.**
- Menu **Status Produk**: semua produk + pengiklan yang memegang + status `Active`, `In-Active`, `On-Hold`, `Upcoming`.
- Menu **Status Pengiklan**: semua pengiklan + produk yang dipegang + status `In-House`, `Freelance`, `Intern`, `Resign`.
- Mapping produk-pengiklan hanya label, tidak mempengaruhi akses/order/report.
- Resign menutup akses akun login; status aktif kembali membuka akses.

**Implementasi (0059).**
- Kolom `products.status` dan `advertisers.status` dengan CHECK.
- `products.status` mengendalikan `active` (`Active` = tersedia).
- Tabel `product_advertisers` (label only) + seed dari histori order/report.
- Permission `operasional.product_status` + `operasional.advertiser_status` (default Manajer + Admin).
- RPC `product_status_list`, `advertiser_status_list`, `set_product_status`, `set_advertiser_status`, `set_product_advertisers`, `set_advertiser_products`.
- `set_advertiser_status('Resign')` menonaktifkan semua user terkait dan mencabut sesi; status aktif kembali mengaktifkan user terkait.
- Halaman baru memakai section sidebar **STATUS**; mapping dapat diubah lewat modal Atur Pengiklan/Atur Produk.
- `can_read_configuration()` ditambah izin status agar dropdown mapping terbaca.

**Catatan deploy.** Deploy tertahan sampai 0059 diterapkan.

## A53 — Sidebar uppercase (28 Oktober 2026)

> Digantikan oleh A65 (6 November 2026): menu kembali ke Title Case.

- Semua label menu dan header accordion memakai `uppercase`.
- Font tetap 12px; label panjang boleh dua baris (`min-h-11`, `leading-tight`).
- Warna, hover, dan item aktif tidak berubah.

## A54 — Kebijakan hapus team (28 Oktober 2026)

- **Hapus permanen** hanya untuk user tanpa data historis.
- Data yang menghalangi: `users.advertiser_id`, `ad_spend_reports`, `attendance_events`, `product_aliases`, `orders.ots_collected_by`, `app_settings`.
- Jika ada data, API mengembalikan `USER_HAS_DATA` (409); UI menampilkan alert dan tombol **Non-Aktifkan**.
- Non-Aktifkan = `active=false` + seluruh refresh session dicabut; baris user dan data tetap ada.
- Deaktivasi user juga mencabut sesi lewat trigger `users_revoke_sessions_on_disable`.
- Implementasi: `0060_team_delete_policy.sql`, katalog error API, dan Add Team UI.

## A55 — Sidebar: inden anak menu accordion (28 Oktober 2026)

**Permintaan pengguna.** Batas antara header accordion dan daftar menu di bawahnya kurang terlihat; anak menu
perlu sedikit menjorok ke dalam sebagai petunjuk visual bahwa item berasal dari accordion tersebut.

**Perilaku.**
- Daftar item milik judul seksi (accordion terbuka dan seksi berjudul non-collapsible) menjorok `ml-2` + `pl-2`
  dengan garis pemandu kiri tipis `border-primary/20`.
- Dashboard Resume (tanpa judul) tetap rata kiri.
- Lebar sidebar 230px, font 12px, padding item, warna hover, dan item aktif tidak berubah.

**Implementasi.** `Sidebar.tsx` memakai komponen lokal `NavItemList` dengan prop `indented`; test di
`sidebar-accordion.test.tsx`. Tidak ada perubahan route, izin, API, atau database.

## A56 - Performa / Analitik: satu grafik utama + grafik per batch/produk (29 Oktober 2026)

**Permintaan pengguna.** Tiga grafik lama (Spend/Omzet/Profit x Waktu) terasa "asal-asalan" karena angkanya
tidak bisa dibaca. Ganti dengan satu grafik garis **Total Spend + Tiket Terjual** yang mengikuti filter tanggal,
lalu tambah grafik perbandingan **per batch** dan **per produk** yang sengaja **mengabaikan filter tanggal**
(semua waktu).

**Perilaku.**
- Grafik utama: satu garis **Total Spend** (spend + PPN, sumbu kiri, Rupiah) + satu garis
  **Tiket Terjual** (sumbu kanan, jumlah). Rentang X persis mengikuti filter tanggal dan granularitas;
  header menampilkan rentang nyata. Basis Total Spend dipilih agar konsisten dengan KPI dan grafik
  per batch/produk.
- Omzet dan Profit tidak lagi menjadi grafik; tetap tampil sebagai KPI.
- Grafik per produk menampilkan Total Spend (termasuk PPN) dan Omzet sebagai bar sumbu kiri, serta
  Tiket sebagai garis sumbu kanan.
- Grafik per batch menampilkan metrik yang sama.
- Grafik batch/produk memakai seluruh riwayat pengiklan, dengan label "Semua waktu"; filter pengiklan,
  produk, dan batch tetap berlaku.
- Produk/batch yang punya spend tetapi belum ada tiket Paid tetap tampil (boncos terlihat).
- Hover menampilkan angka real per titik/bar; garis diputus pada bucket tanpa data (tidak menyambung).
- Chart perbandingan menampilkan 12 grup teratas menurut Spend; tabel di bawahnya memuat sisa data.

**Implementasi.** Migrasi `0061_performance_breakdown.sql` menambah RPC `advertiser_breakdown`
(tanpa parameter tanggal, scope A48/A44 tetap ditegakkan). `TrendChart` mendapat sumbu kanan, tooltip,
dan pemutusan segmen; komponen baru `ComparisonChart` untuk bar+line. `PerformancePage.tsx` memanggil
RPC kedua hanya saat mode detail. Test: `performance.test.tsx` dan `supabase/tests/29_performance_breakdown.sql`.

## A57 - Performa / Analitik: batang semua + batas batch terakhir (29 Oktober 2026)

**Permintaan pengguna.** Hilangkan teks "(kanan)" di legenda; grafik batch/produk tidak boleh campur
batang dan garis. Kartu Per Batch wajib memilih produk dan hanya menampilkan 5 batch terakhir; kartu
Per Produk memakai 2 batch terakhir dari masing-masing produk.

**Perilaku.**
- Legenda hanya berisi nama seri (`Total Spend`, `Omzet`, `Tiket`); sumbu kanan tetap ada tanpa label teks.
- Semua seri grafik breakdown memakai batang berkelompok (tidak ada garis): Total Spend + Omzet di
  sumbu kiri, Tiket di sumbu kanan.
- "Batch terakhir" = tanggal aktivitas terbaru (`greatest(max(tanggal order), max(date_to report))`),
  tie-break nilai batch menurun. Nomor batch tidak dipakai sebagai urutan utama.
- Per Batch: tanpa produk terpilih hanya tampil petunjuk; setelah produk dipilih tampil grafik + tabel
  5 batch terakhir (kolom baru "Aktivitas Terakhir").
- Per Produk: grafik dan tabel memakai 2 batch terakhir tiap produk. Produk/batch spend-only tetap muncul.

**Implementasi.** Migrasi `0062_performance_recent_batches.sql` mengganti signature
`advertiser_breakdown` menjadi 6 parameter (`p_recent_batches_per_product`, `p_batch_limit`) dan
mengembalikan `last_activity`/`product_code`/`product_name` per batch. `ComparisonChart` menjadi
grouped bar murni. Test: `performance.test.tsx` dan `supabase/tests/30_performance_recent_batches.sql`.

## A58 - Reschedule & Refund (29 Oktober 2026)

**Permintaan pengguna.** Peserta kadang pindah sesi/kota setelah terdaftar; sebagian membatalkan dan
meminta refund. Presensi perlu menampilkan status `Reschedule` dan `Refund`, dan refund harus
berpengaruh ke tiket Paid/omzet. Kontrol refund perlu halaman khusus.

**Keputusan.**
- `Refund` adalah status order ke-4 (`Pending`, `Paid`, `Cancelled`, `Refund`), **penuh per order**.
  Nominal refund = `gross_amount` saat refund. Refund tidak menghapus order atau presensi.
- Semua laporan yang memfilter `app_status = 'Paid'` otomatis mengeluarkan order refund: Paid,
  Jumlah Tiket, Gross/Tax/Net/Platform Fee, Attendance Rate, Report Spend, Performa, Report Tax,
  dan Resume Batch. Akses tiket/Zoom peserta juga ditutup.
- Refund dapat dibatalkan. `order_refunds` menyimpan audit + `previous_status` (status provider
  terakhir), sehingga pembatalan mengembalikan status yang benar. Refund duplikat ditolak.
- `Reschedule` hanya menggeser **acara**: batch/sesi/kota efektif dipakai Presensi, tiket/QR/Zoom,
  scanner, dan Resume Batch. Omzet serta atribusi batch/pengiklan **tetap di acara asal**.
- Override disimpan di `orders.event_batch/event_session/event_city`; generated column
  `effective_*` = `coalesce(event_*, kolom asal)`. Webhook tidak pernah menimpa `event_*`.
- Reschedule hanya untuk order Paid, produk valid, bukan OTS, dan belum punya presensi apa pun
  (seminar maupun webinar). Status `Reschedule` berubah menjadi `Hadir` setelah check-in di tujuan.
- Riwayat reschedule append-only di `order_reschedules` (from/to, alasan, aktor, waktu).
- Urutan kolom Presensi: Order ID, Nama, No WA, Produk, Batch, Sesi, Kota, Pengiklan,
  Seminar/Webinar, Status, Total Activity, T1..T10 (timestamp paling kanan).
- Menu baru **Order Refund** di seksi ORDER. Izin baru: `operasional.order_refund`,
  `action.reschedule`, `action.refund` (default Manajer + Admin; dapat diatur di Konfigurasi Role).
- Aksi reschedule/refund ditandai dari drawer Presensi dan Order; halaman Order Refund adalah
  kontrol (daftar, KPI, export, batalkan refund).

**Konsekuensi yang disadari.** Order refund juga keluar dari Report Tax. Bila fee provider ternyata
tetap dibebankan setelah refund, aturan terpisah perlu diputuskan. Reschedule tidak mengubah omzet,
sehingga angka Resume Batch (tiket per acara) dan Report Spend/Performa (atribusi penjualan) dapat
berbeda untuk peserta yang pindah acara.

**Implementasi.** Migrasi `0063_reschedule_and_refund.sql`; RPC `reschedule_order`, `refund_order`,
`cancel_refund`, `refund_page`, `export_refund_page`; endpoint di `packages/api/src/orders/handlers.ts`;
UI `OrderRefundPage.tsx` + `OrderLifecycleActions.tsx`; test `supabase/tests/31_reschedule_refund.sql`,
`packages/api/test/orders.test.ts`, dan render test web.

## A59 - Dashboard: gabung Resume Batch menjadi Data per Sesi (29 Oktober 2026)

**Permintaan pengguna.** Resume Batch digabung ke Dashboard. Nama "Dashboard Resume" diganti "Dashboard".
Urutan kartu: filter, Finansial, Order, Data per Sesi, Kehadiran.

**Perilaku.**
- Menu dan judul halaman menjadi **Dashboard**; label permission `operasional.dashboard` menjadi "Dashboard".
- Menu/halaman Resume Batch dihapus; `/resume-batch` redirect ke `/`.
- Kartu **Data per Sesi** selalu tampil di antara Order dan Kehadiran.
- Produk **dan** batch wajib dipilih. Jika belum lengkap, tabel tetap tampil kosong dengan pesan
  **"Pilih spesifik produk dan batch"** dan RPC tidak dipanggil.
- Setelah lengkap, kartu mengikuti seluruh filter Dashboard: tanggal WIB, pencarian, pengiklan,
  jenis acara, batch, sesi, dan kota. Default tanggal tetap "Hari Ini" (berbeda dari Resume Batch
  lama yang all-time).
- Isi: tiket Paid per sesi + kota, rincian per pengiklan/OTS, baris total, dan drawer per pengiklan.
  Hanya produk valid; refund tidak dihitung; batch/sesi/kota memakai acara efektif reschedule (A58).
- Omzet tidak terlibat di kartu ini.

**Izin.** Card cukup memakai `operasional.dashboard`. Izin `operasional.resume_batch` dihapus dari
Konfigurasi Role. Wrapper RPC lama `batch_session_summary(text,text,text)` tetap ada untuk tab yang
masih terbuka, dengan izin Dashboard.

**Implementasi.** Migrasi `0064_dashboard_session_summary.sql` (RPC `dashboard_session_summary`),
`SessionSummaryCard.tsx`, `DashboardPage.tsx`, navigasi/route, test `32_dashboard_session_summary.sql`
dan `dashboard-session.test.tsx`.

## A60 - Status Produk: kolom pengiklan memakai nama (29 Oktober 2026)

**Perbaikan.** Kolom "Pengiklan yang pegang" di Status Produk sebelumnya menampilkan kode pengiklan
(mis. `01`). Sekarang menampilkan **nama pengiklan** (mis. `Zul`); kode tetap tersedia di tooltip
`kode — nama`. Status Pengiklan tidak berubah dan tetap menampilkan **kode produk** (mis. `KM`).

**Implementasi.** `MappingBadges` mendapat prop `label: 'code' | 'name'`; Status Produk memakai
`label="name"`. Tidak ada perubahan database/RPC. Test: `status-pages.test.tsx`.

## A61 — Presensi per tiket, check-in rombongan bertahap, tabel 20 baris (29 Oktober 2026)

**Permintaan pengguna.**

1. KPI **Hadir / Belum Hadir** dihitung dari **jumlah tiket**, bukan jumlah Order ID.
2. Tabel Presensi hanya menampilkan **peserta** (order Paid); Pending/Cancelled/Refund tidak boleh tercampur.
3. Setiap tabel list punya **nomor urut** di kolom paling kiri.
4. Order multi-tiket diberi penanda yang jelas, termasuk jumlah tiketnya.
5. Scan QR order multi-tiket memunculkan **dialog jumlah tiket** yang masuk; barcode masih bisa dipakai
   sampai semua tiket terverifikasi.
6. Perilaku aman untuk **Scanner Stick**.
7. Semua tabel dibatasi **20 baris terlihat** dengan scroll di dalam tabel.

**Keputusan.**

- **Presensi per tiket.** `attendance_events` mendapat `ticket_no`; index unik seminar berubah dari
  `UNIQUE(order_id)` menjadi `UNIQUE(order_id, ticket_no)`. Data lama di-backfill: check-in sebelum A61
  berarti seluruh tiket order hadir, sesuai makna lama.
- **KPI tiket.** `paid_tickets` = `sum(quantity)` order Paid; `sudah_hadir` = tiket yang check-in
  (seminar: jumlah baris seminar; webinar: satu klik link = semua tiket order hadir);
  `belum_hadir` = selisihnya; `attendance_rate` = hadir ÷ tiket. Dashboard memakai definisi yang sama.
- **Hanya peserta Paid.** `presensi_page` dan `export_presensi_page` menambahkan `app_status = 'Paid'`.
  Filter status di UI: Hadir, Hadir Sebagian, Belum Hadir, Reschedule, Data presensi tidak tersedia.
  Order Refund tetap dikelola di halaman Order Refund.
- **Status parsial.** Order Paid dengan `0 < tiket hadir < quantity` berstatus **Hadir Sebagian**;
  tabel menampilkan `2/4` di samping badge.
- **Data presensi kedaluwarsa.** `attendance_events` dihapus setelah 30 hari (A41). Order yang lebih tua
  dari 30 hari dan tidak punya baris presensi ditandai **Data presensi tidak tersedia** dan dikeluarkan
  dari penyebut KPI — bukan dihitung Belum Hadir. Penanda memakai tanggal order karena tidak ada kolom
  tanggal acara; order yang dibeli jauh sebelum acara dapat ikut bertanda.
- **Check-in bertahap.** `checkin_seminar` menerima `p_tickets` opsional:
  - sisa 1 → langsung check-in tanpa dialog;
  - sisa > 1 tanpa `p_tickets` → `NEEDS_QUANTITY`, **tanpa menulis**;
  - `p_tickets` melebihi sisa dipotong ke sisa; 0/negatif ditolak (`DF011`);
  - sisa 0 → `ALREADY_CHECKED_IN`;
  - dua operator bersamaan diserialkan per order (`pg_advisory_xact_lock`);
  - **kompatibilitas klien lama:** pemanggil 3 argumen (tanpa `p_tickets`) tetap check-in seluruh
    sisa tiket seperti perilaku lama, sedangkan frontend baru memakai nilai probe internal `-1`
    untuk meminta dialog jumlah. Dengan begitu migrasi database boleh mendahului deploy frontend.
- **API.** `POST /checkin/:orderId` dan `POST /api/scanner/manual-checkin` menerima body opsional
  `{ "tickets": 2 }`; respons menambah `checked_in_tickets`, `remaining_tickets`, `tickets_confirmed`.
- **Scanner Stick.** Saat dialog terbuka, hook keyboard-wedge dimatikan dan seluruh tombol keyboard
  diabaikan (kecuali Esc). Konfirmasi hanya lewat klik/tap; tidak ada fokus otomatis ke tombol, sehingga
  scan berikutnya tidak bisa mengonfirmasi jumlah secara tak sengaja.
- **Nomor & tinggi tabel.** `DataTable` mendapat `rowNumbers` (nomor lanjut antar halaman) dan
  `maxRows` (default 20). Tinggi wadah `min(20 × ±2,3rem, 70vh)` dengan header sticky; pagination
  server tetap 50/100 dan batas 500 baris (A18). Export CSV tidak memuat kolom nomor.
- **OTS.** OTS langsung membuat baris presensi sebanyak `quantity`; edit quantity menambah baris tiket
  yang belum tercatat.

**Implementasi.** Migration `0065_presensi_tiket_dan_checkin_bertahap.sql`; `presensi_page`,
`export_presensi_page`, `presensi_summary`, `dashboard_summary`, `checkin_seminar`,
`save_ots_registration`; `packages/api` (scanner + participant); `apps/web` (`Table`, halaman Presensi,
Scanner, `scan-feedback`, Status badges, semua pemakai `DataTable`). Tes: pgTAP `33_...`, pembaruan
`01/03/05/16/17/19/22/31`, API `scanner.test.ts`, web `render.test.tsx`, `render-p9.test.tsx`,
`scan-feedback.test.ts`.

## A62 — Operator check-in, e-tiket bertahap, dan koreksi presensi manual (2 November 2026)

**Permintaan pengguna.**

1. Halaman Presensi Acara harus menampilkan **siapa yang scan tiket**; untuk webinar kolomnya kosong.
2. Setelah scan 1 dari 2 tiket, e-tiket tidak boleh langsung berstatus "sudah check-in semua" —
   QR tiket yang tersisa harus tetap bisa dipakai.
3. Presensi harus bisa diubah manual: **Belum Hadir → Hadir tanpa scan**, dan **Hadir → Belum Hadir**
   baik sebagian tiket maupun seluruh tiket dari Order ID tersebut.

**Keputusan.**

- **Operator check-in.** `presensi_page` dan `export_presensi_page` mengembalikan `scanner_names`
  (nama `users.display_name` dari `attendance_events.scanner_user_id`). Karena RLS `users` hanya
  memperbolehkan membaca baris sendiri, nama diambil lewat helper `operator_display_name(uuid)` yang
  `security definer` dan hanya membuka `display_name` untuk pemegang izin `operasional.presensi`.
  Webinar tidak punya `scanner_user_id`, jadi kolomnya `-`.
- **E-tiket bertahap.** Status tiket dihitung dari jumlah baris presensi seminar, bukan keberadaan
  satu baris. `alreadyCheckedIn` baru benar bila `checked_in_tickets >= quantity`. Selama masih
  sebagian, QR tetap ditampilkan dengan keterangan `Check-in sebagian: X dari Y tiket ... sisa Z tiket`.
  Waktu check-in memakai timestamp terbaru. Halaman tiket menandai progres di
  `data-checkin-count` dan memuat ulang ketika angkanya berubah, sehingga keterangan sisa tiket
  ikut diperbarui tanpa refresh manual.
- **Koreksi manual.** Dua endpoint baru:
  - `POST /api/presensi/:orderId/mark-present` (body opsional `{ "tickets": N }`, default semua sisa)
    memakai RPC `checkin_seminar` source `seminar_manual`; operator tercatat sebagai scanner.
  - `POST /api/presensi/:orderId/reset` (body opsional `{ "tickets": N }`, default semua tiket)
    memakai RPC baru `reset_presensi`; N = hapus N presensi terbaru, sehingga status dapat menjadi
    `Hadir Sebagian`.
  Keduanya memerlukan `operasional.presensi` + `action.manual_checkin` (izin Manual Check-in yang
  sudah ada). Tidak ada permission baru.
- **Izin RPC.** `checkin_seminar` memeriksa izin menurut sumber: `seminar_qr` memerlukan
  `operasional.scan_qr`; `seminar_manual` memerlukan `action.manual_checkin`. Handler scanner tetap
  mewajibkan keduanya untuk Manual Search, sehingga tidak ada jalur yang melemah.
- **Nomor tiket.** `checkin_seminar` memakai slot `ticket_no` kosong pertama, bukan `jumlah hadir + 1`.
  Ini mencegah bentrok setelah sebagian presensi dihapus (mis. tiket 1 dan 3 tersisa, check-in
  berikutnya harus mengisi tiket 2).
- **UI.** Drawer Presensi mendapat bagian **Koreksi Presensi** dengan tombol `Tandai Hadir` dan
  `Batalkan Check-in`, modal jumlah tiket, serta peringatan bahwa pembatalan menghapus data presensi.
  Tombol hanya muncul untuk Seminar Offline/Hybrid, order Paid, bukan OTS, dan pemegang
  `action.manual_checkin`.

**Implementasi.** Migration `0066_presensi_operator_dan_koreksi_manual.sql`; `packages/api`
(`presensi/handlers.ts`, routes, participant handlers/pages); `apps/web` (`queries`, halaman Presensi,
drawer Presensi, `Field`); tes pgTAP `34_...`, API `presensi.test.ts` + `participant.test.ts`,
web `render.test.tsx`.

## A63 - Revisi operasional: filter tab, sesi 14 hari, QR, Report Spend, OTS, pencarian menu, dan nama pengiklan (4 November 2026)

Atas permintaan pengguna:

1. **Filter halaman bertahan selama tab terbuka.** `useFilterState` menyimpan filter per halaman di `sessionStorage` (`dvflow.filters.*`), termasuk tanggal. Default Hari Ini tetap dipakai saat belum ada simpanan; `Clear All` kembali ke Hari Ini; logout/ganti password membersihkan simpanan. Halaman: Dashboard, Order, Order Refund, Presensi, Report Tax, Report Spend.
2. **Refresh session 14 hari.** `SESSION_LIFETIME_HOURS = 336`; cookie refresh otomatis mengikuti. Sesi lama (48 jam) tidak diperpanjang otomatis.
3. **QR peserta.** QR tidak punya masa berlaku; masalahnya cache aset. Skrip `/assets/ticket-qr.js` tidak ber-hash tetapi di-cache `immutable` 1 tahun. Perbaikan: URL `?v=<commit/fallback>`, header `max-age=0, must-revalidate` untuk path itu, target build `es2017`, tinggi QR tidak lagi bergantung `aspect-ratio`, fallback teks di dalam wadah QR, dan percobaan render ulang saat halaman kembali terlihat.
4. **Report Spend Iklan: jenis acara.** Migrasi `0067` menambah `ad_spend_reports.event_type` (Seminar Offline/Webinar Online/Hybrid). Input wajib memilih jenis; overlap dan advisory lock memakai jenis; `ad_spend_report` memfilter report dan order berdasarkan jenis. Data lama di-backfill hanya bila seluruh order report satu jenis.
5. **Daftar OTS.** Menu sidebar **Peserta OTS** (`/ots`) untuk pemegang `action.ots`. `GET /api/ots?scope=all` menampilkan semua OTS; `from`/`to`, `q`, dan pagination juga tersedia. Panggilan tanpa parameter dan drawer Scan QR tetap default hari ini (kompatibilitas).
6. **Pencarian menu global.** Command palette `Ctrl/Cmd+K` di sidebar/header web dan aplikasi lapangan; mencari nama menu, seksi, dan kata kunci, dibatasi izin role. Tidak mencari data order/peserta.
7. **Dashboard Data per Sesi.** Kolom Pengiklan menampilkan nama-nama pengiklan (`Zul (01), Rina (02), ...`), bukan jumlah.

**Implementasi.** `0067_ad_spend_event_type.sql`; `packages/shared` (konstanta sesi + versi aset QR); `packages/api` (ad-spend, OTS, participant pages/handlers, env); `apps/web` (filter storage, ticket QR, Report Spend, OTS, GlobalSearch, SessionSummaryCard, navigation); `apps/web/public/_headers`; tes web/API/pgTAP terkait.


## A64 - Pemisahan sumber Online dan OTS (6 November 2026)

OTS tetap transaksi lunas di lokasi dan seluruh quantity langsung hadir. Dashboard default Online (`orderonline`), dengan pilihan Online/OTS/Semua dan perbandingan per sumber mengikuti semua filter selain sumber. Online tidak berarti atribusi iklan. Order, Presensi, Refund, dan Report Tax default Semua. Clear All mengembalikan default sumber halaman dan Hari Ini; pilihan tersimpan selama tab terbuka. Filter pengiklan tetap berlaku pada OTS (hasil kosong, bukan diabaikan).

Desktop `/ots`: rekap seluruh hasil, filter, tabel transaksi, tombol Tambah OTS membuka drawer. HP: Pendaftaran/Riwayat; form mengingat konteks meja. Jumlah Order ID disebut transaksi; quantity Paid disebut tiket. Omzet dan subtotal metode hanya Paid. Riwayat menampilkan presensi aktual termasuk retensi. Ringkasan dihitung sebelum pagination.

Pemeriksaan nomor HP menormalkan tanda baca dan awalan Indonesia 0/62, lalu mencocokkan produk dan acara efektif. Kandidat Online/OTS terlihat hanya dalam scope aktor. Petugas mengonfirmasi sebelum membuat OTS baru; order lama tidak berubah. Tidak ada penggabungan lead, pengalihan atribusi, atau status Pending OTS baru.

Migrasi `20261106062419_ots_source_separation.sql`, schema_version 68, menambah argumen akhir opsional p_source pada RPC baca. Omitted/null/kosong tetap Semua. Tidak ada perubahan data historis. Ekspor umum mengikuti sumber; format Meta tetap baku. Report Spend/Performa tetap mengecualikan OTS. Link rekap membawa sumber, acara, dan status Paid.

## A65 - Advertiser Notes, OTS sebagai menu utama, dan saran batch (6 November 2026)

**Permintaan pengguna.**
1. Semua menu memakai Capital Each Word, bukan kapital penuh. Ini menggantikan A53.
2. OTS dipisahkan sebagai menu utama berisi pendaftaran, transaksi, dan laporan keuangan; rincian laporan sampai sesi + kota.
3. Filter tiap menu terlalu banyak dan rawan salah saat satu pengiklan menjalankan banyak produk/batch. Solusi yang dipilih: filter sekunder dilipat, dan batch diberi saran dari data order (maksimal 3 batch terbaru), tetap boleh diketik manual.
4. Advertiser Notes: papan tugas manajer ke atas untuk pengiklan, berisi apa/kapan/dimana/pengiklan/deadline, terhubung ke order dan report spend. Panel kanan dapat di-minimize ke tombol **Notes**, bukan menu sidebar.

### Sidebar
- Judul seksi dan item memakai Title Case: `Acara`, `Order`, `Status`, `Laporan & Pajak`, `Produk & Acara`, `Sistem`, `Akun`.
- Class `uppercase` dihapus dari item dan header seksi. Akronim (QR, API, OTS, QRIS) tetap.
- `OTS` menjadi menu utama setelah Dashboard. `Peserta OTS` dihapus dari Acara.
- Filter bar: baris utama `Cari � Tanggal � Produk � Batch � Pengiklan`; filter sekunder (Sumber, Jenis Acara, Sesi, Kota, status/metode halaman) di balik `Filter Lain (n)`. Chip tetap terlihat; Clear All tidak menghapus pencarian.

### Saran batch
- RPC `recent_batches(p_product_code, p_advertiser_code, p_limit)` mengembalikan maksimal 3 batch berbeda dari order Online (`source = orderonline`), diurutkan berdasarkan aktivitas order terakhir (`max(created_at)`), dalam scope produk aktor.
- Jika pengiklan dipilih, saran dipersempit ke pengiklan itu; jika tidak, saran menampilkan pengiklan dari order terbaru.
- Saran hanya membantu: input batch tetap teks bebas. Sesi dan kota tidak diberi saran; placeholder `Semua Sesi` dan `Semua Kota`.
- Dipakai di Dashboard, Order, Presensi, Refund, Report Tax, Report Spend, Performa, dan filter OTS.

### OTS
- `/ots` memiliki tab `Pendaftaran`, `Transaksi`, `Laporan` (desktop). Tampilan lapangan tetap memakai alur Pendaftaran/Riwayat.
- `GET /api/ots/report` + RPC `ots_finance_report(p_actor, p_filters)`:
  - ringkasan transaksi, tiket, omzet, rata-rata/tiket, tunai/transfer/QRIS, tiket hadir;
  - rekap per produk + batch;
  - rincian per sesi + kota;
  - filter from/to, product_code, batch, session, city, method.
- OTS tetap order sumber `ots`: tetap muncul di Presensi Acara, Order, Dashboard (saat sumber OTS/Semua), dan Report Tax. Report Spend/Performa tetap mengecualikan OTS.
- OTS tidak memiliki PPN, fee, atau platform fee; omzet = uang diterima.

### Advertiser Notes
- Satu note = satu pengiklan + satu produk + batch opsional. Field: `title`, `description`, `event_at`, `location`, `monitor_from`, `deadline_at`, `status` (Draft/Aktif/Selesai/Dibatalkan), `created_by`, `updated_by`, `archived_at`.
- Ringkasan order dan report spend dihitung live dari `orders` dan `ad_spend_reports`; tidak ada duplikasi data.
- Status aktivitas otomatis: `Belum Ada Aktivitas`, `Order Masuk, Spend Belum`, `Spend Masuk`; note ditandai overdue bila deadline lewat dan belum ada report spend.
- Panel kanan:
  - lebar 380px (bisa di-resize 320-480), docked pada layar >=1440px;
  - overlay 1024-1439px; full-screen di HP;
  - dibuka lewat tombol pil **Notes** + badge jumlah note mendesak;
  - pertama kali minimized; status buka dan lebar disimpan per perangkat;
  - daftar, detail, dan form buat/edit berada di panel; tombol **Lihat Order**, **Lihat Report Spend**, dan **Input Report Spend** membuka halaman kiri dengan filter terisi.
- Izin baru: `operasional.advertiser_notes` (lihat) dan `action.manage_advertiser_notes` (kelola). Default lihat: Manajer, Admin, Advertiser. Default kelola: Manajer, Admin. Owner/Developer otomatis. Pimpro/Staff/Member tidak melihat.
- RLS/scope: note hanya terlihat bila produk ada dalam `user_product_access` aktor. Akun Advertiser hanya melihat note milik `users.advertiser_id`-nya dan tidak melihat status `Draft`. Advertiser lain di produk yang sama tidak melihat note tersebut.
- Tidak ada menu sidebar, email, WA, atau push. Badge panel adalah penanda utama.

**Implementasi.** Migrasi `20261106090000_advertiser_notes_and_recent_batches.sql` (schema_version 69); `packages/api` (`advertiser-notes/handlers.ts`, OTS report, routes, error code); `packages/shared` (izin); `apps/web` (navigation, Sidebar, StandardFilterBar, FilterControls, SuggestInput, OTS page/report, AdvertiserNotesWorkspace, AppShell). Tes web/API diperbarui.

---

## A66 - WA Admin Bot: pengingat laporan iklan harian (11 November 2026)

Permintaan pengguna: sistem otomasi reminder WhatsApp untuk laporan iklan harian, dengan grup, template, dan jadwal yang dikelola dari dashboard.

### Keputusan

- Satu grup WhatsApp mewakili **satu pengiklan** (`advertisers`). Tidak ada tabel "store" baru.
- Pengingat diperiksa **per produk** dan **batch diabaikan**: bila produk A sudah punya report spend yang rentang tanggalnya mencakup kemarin, produk A tidak diingatkan; produk B yang belum punya report tetap diingatkan.
- Pesan dikirim **satu per (pengiklan, produk)** yang belum lapor. Satu grup dapat menerima beberapa pesan bila beberapa produk belum dilaporkan.
- Hanya order `source = 'orderonline'` yang dihitung. Order OTS tidak memicu pengingat.
- Template mendukung placeholder `{{mention}}`, `{{store_name}}`, `{{product_name}}`, `{{leads}}`, `{{paid}}`, `{{report_url}}`. Placeholder asing ditolak saat simpan.
- `{{report_url}}` menuju `/report-spend?advertiserCode=<kode>&productCode=<kode>`.
- Token device Fonnte disimpan **terenkripsi** di `wa_bot_settings` (AES-256-GCM dengan `INTEGRATION_ENCRYPTION_KEY`) dan dapat diganti dari dashboard. Token tidak pernah dikirim ke browser dan tidak disimpan di Worker.
- Pengiriman dilakukan **backend**, bukan cron Worker. Worker (`apps/wa-cron`) hanya memanggil `POST /api/internal/wa-reminders/run` dengan header `X-WA-Cron-Secret`. Alasan: token tidak perlu disalin ke Worker, log/retry terpusat, dan backend tetap pemilik aturan bisnis.
- Cloudflare Pages tidak memiliki cron trigger; karena itu Worker terpisah dengan `crons = ["* * * * *"]`.
- Cron < 1 jam dibatasi �30 detik wall-clock. Backend mengirim maksimal 10 pesan per run (dapat diatur `WA_BATCH_LIMIT`, maks. 25) dengan jeda 1,5 detik (`WA_SEND_DELAY_MS`). Sisa antrean dihabiskan run berikutnya.
- Evaluasi jadwal memakai **Asia/Jakarta** dengan jendela 60 menit. Satu pesan per `(schedule_id, advertiser_id, product_code, reminder_date)` dijaga unique index parsial; status `failed` boleh dicoba ulang maksimal 3 kali per hari.
- Log pengiriman disimpan 90 hari dan dapat difilter; baris gagal dapat dikirim ulang manual.

### Izin

- `config.wa_bot` - konfigurasi WA Admin Bot.
- `action.wa_bot_send` - kirim tes dan kirim ulang.
- Default: Manajer dan Admin. Developer/Owner otomatis.

### Implementasi

Migrasi `20261111120000_wa_admin_bot.sql` (schema_version 70); tabel `wa_bot_settings`, `wa_reminder_groups`, `wa_reminder_templates`, `wa_reminder_schedules`, `wa_reminder_logs`; RPC `wa_reminder_claim`, `wa_reminder_mark`, `wa_reminder_preview`; `packages/shared/src/domain/wa-reminder.ts`; `packages/api/src/wa-bot/*`; `apps/wa-cron/*`; halaman `/wa-bot`; workflow `deploy-wa-cron.yml`.

## A67 - WA Admin Bot level produk, nomor pengiklan, dan retensi 3 hari (12 November 2026)

Permintaan pengguna: konfigurasi WA Admin Bot dipindah ke **level produk** (karena produk bisa seminar atau webinar), pengiklan yang ditugaskan ke produk otomatis menerima reminder, nomor WA pengiklan bisa di-tag, dan riwayat pengiriman cukup disimpan 3 hari karena WhatsApp sudah menyimpan chat.

### Keputusan

- Grup WhatsApp mewakili **satu produk** (`wa_product_groups.product_id` UNIQUE), bukan pengiklan. Tabel lama `wa_reminder_groups` dibiarkan sebagai legacy dan tidak dibaca kode baru.
- Penerima diturunkan dari `product_advertisers`: pengiklan yang ditugaskan ke produk dan masih aktif. Tidak ada tabel penerima baru.
- Nomor tag disimpan di master `advertisers.wa_phone` (satu nomor per pengiklan, wajib untuk pengiklan aktif). Nomor lama di-backfill dari `wa_reminder_groups.pic_phone`.
- Produk tidak dapat diaktifkan bila ada pengiklan penerima yang belum punya nomor WA. Backend menolak dengan menyebut nama pengiklan; UI menandainya merah.
- Pengecekan laporan menjadi **per pengiklan + produk + jenis acara** (`ad_spend_reports.event_type`). Report seminar tidak menutupi reminder webinar untuk pengiklan yang sama. Batch tetap diabaikan.
- Satu pesan dikirim per `(schedule_id, advertiser_id, product_code, event_type, reminder_date)`; unique index parsial ikut memuat `event_type`.
- Template default tidak memakai `{{leads}}`/`{{paid}}`. Placeholder baru: `{{advertiser_name}}`, `{{advertiser_code}}`, `{{product_name}}`, `{{product_code}}`, `{{event_type}}`, `{{date}}`, `{{report_url}}`. `{{store_name}}`, `{{leads}}`, `{{paid}}` tetap dirender untuk template lama tetapi tidak ditawarkan lagi.
- `{{report_url}}` menuju `/report-spend?advertiserCode=…&productCode=…&eventType=…`.
- **Kirim Tes** memakai dua langkah: `POST /api/wa-bot/test-preview` (render + target, tanpa kirim) lalu `POST /api/wa-bot/test-send`.
- Halaman `/wa-bot` memakai **enam tab**: Koneksi, Produk & Grup, Nomor WA Pengiklan, Template, Jadwal, Riwayat.
- Log pengiriman disimpan **3 hari** (sebelumnya 90). Retensi dijalankan `pg_cron` dan `wa_reminder_purge` yang dipanggil `wa_reminder_claim`, sehingga tetap berlaku bila `pg_cron` absen. Baris lama dibersihkan saat migrasi.
- Token Fonnte, alur cron Worker, dan permission tidak berubah.

### Implementasi

Migrasi `20261112090000_wa_bot_product_level.sql` (schema_version 71); tabel `wa_product_groups`, kolom `advertisers.wa_phone`, kolom `wa_reminder_logs.event_type`; RPC `wa_render_reminder`, `wa_reminder_purge`, versi baru `wa_reminder_claim` dan `wa_reminder_preview`; endpoint `product-groups`, `advertisers/:id`, `test-preview`; halaman `/wa-bot` bertab; test `supabase/tests/37_wa_admin_bot.sql`, `packages/api/test/wa-bot.test.ts`, `apps/web/test/wa-bot.test.tsx`.

## A68 - Presensi Realtime, tanggal presensi, dan total tiket + OTS (12 November 2026)

Permintaan pengguna: filter tanggal di halaman Presensi masih memakai tanggal order, sehingga peserta yang membeli lebih awal (termasuk yang reschedule) tidak terlihat pada hari acara; total kehadiran tiket + OTS juga belum pernah tampil sebagai satu angka.

### Keputusan

- Halaman **Presensi Acara** punya dua tab:
  - **Berdasarkan Order**: filter tanggal = tanggal order (perilaku lama). Roster berisi semua peserta Paid yang cocok filter.
  - **Realtime Presensi**: filter tanggal = tanggal scan/check-in (`attendance_events.clicked_at`, batas WIB). Hanya peserta yang sudah hadir pada rentang itu yang tampil.
- Pilihan tab disimpan di `sessionStorage` selama tab browser terbuka. Default tetap **Berdasarkan Order**.
- Semua kehadiran dihitung **per tiket**, bukan per Order ID (melanjutkan A61). Webinar: satu klik dalam rentang membuat seluruh `quantity` dianggap hadir.
- Ringkasan Realtime memakai himpunan peserta yang hadir pada rentang, sehingga KPI dan daftar konsisten.
- **KPI Berdasarkan Order**: Jumlah Tiket, Jumlah Hadir, Belum Hadir. Attendance Rate tetap ditampilkan pada hint kartu Jumlah Hadir.
- **KPI Realtime Presensi**: Total Peserta Hari Ini (atau "Total Peserta (rentang)"), Order Hadir, dan Sisa Tiket.
- Kartu Jumlah Hadir dan Total Peserta menampilkan rincian **Online X � OTS Y**, sehingga angka tiket Online + OTS tidak perlu dijumlah manual.
- `presensi_summary` menambah `paid_tickets_online`, `paid_tickets_ots`, `sudah_hadir_online`, `sudah_hadir_ots`, dan `attending_orders`.
- Baris presensi menambah `checked_in_in_range`; `checked_in_tickets` tetap total sepanjang waktu dan tetap dipakai drawer koreksi manual.
- Halaman Realtime memuat ulang data otomatis tiap 5 detik. Polling berhenti saat tab browser tidak terlihat dan langsung menyegarkan saat tab kembali aktif; permintaan tidak ditumpuk bila tick sebelumnya belum selesai.

### Implementasi

Migrasi `20261112150000_presensi_realtime_dan_total_kehadiran.sql` (`schema_version` 72): `presensi_page`, `export_presensi_page`, dan `presensi_summary` menerima argumen akhir `p_date_mode text default 'order'` (`order`/`attendance`), dengan grant/revoke yang sama. Web: `apps/web/src/lib/filters.ts`, `apps/web/src/lib/queries.ts`, halaman Presensi, `StandardFilterBar`/`FilterControls`/`DateRangeField`. Tes: `supabase/tests/38_presensi_realtime.sql`, `apps/web/test/presensi-realtime.test.tsx`; tes pgTAP 16/33/37 diperbarui.

## A69 - Status koneksi Fonnte dan perbaikan redirect Workers (12 November 2026)

Permintaan pengguna: setelah token Fonnte disimpan tidak ada tanda bahwa device benar-benar terhubung, dan tombol **Kirim Tes** terasa tidak bisa dipakai.

### Keputusan

- Token tersimpan bukan bukti device terhubung. Endpoint `POST /api/wa-bot/settings/verify` memanggil `POST https://api.fonnte.com/device` memakai token terenkripsi di server dan mengembalikan `has_token`, `reachable`, `connected`, `status`, `device` (nomor, nama, paket, kuota, masa aktif), `error`, dan `detail`. Token tidak pernah ikut respons.
- Halaman Koneksi menampilkan badge **Terhubung / Device terputus / Fonnte tak terjangkau / Token ditolak / Memeriksa / Status tidak diketahui**, memeriksa otomatis setiap token berubah, dan menyediakan tombol **Cek Ulang**.
- **Kirim Tes** tidak lagi disabled diam-diam: tombol selalu dapat diklik dan memberi tahu prasyarat yang kurang (token, grup produk, template, nomor pengiklan); akun tanpa `action.wa_bot_send` mendapat keterangan bahwa tombolnya memang disembunyikan.
- Runtime Cloudflare **menolak `redirect: 'error'`** pada `fetch` ("Invalid redirect value"). Nilai itu dipakai di pengiriman Fonnte, cron Worker, dan tes koneksi OrderOnline sehingga semua panggilan keluar gagal sebelum koneksi. Semua diganti ke default `follow`. Error jaringan kini menyertakan alasannya.

### Implementasi

`packages/api/src/wa-bot/fonnte.ts` (`checkFonnteDevice`, detail error), `packages/api/src/wa-bot/handlers.ts` + `routes.ts` (endpoint verify), `apps/web/src/pages/wa-bot/ConnectionSection.tsx`, `apps/wa-cron/src/index.ts`, `packages/api/src/integrations/handlers.ts`. Tanpa migrasi. Verifikasi production: device `6285887711009` (Galuh) `connect`.

## A70 - Placeholder mention memakai nama pengiklan (12 November 2026)

Permintaan pengguna: di grup WhatsApp, `@628xxx` hanya tampil sebagai nomor HP biasa, bukan tag.

### Keputusan

- API Fonnte tidak memiliki parameter mention/tag di semua paket; `@nomor` selalu terkirim sebagai teks. Ini bukan cacat aplikasi dan tidak dapat diperbaiki dari sisi kode selama pengirimnya Fonnte.
- Placeholder `{{mention}}` sekarang dirender sebagai **`@Nama Pengiklan`** (`advertisers.name`), bukan `@nomor`. Nomor tetap disimpan sebagai kontak dan syarat aktivasi bot, tetapi tidak lagi muncul di pesan grup.
- Signature `wa_render_reminder` tidak berubah: `p_mention` dipertahankan agar `wa_reminder_claim`/`wa_reminder_preview` tidak perlu dibuat ulang, tetapi nilainya tidak dipakai.
- Template baru tidak lagi menambahkan `({{advertiser_name}})` di samping `{{mention}}` agar nama tidak tampil dua kali.

### Implementasi

Migrasi `20261112170000_wa_mention_advertiser_name.sql` (`schema_version` 73). Tes: `supabase/tests/37_wa_admin_bot.sql`, `packages/api/test/wa-bot.test.ts`, `packages/api/test/integration/wa-bot.e2e.test.ts`, `apps/web/test/wa-bot.test.tsx`. UI: `TemplateSection`, `AdvertiserPhoneSection`, dan `waMention` di `packages/shared`.

## A71 - Nomor HP dihapus dan mention seluruh pengiklan per grup (12 November 2026)

Permintaan pengguna: field nomor HP pengiklan tidak berguna karena Fonnte tidak bisa men-tag nomor; pengingat harus menyebut **semua** pengiklan di grup dalam satu pesan, mis. "Pagi Mas @A, @B, @C. Jangan lupa report kemarin ya."

### Keputusan

- Kolom `advertisers.wa_phone`, endpoint `PATCH /api/wa-bot/advertisers/:id`, tab **Nomor WA Pengiklan**, dan seluruh validasi nomor dihapus. Nomor HP bukan lagi syarat aktivasi grup produk.
- Pengingat berubah dari **satu pesan per pengiklan** menjadi **satu pesan per grup + jenis acara**. Pesan menyebut semua pengiklan aktif yang ditugaskan ke produk dan punya order kemarin untuk jenis acara itu.
- `only_if_missing_report` tetap menjadi gerbang kirim: pesan hanya dikirim bila minimal satu pengiklan di grup itu belum lapor. Daftar mention tetap memuat semua pengiklan yang beraktivitas (sesuai permintaan).
- `{{mention}}` menjadi daftar `@A, @B`; `{{advertiser_name}}` dan `{{advertiser_code}}` menjadi daftar dipisah koma; `{{leads}}`/`{{paid}}` menjadi total grup. `{{report_url}}` menjadi tautan tingkat produk (`productCode` + `eventType`, tanpa `advertiserCode`).
- Idempotensi pindah ke `(schedule_id, product_code, event_type, reminder_date)` untuk baris grup (`advertiser_id is null`). Log lama tetap tersimpan; `advertiser_name` menyimpan daftar nama.
- `wa_reminder_preview` berubah signature: `(p_now, p_product_code, p_template_id, p_event_type, p_base_url)` dan mengembalikan `advertisers: [{code,name}]`. Kirim Tes tidak lagi memilih pengiklan.
- Filter pengiklan di Riwayat dihapus (baris kini per grup); kolom Pengiklan menampilkan daftar nama.

### Implementasi

Migrasi `20261112180000_wa_group_mentions.sql` (`schema_version` 74): drop `wa_phone`, `advertiser_id` nullable, unique index baru, `wa_render_reminder`, `wa_reminder_claim`, `wa_reminder_preview` versi grup. Backend `packages/api/src/wa-bot/handlers.ts` + `routes.ts`; web `ConnectionSection`, `ProductSection`, `LogSection`, `WaBotPage`, `types`; shared menghapus `normalizeWhatsAppPhone`. Tes: `37_wa_admin_bot.sql` (47 assertion), unit API/web, integration 39.

## A72 - Audiens per jadwal: semua pengiklan atau hanya yang belum lapor (12 November 2026)

Permintaan pengguna: satu hari bisa punya beberapa pengingat. Pagi menyebut semua pengiklan; pengingat berikutnya hanya menyebut pengiklan yang belum lapor.

### Keputusan

- Pengaturan audiens melekat pada **jadwal**, bukan template: satu template boleh dipakai beberapa jadwal dengan audiens berbeda.
- Kolom baru `wa_reminder_schedules.mention_scope` (`all` default / `missing`).
  - `all`: sebut semua pengiklan yang punya order kemarin untuk jenis acara itu.
  - `missing`: sebut hanya pengiklan yang belum punya `ad_spend_reports` untuk produk + jenis acara + tanggal kemarin.
- Mode `missing` otomatis tidak mengirim apa pun bila semua sudah lapor; `only_if_missing_report` dipaksa `true` di server untuk mode ini.
- `wa_reminder_preview` menerima `p_mention_scope` (default `all`) dan mengembalikan `mention_scope`; bila mode `missing` tetapi semua sudah lapor, respons `NO_MISSING_REPORT`.
- UI: Select **Siapa yang disebut** di modal Jadwal dan modal Kirim Tes; tabel jadwal menampilkan aturan audiens.

### Implementasi

Migrasi `20261112190000_wa_schedule_mention_scope.sql` (`schema_version` 75): kolom + constraint, `wa_reminder_claim` dan `wa_reminder_preview` versi baru. Backend `handlers.ts` (simpan/validasi `mention_scope`, teruskan ke preview). Web `ScheduleSection`, `ConnectionSection`, `types`. Tes: `37_wa_admin_bot.sql` (53 assertion), unit API/web, integration 39.

## A73 - Drill-down Sisa Tiket pada Presensi Realtime (13 November 2026)

Permintaan pengguna: angka **Sisa Tiket** di tab Realtime Presensi tidak bisa ditelusuri; untuk menemukan order mana yang masih menyisakan tiket, operator harus menebak lewat filter status yang tidak terlihat hubungannya.

### Keputusan

- Kartu KPI **Sisa Tiket** menjadi tombol: sekali klik menyetel filter status ke **Hadir Sebagian** dan menampilkan order penyumbangnya; klik lagi membersihkan filter. Nilai KPI sengaja tidak ikut tersaring (perilaku A23/A68: filter status adalah pemilih baris, bukan filter KPI).
- `KpiCard` mendapat prop opsional `onClick`, `pressed`, dan `ariaLabel`; hanya kartu yang bisa diklik yang dirender sebagai `<button>` dengan isi `<span>`, sedangkan kartu lain mempertahankan struktur `<div><p>` lama.
- Baris **Hadir Sebagian** menyebut sisanya secara eksplisit di samping progres `X/Y` (`sisa N`, N = `quantity − tiket hadir pada basis tanggal aktif`). Kartu mode lapangan ikut menyebut `sisa N`.
- Definisi Sisa Tiket tidak berubah: sisa tiket rombongan yang sudah mulai datang tetapi belum lengkap pada rentang tanggal terpilih.

### Implementasi

Tanpa migrasi (`schema_version` tetap 75). Web: `apps/web/src/ui/Card.tsx` (`KpiCard`), `apps/web/src/pages/presensi/PresensiPage.tsx` (KPI drill-down, helper `remainingTickets`, kolom status, kartu lapangan). Tes: `apps/web/test/presensi-realtime.test.tsx` (klik/toggle filter + label sisa) dan `apps/web/test/field-app.test.tsx` (kartu tetap bisa diklik di mode lapangan).

## A74 - Status sesi khusus Developer + sesi OTS wajib dipilih (13 November 2026)

Permintaan pengguna: Sesi Tunggal **ST** tidak dipakai lagi, tetapi penghapusannya harus aman dan hanya boleh dilakukan akun Developer. Form OTS juga tidak boleh lagi memilih sesi secara diam-diam; tanggal & jam scan harus terlihat agar pilihan sesi bisa dikoreksi operator.

### Temuan

- Snapshot produksi 12 November 2026: **344 dari 1.480 order** memakai `session = ST`, dan **8 alias produk** menunjuk `... - ST - ...`. Baris `sessions_config` ST tidak boleh dihapus: parser mensyaratkan segmen sesi cocok dengan baris konfigurasi, sehingga replay webhook order lama akan berubah menjadi `invalid` bila barisnya hilang. Hard delete juga sudah dijaga `master_is_used` (`MASTER_IN_USE`).
- `apps/web/src/pages/config/specs.tsx` mengisi kode sesi baru dengan `ST` sejak awal, dan form OTS mengingat sesi di `localStorage` sehingga sesi lama terpakai tanpa terlihat.

### Keputusan

- ST **tidak dihapus**; barisnya dinonaktifkan lewat toggle di Konfigurasi Produk ? Sesi. Toggle on/off dan hapus permanen sesi hanya untuk role `developer`. Role lain tetap boleh menambah sesi, dan sesi baru selalu aktif.
- Reset konfigurasi produk menanam ST nonaktif (baris tetap ada) dan S1�S8 aktif.
- OTS: sesi untuk pendaftaran baru wajib aktif. Saat mengedit, sesi lama yang tersimpan boleh dipertahankan. Sesi nonaktif dari cache perangkat dibuang dan panel Meja dibuka kembali.
- Form OTS menampilkan **tanggal & jam scan (WIB)** di ringkasan Meja dan di samping pilihan Sesi, sebagai dasar koreksi manual. Deteksi otomatis berbasis jadwal tidak dipakai karena `sessions_config` tidak menyimpan jadwal sesi.

### Implementasi

Migrasi `20261113120000_session_active_dev_toggle.sql` (`schema_version` 76): `delete_config_master` (sesi hanya Developer), `reset_product_configuration` (ST nonaktif), `save_ots_registration` (sesi aktif untuk pendaftaran baru). API: `packages/api/src/config/handlers.ts` (guard status sesi, sesi baru selalu aktif), `packages/api/src/ots/handlers.ts` (validasi sesi aktif + pesan jelas). Web: `ConfigSection.tsx` (switch terkunci dan Hapus hanya Developer, placeholder select), `specs.tsx` (sesi baru tidak lagi default ST), `OtsDrawer.tsx` (invalidasi cache sesi, label tanggal & jam scan). Tes: `packages/api/test/config.test.ts`, `ots.test.ts`, `permission-enforcement.test.ts`, `apps/web/test/config-session-toggle.test.tsx`, `ots-drawer.test.tsx`, pgTAP `39_session_active_dev_toggle.sql`.

## A75 - Dua format nama produk + nama produk terkunci (14 November 2026)

Permintaan pengguna: selain format kode yang sudah ada, generator harus menghasilkan format yang memakai **nama produk**
secara langsung, dan **kedua format harus sama-sama valid saat diparse**.

```text
Format 1 (kode):        MTIX01SO60 - S1 - Tegal
Format 2 (nama):        01 - SO60 - Master Tiktok Indonesia - S1 - Tegal
```

### Keputusan

- Pembedaan format memakai **jumlah segmen**: 3 = format kode, 5 = format nama; 4 atau >=6 tetap invalid. Tidak ada
  tebakan dan tidak ada toleransi tanpa spasi untuk format nama.
- Format nama memakai `products.name` dari konfigurasi (bukan kode). Pencocokan nama saat parse menormalisasi
  besar-kecil huruf dan rangkaian spasi (`normalizeProductName`), tetapi tetap harus menunjuk **tepat satu** produk.
- Karena nama produk menjadi identitas yang ditulis ke OrderOnline:
  - nama produk **wajib unik** (index unik pada `normalize_product_name(name)`);
  - nama produk **tidak boleh memuat ` - `** (check `NOT VALID`, tulisan baru ketat);
  - nama produk **tidak boleh diubah setelah produk dipakai** (order/alias/key Zoom/report/akses tim). Satu-satunya jalan
    adalah nonaktifkan lalu buat produk baru (`PRODUCT_NAME_LOCKED`). Selama belum dipakai, nama masih boleh diperbaiki.
- Nama produk yang sudah ada tidak diubah dan tidak dihapus. Kalau ada duplikat, migrasi berhenti dengan daftar kode agar
  perbaikannya dilakukan sadar.
- Format kode tetap dipakai untuk target alias produk, remap Order Unmapped, dan OTS supaya target kanonik itu stabil
  terhadap penggantian nama produk.
- Generator menampilkan **dua hasil** dengan tombol **Copy terpisah** per format.

### Implementasi

- `packages/shared`: `normalizeProductName` (`domain/text.ts`); `buildProductNameVariants` /
  `validateProductNameVariants` (`domain/product-name.ts`, fungsi lama tidak berubah); parser dua format
  (`domain/product-parser.ts`, alasan gagal baru `UNKNOWN_ADVERTISER`, `UNKNOWN_TYPE_CODE`, `UNKNOWN_PRODUCT_NAME`,
  `AMBIGUOUS_PRODUCT_NAME`, dst).
- Web: `ConfigOption.name` (`lib/queries.ts`) dan `GeneratorPage` dua hasil + dua tombol Copy.
- API: `PRODUCT_NAME_LOCKED` dan `NAME_TAKEN` (`http/errors.ts`); guard nama di `config/handlers.ts` dan validasi pemisah di
  `config/resources.ts`.
- Migrasi `20261114090000_dual_product_name_format.sql` (`schema_version` 77): `normalize_product_name`,
  `master_detailed_parts`, `master_setting_parts` + `master_is_used` mengenali dua format, check pemisah, index unik nama.
- Tes: `packages/shared/test/product-name.test.ts`, `product-parser.test.ts`, `apps/web/test/render-p9.test.tsx`,
  `packages/api/test/config.test.ts`, pgTAP `supabase/tests/40_dual_product_name_format.sql`.

### Catatan operasional

- Sebelum `db push`, cek nama produk duplikat:
  `select public.normalize_product_name(name), string_agg(code, ', ') from public.products group by 1 having count(*) > 1;`
  Migrasi akan menolak jalan selama hasilnya tidak kosong.
- Order lama berformat kode tidak terpengaruh. Order berformat nama yang sudah masuk tetapi gagal parse juga tetap
  dihitung sebagai pemakaian produk oleh guard hapus konfigurasi.

## A76 - Follow Up Manual via WhatsApp (14 November 2026)

Permintaan pengguna: pimpro/advertiser perlu menghubungi peserta secara manual ketika gateway WA bermasalah.
Fitur ini **tidak mengirim pesan** dari aplikasi — operator membuka WhatsApp miliknya sendiri, sehingga pesan masih
bisa diedit di WhatsApp sebelum terkirim.

### Keputusan

- Template disimpan **per PRODUK x JENIS ACARA**, berisi 4 bubble `F1`-`F4` tanpa label nama. Semua pimpro/advertiser
  yang membuka produk yang sama melihat template yang sama.
- Jenis acara memakai **kode event type** (`SO`/`WO`/`WS`), bukan `orders.event_type`. Alasannya: Workshop ber-kind
  `hybrid` tersimpan sebagai `"Hybrid"`; kode asli dibaca dari `product_raw` (termasuk lewat alias). Bila raw tidak bisa
  diparse (mis. OTS), fallback ke nama jenis acara hanya jika kind-nya menunjuk tepat satu event type.
- Order **OTS ikut bisa di-FU** (nomornya ada di data OTS), tetapi placeholder `{link}` dirender kosong karena OTS tidak
  punya tiket/link online.
- Alur di modal: klik `F1`-`F4` -> preview (read-only; edit hanya di halaman pengaturan atau di WhatsApp) -> **Kirim**
  membuka `https://api.whatsapp.com/send?phone=62…&text=…` (bukan `wa.me`). Aplikasi tidak tahu status terkirim.
- Penanda "sudah dipakai": satu baris per `(order_id, slot)`, bubble yang sudah pernah dikirim berubah hijau dan tetap
  bisa diklik lagi. **Tidak ada riwayat isi pesan** — hanya penanda.
- Siapa pun yang punya izin **Order** dan akses produk tersebut boleh mengubah template produk itu. Setiap simpan
  mencatat `updated_by`/`updated_at` yang ditampilkan sebagai "terakhir diubah oleh".
- Menu: **Produk & Acara -> Template Follow Up**. Tombol `FU` ada di kolom Aksi Order dan di drawer detail Order.
- Placeholder: `{nama}` `{order_id}` `{produk}` `{pengiklan}` `{jenis}` `{batch}` `{sesi}` `{kota}` `{link}`.
  Placeholder asing ditolak saat simpan (seperti template WA Bot).

### Implementasi

- Migrasi `20261114095000_follow_up_templates.sql` (`schema_version` 78): tabel `follow_up_templates`
  (`product_id`, `event_type_id`, `slot` 1-4, `body`, `updated_by`) dan `order_follow_up_marks` (`order_id`, `slot`,
  `used_at`, `used_by_name`), RPC `save_follow_up_templates` + `mark_order_follow_up`. Kedua tabel service-only
  (RLS aktif tanpa policy).
- `packages/shared`: `domain/follow-up.ts` (placeholder, validasi, render, `toWhatsAppNumber`, URL `api.whatsapp.com`);
  parser kini mengembalikan `event_type_code`.
- API: `GET/POST /api/orders/:orderId/follow-up`, `GET/PUT /api/follow-up-templates`; cek `operasional.order` +
  cakupan produk (`actor_can_order`).
- Web: `FollowUpModal`, halaman `FollowUpTemplatePage`, kolom Aksi di Order, tombol di drawer, menu Produk & Acara.
- Tes: `packages/shared/test/follow-up.test.ts`, `packages/api/test/follow-up.test.ts`,
  `apps/web/test/follow-up.test.tsx`, pgTAP `supabase/tests/41_follow_up.sql`.

### Catatan operasional

- Template kosong = bubble tidak muncul di modal; isi F1-F4 lewat menu Template Follow Up.
- Nomor WA dinormalisasi ke `62…`; nomor yang tidak wajar membuat tombol Kirim nonaktif.
- Karena pesan dibuka di WhatsApp operator, aplikasi tidak bisa menjamin pesan benar-benar terkirim; warna hijau hanya
  menandai bahwa bubble sudah dipakai pada order tersebut.

## A77 - Koreksi tampilan HP: Order + Follow Up masuk Apps Lapangan (14 November 2026)

Permintaan pengguna: tombol Follow Up di kolom paling kanan sulit dijangkau di HP, dan beberapa akun lapangan tidak bisa
membuka Order sama sekali (harus pindah ke "tampilan web" dulu).

### Keputusan

- Tab bawah Apps Lapangan menjadi **Presensi · OTS · Scan · Order · Cari**. `Akun` dihapus dari tab dan dipindah ke menu
  avatar kanan atas: **Profil · Ganti Password · Tampilan Web · Logout**.
- Halaman **Profil** dan **Template Follow Up** tetap dapat dibuka dari mode lapangan (bukan tab), sehingga link
  "Atur template" pada modal Follow Up tidak terlempar ke Scan.
- Order di HP memakai **kartu**, bukan tabel lebar. Kartu dipakai di semua HP (mode lapangan maupun tampilan web di
  layar < 768px); desktop tetap tabel penuh. Isi kartu:
  - baris 1: **No · Order ID · Status**
  - baris 2: **Nama** (ellipsis) · **No HP**
  - baris 3: **kode produk** (bukan nama) · Sesi · Kota
  - baris 4: **F1-F4** selalu tampil, hijau + centang bila sudah dipakai. Slot tanpa template tetap bisa diklik dan
    langsung membuka WhatsApp kosong (tanpa parameter `text`).
- Nama/teks panjang memakai ellipsis CSS; nama lengkap tetap ada di `title` dan drawer detail (data tidak dipotong).
- Untuk mewarnai bubble tanpa 50 request, ditambah endpoint ringkas
  `GET /api/orders/follow-up-summary?ids=…` (maks 50 order) yang mengembalikan `slots` (punya template) dan `used`.
  Isi pesan tetap diambil saat bubble diketuk dan di-cache.

### Implementasi

- Web: `FieldAppShell` (tab + menu akun), `OrderPage` (varian kartu untuk HP), `OrderMobileList`,
  `FollowUpModal` (buka langsung ke slot yang diketuk + `onMarked`), `ProfilePage` (anchor `#ganti-password`).
- API: `getFollowUpSummaries` + rute `/api/orders/follow-up-summary`; tanpa perubahan database/migrasi.
- Tes: `apps/web/test/field-app.test.tsx`, `order-mobile.test.tsx`; unit API untuk endpoint ringkas.

## A78 - Satu kartu untuk Order & Presensi + Follow Up di Presensi (14 November 2026)

Permintaan pengguna: tampilan HP Presensi sudah bagus, jadi Order disamakan; Follow Up juga harus muncul di Presensi
(tab **Berdasarkan Order** dan **Realtime Presensi**).

### Keputusan

- Satu komponen kartu bersama (`MobileOrderCards`) dipakai **Order di semua HP** dan **Presensi mode lapangan**. Layout:
  - `No · Nama (ellipsis) · Jumlah Tiket · Status`
  - `Nama Produk (bukan kode, ellipsis) · Sesi · Kota`
  - `F1 · F2 · F3 · F4` (selalu tampil; hijau + centang bila sudah dipakai)
- **Sesi diterjemahkan** lewat `formatSession()`: `ST -> Sesi Tunggal`, `S1..S8 -> Sesi 1..8`, kode lain apa adanya.
- Kartu tidak lagi menampilkan Order ID/No HP (Order) maupun progres hadir/nama scanner (Presensi); semuanya tetap ada di
  drawer detail. Tujuannya satu: data utama saja, konsisten di kedua halaman.
- Follow Up memakai hook bersama (`useFollowUpActions`): ringkasan halaman (slot + used + quantity), preview template,
  WhatsApp kosong untuk slot tanpa template, dan penanda warna setelah Kirim. Penanda tetap per `order + slot`, jadi
  status hijau konsisten antara Order dan kedua tab Presensi.
- `Jumlah Tiket` Order diambil dari endpoint ringkas yang sudah ada (`/api/orders/follow-up-summary`) yang kini juga
  mengembalikan `quantity` — tanpa mengubah RPC `orders_page` dan tanpa migrasi.

### Implementasi

- Web: `pages/shared/MobileOrderCards.tsx`, `lib/useFollowUpActions.ts`, `lib/format.ts` (`formatSession`),
  `OrderPage`, `PresensiPage` (kartu di dua tab), `FollowUpModal` menerima target minimal (Order/Presensi).
- API: `getFollowUpSummaries` menambah `quantity`.
- Tes: `apps/web/test/order-mobile.test.tsx`, `field-app.test.tsx`, `format.test.ts`, unit API ringkasan.

## A79 - Notes menjadi Chat Internal + Kalender Event (16 November 2026)

Permintaan pengguna: Notes tidak perlu tanggal/detail acara — murni chat antar user; dan perlu kalender event
(Nama Produk, Seminar/Webinar/Workshop, tanggal, jam, lokasi/platform) dengan izin yang bisa diatur di checklist
Konfigurasi Role.

### Keputusan

- **Advertiser Notes dihapus total**: tabel, 3 RPC, 2 izin, ringkasan order/spend, dan filter status/produk/batch.
  Data lama tidak dimigrasikan (keputusan pengguna: hapus total).
- **Chat Internal**: panel kanan dengan ikon chat saja (tanpa label teks), badge belum dibaca, daftar percakapan
  1:1, bubble dua arah, dan form pesan baru.
- **Penerima**: pilih **role** dulu, lalu **"Semua [Role]"** atau satu nama. Role apa pun boleh mengirim ke role
  mana pun. Kiriman "Semua" di-fan-out menjadi satu percakapan per penerima; tidak ada thread grup dan tidak ada
  nama "Semua Advertiser" di daftar penerima.
- **Kalender Event**: menu **Kalender Event** di grup Acara; tampilan bulan + agenda; field produk (pilih dari
  daftar), jenis acara (Seminar/Webinar/Workshop), tanggal, jam mulai, lokasi/platform. Tidak ada kolom nama event
  bebas — nama tampilan diturunkan dari produk + jenis.
- **Izin baru di checklist**: `operasional.chat` + `action.send_chat` (default semua role),
  `operasional.event_calendar` (default semua role) + `action.manage_event_calendar` (default Manajer + Admin).

### Implementasi

- Migrasi `20261116120000_chat_dan_kalender_event.sql` (`schema_version` 79): drop notes lama, tabel
  `chat_threads`/`chat_messages` + 4 RPC chat, tabel `event_calendar`, 4 izin baru, `can_read_configuration`
  dibersihkan dari izin notes.
- API: `packages/api/src/chat/handlers.ts`, `packages/api/src/event-calendar/handlers.ts`, route baru, error
  `DF024 -> RESOURCE_NOT_FOUND`.
- Shared: konstanta izin chat/kalender; key notes lama dihapus.
- Web: `pages/chat/ChatWorkspace.tsx` (menggantikan `AdvertiserNotesWorkspace`), `pages/calendar/EventCalendarPage.tsx`,
  `lib/chat.ts`, `lib/event-calendar.ts`, navigasi + rute `/kalender` + peta izin.
- Tes: `packages/api/test/chat.test.ts`, `event-calendar.test.ts`, `apps/web/test/chat.test.tsx`,
  `event-calendar.test.tsx`, pgTAP `42_chat.sql` + `43_event_calendar.sql`.

### Revisi A79 — tampilan grid Kalender Event (16 November 2026)

- Chip grid bulan hanya memuat **kode produk + jenis acara berwarna**; lokasi & jam tampil di agenda dan modal
  detail.
- Warna jenis: **Seminar merah soft, Webinar biru, Workshop amber**, dengan legend di atas grid.
- Maksimal **3 event per tanggal**; sisanya menjadi **"+N lainnya"**.
- Klik tanggal membuka modal daftar lengkap hari itu (jam, kode + nama produk, jenis, lokasi) + tombol
  **Tambah Event** untuk pemegang izin.
- Lebar minimum grid dinaikkan agar isi chip muat; agenda tetap daftar lengkap. Tanpa migrasi/API baru.
- Tes: `apps/web/test/event-calendar.test.tsx`.
- Revisi kecil: ukuran teks chip disamakan **9px** untuk kode produk (bold), jenis (berwarna), dan
  lokasi/platform (normal); teks "+N lainnya" ikut 9px.
- Agenda: urutan kolom **Tanggal - Produk - Lokasi/Platform - Jam - Jenis**; tanggal satu baris
  (`whitespace-nowrap`); lokasi diberi lebar **42ch / min 260px** dan teks utuh (boleh turun baris, tidak
  dipotong); baris diurutkan per tanggal lalu produk lalu jam sehingga event dari produk yang sama berurutan.
- Revisi chip: lokasi/platform dihapus dari chip grid; cukup **kode produk + jenis** agar tidak penuh. Detail
  tetap ada di modal harian dan agenda.

### Revisi Konfigurasi Zoom - tombol Hapus (16 November 2026)

- Kolom **Aksi** pada daftar mapping Zoom kini selalu memuat **Edit** dan **Hapus** bagi pemegang izin
  `config.zoom`; syarat tambahan `action.delete_master` untuk Zoom dicabut.
- API `deleteWebinar` cukup `requirePermission('config.zoom')`; `assertProductAccess` tetap membatasi hapus
  ke produk yang menjadi wewenang user. Tiket, integrasi, dan kamus master tetap memerlukan
  `action.delete_master`.
- Tes: `apps/web/test/team-zoom.test.tsx`, `packages/api/test/permission-enforcement.test.ts`.

## A80 - Kalender Iklan, deadline batch, dan kedisiplinan pengiklan (19 November 2026)

Permintaan pengguna: menu Kalender menjadi dua tab (**Kalender Event** dan **Kalender Iklan**);
Kalender Iklan mencatat deadline tayang iklan per event; Performa/Analitik menampilkan tiket
dengan pembanding bulan lalu, ROAS, kedisiplinan, Top 2 Event, dan halaman detail.

### Keputusan

- **Menu** `Kalender Event` diganti menjadi **`Kalender`** dengan dua tab. Rute tetap `/kalender`
  dan izin lihat tetap `operasional.event_calendar`.
- **Satu deadline = satu batch per pengiklan** (`advertiser_id + product_code + batch`), bukan per
  jadwal. Satu batch biasanya berisi banyak jadwal, dan satu tanggal tayang berlaku untuk semuanya.
  Event hanya menjadi konteks/prefill; memilih event lain di batch yang sama tidak membuat deadline
  kedua.
- **Tanggal tayang tidak diinput manual.** Prioritas: order/lead pertama untuk batch itu (OTS
  dikecualikan); bila belum ada lead sama sekali, `date_from` report spend pertama.
- **Skor per batch 0–10**: tepat waktu 10; terlambat 1–3 hari 8; 4–7 hari 6; 8–14 hari 4;
  15–30 hari 2; lebih dari 30 hari atau deadline lewat tanpa data 0.
  `discipline_rate = total skor / (10 x jumlah batch dinilai)`.
- **Batch belum jatuh tempo dan belum tayang** berstatus `upcoming`, tidak diberi 0, dan tidak masuk
  penyebut karena belum bisa terlambat. Batch yang sudah tayang sebelum deadline tetap dinilai 10.
- **Kartu pengiklan** hanya memuat: Nama, Tiket Terjual + delta vs bulan kalender sebelumnya, ROAS
  (menggantikan Closing Rate), Kedisiplinan, Top 2 Event (level produk), dan Lihat Detail.
- **Detail pengiklan** memuat Total Spend, Total Omzet, Total Tiket, Profit/Boncos, Closing Rate,
  ROAS, Kedisiplinan beserta rincian band, dan Top 3 Event (level produk).
- **Izin baru** `action.manage_ad_calendar` (default Manajer + Admin). Melihat tab memakai izin
  Kalender Event yang sudah ada.

### Implementasi

- Migrasi `20261119120000_ad_calendar_dan_performance_discipline.sql` (`schema_version` 80):
  tabel `ad_calendar`, helper `ad_calendar_publish_date`/`ad_calendar_scores`, RPC
  `ad_calendar_page`, dan `advertiser_performance` diperluas dengan `prev_tickets` + field
  `discipline_*`.
- API: `packages/api/src/ad-calendar/handlers.ts`, route `GET/POST/PATCH/DELETE /api/ad-calendar`,
  error `DF025 -> AD_CALENDAR_EXISTS`.
- Web: `pages/calendar/CalendarPage.tsx`, `AdCalendarTab.tsx`, `lib/ad-calendar.ts`,
  `PerformancePage` (kartu, tabel, detail), navigasi `Kalender`.
- Tes: `packages/api/test/ad-calendar.test.ts`, `apps/web/test/ad-calendar.test.tsx`,
  pgTAP `supabase/tests/44_ad_calendar.sql`, update tes navigasi dan Performa.

### Perbaikan A80 — `ad_calendar_page` memakai aktor (19 November 2026)

Backend memanggil PostgREST dengan service key, sehingga `auth.uid()` di dalam RPC bernilai NULL dan
pengecekan izin internal selalu menolak — developer/owner pun mendapat `FORBIDDEN` saat membuka tab
Kalender Iklan. Migrasi `20261119130000_ad_calendar_page_actor.sql` (`schema_version` 81) mengubah
`ad_calendar_page` menjadi `ad_calendar_page(p_actor, p_from, p_to)`, memeriksa
`actor_has_permission(p_actor, 'operasional.event_calendar')` + `actor_can_product`, dan hanya
memberi EXECUTE ke `service_role`. Handler `GET /api/ad-calendar` mengirim `p_actor` dari sesi.

## A82 - Citta - DVFLOW AI via grup WhatsApp (19 November 2026)

Permintaan pengguna: Citta cukup menangani tiga hal - reminder yang sudah ada, menulis jadwal terbaru, dan menghapus jadwal. Komunikasi lewat grup WhatsApp, bukan chat in-app. Citta hanya dipanggil oleh perintah `/add` atau `/delete`; tanpa prefix itu tidak ada panggilan AI, baca data, tulis data, atau balasan. Produk tidak perlu disebut karena sudah ditentukan oleh grup di `wa_product_groups`.

### Keputusan

- **Kanal v1 hanya grup WhatsApp.** Chat in-app Citta ditunda.
- **Pemicu ketat**: `^\s*/(add|delete)\b`; pesan lain berhenti sebelum database disentuh. `YA`/`BATAL` hanya diproses bila ada draft pending di grup itu (tidak memanggil AI).
- **Produk dari grup**, bukan dari teks. Grup harus `is_active` dan `ai_enabled` (kolom baru, default **mati**). Grup pengiklan yang sudah ada tidak otomatis boleh memerintah.
- **Preview wajib**: blok konfirmasi dirender server dari draft, bukan ditulis model. Konfirmasi lewat `YA` (atau `YA 2` bila lebih dari satu baris) / `BATAL`. Draft berlaku 60 menit dan terikat ke grup.
- **Hanya membuat dan menghapus** `event_calendar`. Kalender Iklan belum termasuk. `/delete` menolak event yang punya baris `ad_calendar`; snapshot baris disimpan sebelum delete.
- **Jenis acara** eksplisit dipakai apa adanya; bila tidak disebut, lokasi online (Zoom/GMeet/online/virtual) -> Webinar, tempat fisik -> Seminar, selain itu tanya. Preview menandai `(dari lokasi)`.
- **Kota** disimpan di kolom baru `event_calendar.city`.
- **Akun sistem Citta**: role `citta_ai` (`is_system`, `is_assignable=false`) + user `citta_ai` (`users.is_system`, tidak bisa login, tidak muncul di Add Team). Semua baris buatan Citta memakai `source='ai'` + `ai_draft_id`.
- **API key LLM di dashboard**: halaman WA Admin Bot > tab **Citta AI**, key disimpan terenkripsi memakai `INTEGRATION_ENCRYPTION_KEY` dan tidak pernah dikembalikan ke browser. Ada tombol **Tes Koneksi**. Model default `deepseek-flash`, base URL `https://api.deepseek.com`, thinking dimatikan.
- **Izin baru** `config.ai_citta` (Developer/Owner). Checkbox `ai_enabled` per grup tetap memakai `config.wa_bot`.
- **Webhook Fonnte** memakai secret path `FONNTE_WEBHOOK_SECRET`; 404 bila kosong/salah. Dedupe `inboxid` (fallback hash). Hanya pesan grup yang dikenal yang diproses. Retensi: `ai_runs` + `wa_ai_inbox` 30 hari, `ai_drafts` non-pending 90 hari.

### Implementasi

- Migrasi `20261119140000_citta_ai_grup.sql` (`schema_version` 82): role/user sistem, `wa_product_groups.ai_enabled`, `event_calendar.city/source/ai_draft_id`, tabel `ai_settings`/`ai_drafts`/`ai_runs`/`wa_ai_inbox`, RPC `ai_confirm_draft`/`ai_cancel_draft`, izin `config.ai_citta`.
- API: `packages/api/src/ai/{deepseek,parser,handlers}.ts`, route `/api/ai/*` + `POST /api/webhooks/fonnte/:webhookSecret`. `sendWhatsAppMessage` menerima `inboxid`.
- Web: tab **Citta AI** di `WaBotPage` + `AiCittaSection`; checkbox Citta pada dialog grup produk; kolom Kota di Kalender Event.
- Tes: `packages/api/test/ai-citta.test.ts` (11 kasus), update `apps/web/test/wa-bot.test.tsx`; seluruh suite lulus.

## A83 - KPI Performa global + detail tahun + snapshot bulanan (20 November 2026)

Permintaan pengguna: di halaman Performa/Analitik ada input KPI tiket; tiap kartu pengiklan mengevaluasi tiket terhadap KPI dan menampilkan badge di pojok kanan. Detail pengiklan harus memuat tahun kalender penuh (bukan hanya bulan ini dan bulan lalu), dengan filter hanya pengiklan dan produk. Bulan berjalan + 2 bulan sebelumnya tetap live; bulan yang lebih lama dibekukan agar pengambilan data tidak berat.

### Keputusan

- **KPI satu angka global per bulan** untuk semua pengiklan, disimpan di `performance_kpi_targets`. Badge: tiket >= KPI = Memenuhi KPI; tiket < KPI = Tidak Memenuhi KPI; belum ada KPI = tanpa badge.
- **Badge/input KPI hanya untuk periode satu bulan** (bulan berjalan atau satu bulan penuh). Periode multi-bulan menyembunyikan badge karena perbandingan total multi-bulan dengan KPI bulanan menyesatkan.
- **Izin input KPI memakai `operasional.analytics`** (tanpa izin baru). Browser membaca KPI lewat RLS; penulisan lewat backend `PUT /api/performance/kpi`.
- **Detail memakai tahun kalender berjalan** (Jan-Des), tanpa pilihan tahun. Filter detail hanya Pengiklan dan Produk; batch/periode/granularitas disembunyikan.
- **Live = bulan berjalan + 2 bulan sebelumnya.** Bulan yang lebih lama dibekukan sebagai snapshot per pengiklan x produk. Cron harian 01.00 WIB memanggil `performance_freeze()`.
- **Satu rumus**: `performance_month_resume(p_month)` dipakai freeze, detail live, dan dashboard satu bulan, sehingga angka live dan snapshot tidak berbeda rumus.
- **Snapshot tidak berubah** walau ada refund/edit order setelah bulan dibekukan. Snapshot menyimpan nama pengiklan/produk agar histori tidak berubah saat nama diubah.
- **Dashboard tetap memakai `advertiser_performance` live**; detail tahun memakai `advertiser_performance_year` yang menggabungkan snapshot dan live.

### Implementasi

- Migrasi `20261120100000_performance_kpi_dan_snapshot.sql` (`schema_version` 83): tabel `performance_kpi_targets`, `performance_monthly`, `performance_frozen_months`; fungsi `performance_month_resume`, `performance_freeze`; RPC `advertiser_performance_year`; cron `dvflow_performance_freeze`.
- API: `packages/api/src/performance/handlers.ts` + route `GET/PUT /api/performance/kpi`.
- Web: input KPI + badge di kartu; detail tahun dengan tabel Rincian Bulanan; filter detail hanya pengiklan/produk; label Beku/Berjalan; baris KPI per bulan.
- Tes: `packages/api/test/performance-kpi.test.ts`, update `apps/web/test/performance.test.tsx`; pgTAP `supabase/tests/46_performance_kpi_snapshot.sql`.

## A84 - Kalender Iklan otomatis dari Citta + tanda data belum lengkap (19 November 2026)

Permintaan pengguna: saat draft `/add` dikonfirmasi, Citta langsung membuat deadline di **Kalender Iklan** dari tanggal event paling awal dikurangi 21 hari. Batch dan pengiklan tidak wajib disebut di chat: data tetap disimpan, diberi tanda **(!)** di web, dan dilengkapi manual lewat halaman Kalender Iklan. Bila H-21 sudah lewat, pakai H-14. Ringkasan konfirmasi juga dikirim ke grup.

### Keputusan

- **Dasar deadline adalah event paling awal yang benar-benar tersimpan** pada draft yang dikonfirmasi (bukan tanggal yang gagal validasi/duplikat). Bila `YA 2`, hanya baris yang dipilih yang dihitung.
- **H-21; bila sudah lewat -> H-14.** Jika H-14 juga sudah lewat, tanggal H-14 tetap dicatat (tidak mencari H-7) agar aturan tetap sederhana dan terlihat di UI.
- **Batch opsional, sentinel `?`.** Batch kosong/tidak valid disimpan sebagai `?`. **Pengiklan opsional, `advertiser_id` NULL.** Tidak ada pengiklan palsu; baris tanpa pengiklan tidak ikut skor kedisiplinan sampai dilengkapi.
- **Tanda belum lengkap** = `advertiser_id IS NULL` atau `batch = '?'`. UI Kalender Iklan menampilkan `!` di grid, agenda, detail, dan modal edit. Operator memilih pengiklan/mengisi batch lewat edit; setelah disimpan baris menjadi `source='manual'`.
- **Baris manual tidak pernah ditimpa Citta.** `ad_calendar.source` (`manual`/`ai`) + `ai_draft_id`; konfirmasi AI hanya meng-update baris `source='ai'`. Baris manual dengan kunci yang sama dilewati dan dilaporkan di ringkasan.
- **Batch `?` boleh muncul beberapa kali.** Tidak ada unique index untuk baris tanpa pengiklan: setiap draft membuat barisnya sendiri, sehingga batch berbeda yang sama-sama belum menyebut nomor batch tidak saling menimpa. Setelah operator mengisi batch/pengiklan, baris menjadi `source='manual'`.
- **Konfirmasi lewat dashboard** memakai `POST /api/ai/drafts/:id/confirm`, izin `config.ai_citta`, memanggil RPC `ai_confirm_draft` dengan `p_selection = null`; tidak memanggil AI. Ringkasan hasil (termasuk deadline/batch/!) dikirim ke grup memakai token Fonnte yang sudah ada.
- **`/delete` hanya diblokir deadline manual.** Event yang hanya punya deadline otomatis `source='ai'` boleh dihapus dari chat; baris deadline AI ikut dihapus agar tidak menggantung. Deadline `source='manual'` tetap memblokir penghapusan sampai operator menghapusnya di Kalender Iklan.
- **Draft yang sudah dikonfirmasi sebelum A84 tidak dibuatkan baris mundur.** Event lama tetap ada; deadline iklannya dapat ditambahkan manual atau lewat `/add` baru bila memang perlu.

### Implementasi

- Migrasi `20261120110000_ad_calendar_auto_incomplete.sql` (`schema_version` 84): `ad_calendar.advertiser_id` nullable, kolom `source`/`ai_draft_id`, partial unique index, `ad_calendar_page` mengembalikan `incomplete`/`source` dan memakai `LEFT JOIN advertisers`, serta `ai_confirm_draft` membuat deadline H-21/H-14.
- API: parser mengekstrak `batch` + `advertiser_codes` (dibatasi ke pengiklan aktif produk); preview menampilkan batch/pengiklan/deadline + peringatan `(!)`; endpoint `POST /api/ai/drafts/:id/confirm`; `renderConfirmResult` menambahkan ringkasan Kalender Iklan.
- Web: tombol **Konfirmasi** + modal di tab Citta AI (kolom Baris + badge `!`), tombol **Konfirmasi** mengirim ringkasan ke grup; `AdCalendarTab` menampilkan `!` dan peringatan di modal edit.
- Tes: `packages/api/test/ai-citta.test.ts` (4 kasus A84), `apps/web/test/wa-bot.test.tsx` (1 kasus tombol Konfirmasi), pgTAP `supabase/tests/47_ad_calendar_auto.sql` (H-21/H-14, incomplete, manual skip, halaman, hapus deadline AI).

## A85 - Perapian toolbar KPI Performa + hapus penanda beku (20 November 2026)

Permintaan pengguna: toolbar pengiklan di halaman Performa/Analitik tidak rapi karena field KPI memakai label visual `KPI Nov 2026` dan bercampur dengan pencarian/urut/toggle; field KPI diminta memakai placeholder `Atur KPI Pengiklan` seperti field cari pengiklan. Di halaman detail pengiklan, badge `Beku` pada tabel Rincian Bulanan dinilai tidak perlu; badge `Berjalan` tetap.

### Keputusan

- **Field KPI tanpa label visual**: placeholder `Atur KPI Pengiklan`; konteks bulan hanya di `aria-label` untuk pembaca layar, mengikuti pola `TextInput` toolbar filter. Nilai, validasi, dan endpoint KPI tidak berubah.
- **Header dua baris**: baris pertama judul + jumlah pengiklan dengan kontrol cari/urut/tampilan di kanan; baris kedua input KPI + Simpan. Semua kontrol setinggi 36px (toggle 32px di dalam wadah 36px) dan memakai `items-center` agar sejajar.
- **Badge `Beku` dihapus** dari tabel Rincian Bulanan; deskripsi tabel tidak lagi menjelaskan snapshot beku. `is_frozen` tetap ada di respons RPC dan tipe data, hanya tidak dirender.
- **Badge `Berjalan` dipertahankan** untuk bulan berjalan/parsial.

### Implementasi

- Web: `apps/web/src/pages/performance/PerformancePage.tsx` — toolbar `PerformanceDashboardView` dua baris + placeholder/`ariaLabel` KPI; `PerformanceMonthlyTable` tanpa badge Beku.
- Tes: `apps/web/test/performance.test.tsx` — fixture detail `is_frozen`, assertion tidak ada teks `Beku`, dan placeholder/`aria-label` KPI baru. Tanpa migrasi (`schema_version` tetap 84).

## A86 - Perbaikan konfirmasi `YA` Citta + tanggal berhari + label Workshop (20 November 2026)

Laporan pengguna: setiap `/add` menerima preview, tetapi balasan `YA`/`YA 2` di grup tidak pernah diproses - draft "masuk ke sistem" (muncul di dashboard), tidak ada balasan yang terkirim ke Fonnte, dan konfirmasi akhirnya harus dilakukan manual lewat web.

### Keputusan

- **Akar masalah: kunci dedupe berbasis isi pesan.** Webhook Fonnte mengirim `inboxid` dan `timestamp` sebagai **angka**; `readString` hanya menerima string sehingga keduanya menjadi kosong dan kunci jatuh ke `sha256(grup|member|pesan)`. `YA` pertama diproses, semua `YA` berikutnya dari grup + member yang sama dianggap duplikat dan dibuang sebelum draft dibaca. Bukti produksi: satu-satunya baris `confirm` dari WhatsApp (`2026-11-19T06:13:10Z`) berkunci `sha256("120363323062166008@g.us|161460789498025@lid|YA|")`; draft 20 November dikonfirmasi dari dashboard tanpa baris inbox.
- **`readScalarString`** menerima string atau angka; dipakai untuk `sender`, `member`, `inboxid`/`msgid`, dan `timestamp`.
- **Urutan kunci dedupe**: `inbox:<id>` -> `hash:` dengan timestamp -> `hash:` dengan jendela 60 detik dari clock server. Jendela hanya menahan retry Fonnte; `YA` yang dikirim manusia beberapa menit kemudian tetap diproses. Kunci baru diberi prefix agar tidak bentrok dengan baris lama.
- **Klaim dedupe dilepas saat pemrosesan gagal** (`releaseInboxClaim`) supaya satu error sesaat tidak mengunci pesan itu selamanya; percobaan ulang Fonnte tetap bisa diproses. Pesan duplikat kini dicatat di log, tidak lagi senyap.
- **Tanggal di pesan WhatsApp memakai nama hari** (`formatDateIdWithDay`, mis. `Senin, 30 Nov 2026`) pada preview `/add`, ringkasan simpan/hapus, preview `/delete`, deadline Kalender Iklan, dan pesan "tidak ada jadwal"/"deadline manual".
- **Ringkasan simpan/hapus menampilkan jenis acara**, sehingga baris `Workshop` ditandai jelas sebagai `Workshop`.
- Tanpa migrasi; semua data lama tetap sah (baris `wa_ai_inbox` lama tidak perlu dihapus karena kunci baru berprefix).

### Implementasi

- API: `packages/api/src/http/response.ts` (`readScalarString`), `packages/api/src/ai/parser.ts` (`formatDateIdWithDay`), `packages/api/src/ai/handlers.ts` (kunci dedupe, pelepasan klaim, format pesan).
- Tes: `packages/api/test/ai-citta.test.ts` - `inboxid` numerik, `timestamp` numerik, jendela dedupe tanpa id pesan, dan pesan chat berisi nama hari + label Workshop.

## A87 - Card Report Iklan: banyak budget per batch + koreksi hitung dobel (21 November 2026)

Permintaan pengguna: input report spend saat ini memaksa memilih produk, batch, dan pajak setiap kali. Pengguna ingin membuat **Card Report** dulu (semacam template), lalu cukup menambah budget; card tetap berjalan sampai ditandai **Selesai**, baru masuk tabel resume. Kasus nyata: satu pengiklan memakai dua akun iklan dengan PPN berbeda; report diinput dua kali, sehingga leads/paid di tabel terlihat dihitung dua kali. Solusinya, satu report/card harus bisa memuat banyak baris budget, masing-masing dengan PPN sendiri.

### Keputusan

- **Satu card = pengiklan + produk + batch + jenis acara.** Card punya nama, status `berjalan`/`selesai`, dan `finished_at`. Nama default dari produk + batch + jenis acara, tetap bisa diedit.
- **Baris budget tetap di `ad_spend_reports`.** Tabel lama tidak diganti agar Performa, Kalender Iklan, WA Bot, dan status tetap membaca data yang sama. Kolom baru `card_id` menghubungkan baris ke card.
- **PPN per baris.** Tidak ada satu PPN global. PPN card = jumlah PPN tiap baris; spend card = jumlah spend tiap baris. UI memakai state baris yang stabil agar pajak tidak tertukar saat baris lain diubah/ditambah/dihapus.
- **Order dihitung sekali per card.** RPC `ad_spend_report` mengelompokkan baris per card, mencocokkan order per rentang baris, lalu `distinct order_id`. Dua baris budget yang menutupi order yang sama tidak menggandakan leads/paid/omzet/tiket.
- **Status Selesai bukan lock.** Advertiser pemilik, owner, manajer, dan developer tetap bisa edit. Izin baru `action.manage_spend`; advertiser tetap memakai `action.input_spend`. Buat card baru tetap hanya advertiser (pengiklan dari akun).
- **Card Berjalan di grid atas, card Selesai di tabel resume.** KPI menghitung keduanya. Card Selesai bisa "Buka Lagi".
- **Migrasi data lama tidak mengubah nilai report.** Tiap kombinasi pengiklan + produk + batch + jenis acara dibungkus menjadi satu card; report lama menjadi baris budget di dalamnya.
- **Dua batch terakhir per produk + jenis acara.** Offline, Online, dan Hybrid dihitung terpisah. Urutan memakai aktivitas terbaru dari report atau order. Dua batch teratas berstatus `berjalan`; sisanya `selesai`.
- **Batch dari order tanpa report** mendapat card template `berjalan` dengan rentang tanggal order di card, tanpa baris budget 0. Ini mencegah Kalender Iklan menganggap batch sudah dilaporkan.
- **Manajer otomatis** mendapat `operasional.report_spend` + `action.manage_spend`; owner/developer sudah otomatis penuh lewat aturan full-access.

### Implementasi

- Migrasi `20261121120000_ad_spend_cards.sql` (`schema_version` 85): tabel `ad_spend_cards`, `card_id` + index di `ad_spend_reports`, trigger `ad_spend_reports_set_card`, backfill card/2 batch terakhir, izin `action.manage_spend`, RPC `save_ad_spend_card`/`delete_ad_spend_card`, dan `ad_spend_report` baru (`summary`, `cards`, `rows`, `sessions`, `comparison`; `spends[]` per card).
- API: `packages/api/src/ad-spend/handlers.ts` + route `POST/PATCH/DELETE /api/ad-spend-cards`; validasi 1�20 baris, tanggal, spend, PPN, dan id baris.
- Web: `apps/web/src/pages/report-spend/ReportSpendPage.tsx` � grid card Berjalan, modal card multi-budget, tabel resume Selesai; `Modal` menerima ukuran `lg`; `DateRangeField` menerima `id` unik untuk beberapa baris.
- Tes: pgTAP `supabase/tests/48_ad_spend_cards.sql`, update `24_ad_spend_reports.sql` (satu baris per card) dan `44_ad_calendar.sql` (rentang cek upcoming yang tidak bergantung akhir bulan); API `packages/api/test/ad-spend.test.ts`; web `apps/web/test/report-spend-card.test.tsx`.

## A88 - Card Report sebagai template + laporan harian + resume draft 3 bulan + sync penugasan produk (21 November 2026)

Permintaan pengguna: card Report Spend jangan menampilkan budget 1, budget 2, dst. Card harus benar-benar hanya untuk input; hasil input masuk tabel terpisah dengan dua tab **Laporan Berjalan** dan **Laporan Selesai**. Tombol "Tambah Budget" berubah menjadi **Tambah Laporan**. Satu card tetap boleh punya beberapa baris budget/akun dengan PPN berbeda, tetapi tampil sebagai satu laporan harian. Card yang sudah Selesai masih bisa diperiksa/diedit lewat draft; setelah 3 bulan hanya resume yang disimpan. Pengguna juga meminta penugasan produk di Add Team dan Status Pengiklan/Pengiklan disinkronkan.

### Keputusan

- **Tiga level**: `ad_spend_cards` (template) ? `ad_spend_report_entries` (laporan harian) ? `ad_spend_reports` (baris budget + PPN).
- **Card hanya setting**: nama, produk, batch, jenis acara. Tidak ada budget di card/grid card.
- **Tambah Laporan**: satu entry dengan tanggal dan beberapa baris budget. Entry tidak boleh bertumpuk dalam satu card; akun berbeda digabung dalam satu entry. Leads/Paid/Tiket/Omzet dihitung sekali per entry/card.
- **Laporan Berjalan** = entry dari card Berjalan. **Laporan Selesai** = resume snapshot card Selesai.
- **Selesai** membuat `ad_spend_resumes` snapshot. Card + entry + baris budget tetap ada selama **draft 3 bulan** (dihitung dari `finished_at`).
- **Draft read-only**. Untuk mengedit/menambah laporan, pengguna harus klik **Aktifkan**; resume dihapus sementara, card kembali Berjalan. Saat Selesai lagi, resume baru dibuat dan timer 3 bulan dihitung dari tanggal Selesai baru.
- **Setelah 3 bulan**, cron `purge_ad_spend_drafts()` menghapus card + entry + baris budget; resume dibekukan (`frozen_at`, `card_id = NULL`) dan tetap tampil sebagai Final.
- **KPI selalu semua data** (entry aktif + resume), tetap mengikuti filter halaman. Tiket per Sesi/Perbandingan Pengiklan memakai laporan harian aktif.
- **Card transisi 2 batch terakhir** dibuat sekali saat migrasi: per produk + jenis acara (Offline/Online/Hybrid), hanya advertiser yang memegang produk setelah sync **dan** punya report/lead di batch itu. Tidak ada card kosong. Card lama A87 tidak diduplikasi.
- **Sinkronisasi produk dua arah**: Add Team (`user_product_access`) ? Status Produk/Pengiklan (`product_advertisers`). Role Advertiser wajib produk eksplisit; `has_all_product_access` dipaksa false dan advertiser lama dengan Semua Produk dikosongkan.
- **Produksi yang terlihat berubah**: Adnan (03) mendapat mapping CHID+MTIX; Andre (07) EXPN+UMKM; Yosef (08) CHID+TAXX; Riyan (05) kehilangan Semua Produk dan menjadi kosong.

### Implementasi

- Migrasi:
  - `20261121150000_product_assignment_sync.sql` (`schema_version` 86): helper `sync_advertiser_product_mapping`/`sync_advertiser_user_access`, backfill union, `admin_create_user`/`admin_update_user`/`set_product_advertisers`/`set_advertiser_products` disinkronkan.
  - `20261121160000_ad_spend_entries_schema.sql` (87): tabel entry, `entry_id`, backfill entry dari baris lama, exclusion anti-tumpuk, trigger kompatibilitas.
  - `20261121170000_ad_spend_resumes.sql` (88): tabel resume, `refresh_ad_spend_resume`, `finish_ad_spend_card`, `activate_ad_spend_card`, CRUD entry, `save_ad_spend_card` setting-only, block trigger card Selesai, `purge_ad_spend_drafts` + cron, resume backfill, card transisi 2 batch.
  - `20261121180000_ad_spend_report_read.sql` (89): `ad_spend_report` baru (`summary`, `cards`, `entries`, `resumes`, `sessions`, `comparison`).
- API: route card + `.../reports` + `.../finish` + `.../activate`; error `DF027 -> AD_SPEND_CARD_ARCHIVED`, `DF028 -> AD_SPEND_ENTRY_OVERLAP`, `DF029 -> AD_SPEND_NO_REPORTS`; advertiser dipaksa `has_all_product_access=false`.
- Web: `ReportSpendPage` card grid settings-only, modal Tambah Laporan, tab Laporan Berjalan/Selesai, detail resume + Aktifkan; `TeamPage` menyembunyikan Semua Produk untuk Advertiser; label Status Produk diperbarui.
- Tes: `supabase/tests/48_ad_spend_cards.sql`, `49_product_assignment_sync.sql`, update `24_ad_spend_reports.sql`; API `ad-spend.test.ts`; web `report-spend.test.tsx`, `report-spend-card.test.tsx`, `team-advertiser.test.tsx`.

## A89 - Card Report privat per pengiklan + Tambah Deadline multi-pengiklan (22 November 2026)

Permintaan pengguna: (1) Card Report milik pengiklan lain masih muncul di akun Advertiser yang ditugaskan ke produk yang sama; card harus privat per pengiklan. (2) Saat menambah deadline di Kalender Iklan, pengiklan seharusnya bisa dipilih lebih dari satu.

### Keputusan

- **Hanya grid Card Report yang privat.** Akun Advertiser hanya melihat card milik pengiklannya sendiri. Laporan Berjalan/Selesai, KPI, tabel tiket per sesi, dan perbandingan pengiklan tetap memakai scope produk (A44), sehingga pengiklan di produk yang sama tetap saling melihat laporan.
- **Akun staff tetap melihat semua card** dalam scope produknya (manajer, owner, developer, pimpro, dan admin yang ditugaskan). Akun Advertiser tetap dibatasi walau role-nya diberi izin kelola.
- **Tambah Deadline boleh centang beberapa pengiklan.** Satu submission membuat **satu baris deadline per pengiklan** dengan event, batch, dan tanggal deadline yang sama. Status, tanggal tayang, dan skor tetap dihitung per pengiklan.
- **Pengiklan yang sudah punya deadline untuk produk + batch itu dilewati**, sisanya tetap dibuat dan dilaporkan di respons. Bila semua sudah ada, API membalas `409 AD_CALENDAR_EXISTS`.
- **PATCH tetap satu pengiklan per baris**, karena mengedit satu deadline. Body lama `advertiser_code` tetap didukung untuk kompatibilitas.
- **Tidak ada perubahan skema untuk multi-pengiklan**; unique constraint `(advertiser_id, product_code, batch)` yang sudah ada tetap menjadi penjaga.

### Implementasi

- Migrasi `20261122120000_ad_spend_card_privacy.sql` (`schema_version` 90): `ad_spend_report` menambahkan CTE `visible_cards` yang dipakai hanya oleh `cards[]`; `entries`, `resumes`, `summary`, `sessions`, dan `comparison` tetap memakai `card_base`.
- API: `packages/api/src/ad-calendar/handlers.ts` menerima `advertiser_codes[]` (maks 50), satu insert per pengiklan, respons `{ calendars[], skipped[] }`; PATCH menolak lebih dari satu pengiklan. Izin dan scope produk tetap sama.
- Web: `apps/web/src/lib/ad-calendar.ts` tipe `CreateAdCalendarInput`/`CreateAdCalendarResult`; `AdCalendarTab` memakai checkbox pengiklan saat membuat deadline dan Select tunggal saat mengedit, dengan toast jumlah dibuat/dilewati.
- Tes: update `supabase/tests/24_ad_spend_reports.sql` (card privat, laporan/KPI tetap bersama), `packages/api/test/ad-calendar.test.ts` (multi, sebagian duplikat, semua duplikat, daftar tidak valid, PATCH multi), `apps/web/test/ad-calendar.test.tsx` (checkbox satu dan dua pengiklan).


## A90 - Reminder WA Admin Bot menyebut semua pengiklan produk dengan sapaan (22 November 2026)

Permintaan pengguna: reminder WA Admin Bot ke grup harus menyebut nama pengiklan satu per satu dalam satu pesan, sekaligus dengan sapaan, mis. `Mas Zul, Mas Andre, Mas Yosef`. Ini bukan Citta AI; alur `/add` dan `/delete` Citta tidak berubah.

### Keputusan

- **Cakupan baru `mention_scope = 'assigned'`**: sebut SEMUA pengiklan aktif yang ditugaskan ke produk grup (`product_advertisers`), termasuk yang tidak punya order kemarin untuk jenis acara itu. Pilihan lama `all` (beraktivitas) dan `missing` (belum lapor) tetap.
- **Sapaan per pengiklan** lewat kolom baru `advertisers.salutation` (maks. 20 karakter, boleh kosong), diisi di Config > Pengiklan. Nama master tidak diubah.
- **Format `{{mention}}`**: `Mas Zul, Mas Andre` tanpa tanda `@`. Fonnte tetap mengirimnya sebagai teks biasa; tag WhatsApp tidak tersedia.
- **`{{advertiser_name}}` tetap nama tanpa sapaan** agar nama tidak tampil dua kali.
- **Tetap satu pesan per grup + jenis acara**; daftar semua pengiklan berada di dalam pesan yang sama.
- **Reminder tetap memerlukan minimal satu order kemarin** untuk menentukan jenis acara, sama seperti perilaku sebelumnya.

### Implementasi

- Migrasi `20261122130000_wa_reminder_assigned_salutation.sql` (`schema_version` 91): kolom `advertisers.salutation` + constraint panjang, perluasan constraint `mention_scope`, `wa_reminder_claim` dan `wa_reminder_preview` versi baru (LEFT JOIN order per pengiklan, label sapaan, mode `assigned`).
- API: `packages/api/src/wa-bot/handlers.ts` menerima `mention_scope = 'assigned'`; `types.ts` web diperluas.
- Web: opsi **Semua pengiklan yang ditugaskan ke produk** di Jadwal dan Kirim Tes; field **Sapaan** di Config > Pengiklan (`specs.tsx`) dan validasi `config/resources.ts`. `packages/shared` `waMention(name, salutation)` mengembalikan `Mas Zul` tanpa `@`.
- Tes: pgTAP `37_wa_admin_bot.sql` (sapaan, assigned, tanpa `@`), API `wa-bot.test.ts` + helper preview, web `wa-bot.test.tsx`, shared `wa-reminder.test.ts`.

## A91 - Satu variabel sapaan: `{{advertiser_name}}` (22 November 2026)

Permintaan pengguna: preview di modal Template masih menampilkan `@Zul`, dan `{{mention}}` vs `{{advertiser_name}}` membingungkan. Gunakan satu variabel saja, yaitu `{{advertiser_name}}`, dan variabel itu langsung memakai sapaan pengiklan.

### Keputusan

- **`{{advertiser_name}}` adalah satu-satunya placeholder yang ditawarkan** untuk menyebut pengiklan. Nilainya sudah memakai sapaan, mis. `Mas Zul, Mas Andre`.
- **`{{mention}}` menjadi alias lama**: tetap dikenali dan dirender sama agar template lama tidak rusak, tetapi tidak lagi muncul di picker template.
- **`{{store_name}}` (warisan) ikut memakai sapaan** karena memang alias nama pengiklan.
- **Preview di modal Template memakai contoh `Mas Zul, Mas Andre`**, bukan `@Zul`, sehingga tidak lagi menyesatkan.
- **Template default baru memakai `{{advertiser_name}}`**, bukan `{{mention}}`.
- Template produksi **Pagi** sudah memakai `{{advertiser_name}}`, jadi tidak perlu diubah lagi; setelah migrasi 92 hasilnya langsung `Pagi Mas Zul, Mas Andre, ...`.

### Implementasi

- Migrasi `20261122140000_wa_advertiser_name_salutation.sql` (`schema_version` 92): `wa_render_reminder` memetakan `{{advertiser_name}}`, `{{mention}}`, dan `{{store_name}}` ke daftar label bersapaan (`p_mention`), dengan fallback `p_advertiser_name`.
- Shared: `WA_TEMPLATE_OFFERED_PLACEHOLDERS` tanpa `mention`; `mention` masuk daftar legacy. Helper `waMention` dihapus.
- Web: `TemplateSection` memakai `PREVIEW_VALUES.advertiser_name = 'Mas Zul, Mas Andre'`, default content `{{advertiser_name}}`, dan keterangan bahwa variabel itu sudah bersapaan.
- Tes: shared placeholder list, API preview helper, web preview template, pgTAP `37_wa_admin_bot.sql` memakai `{{advertiser_name}}`.

## A92 - Laporan Selesai: kolom "Ditandai Selesai" + arsip tidak ikut filter tanggal (23 November 2026)

Permintaan pengguna: di tabel **Laporan Selesai**, kolom **Periode** berisi rentang tanggal report. Pengguna ingin satu kolom lagi yang menunjukkan kapan card ditandai **Selesai**. Dengan kolom itu, tabel Laporan Selesai tidak perlu ikut filter tanggal halaman.

### Keputusan

- **Kolom baru `Ditandai Selesai`** memakai `ad_spend_resumes.finished_at` (tanggal + jam), terpisah dari `Periode` (`date_from..date_to` report).
- **Daftar Laporan Selesai adalah arsip**: `resumes[]` tidak lagi difilter `p_date_from`/`p_date_to`. Filter produk, pengiklan, batch, dan jenis acara tetap berlaku, dan scope produk (A44) tetap dijaga.
- **KPI/summary tetap mengikuti filter tanggal halaman** (permintaan pengguna). `summary.reports`, spend, PPN, leads, paid, tiket, dan omzet hanya menghitung entry + resume pada rentang tanggal.
- **Laporan Berjalan tetap mengikuti filter tanggal.** Urutan daftar Selesai: `finished_at` terbaru lebih dulu, lalu periode dan nama.
- Teks kosong tab Selesai berubah menjadi "Belum ada laporan selesai." dan ada keterangan bahwa filter tanggal hanya berlaku untuk Laporan Berjalan dan KPI.

### Implementasi

- Migrasi `20261123120000_ad_spend_resume_finished_at.sql` (`schema_version` 93): `ad_spend_report` memakai CTE baru `resume_list` (tanpa filter tanggal) untuk `resumes[]`; `resume_base` tetap dipakai `resume_totals`/`summary`; JSON resume menambah `finished_at`.
- Web: `SpendResume.finished_at`, kolom **Ditandai Selesai** (`formatDateTime`), keterangan arsip di tab Selesai, teks kosong diperbarui.
- Tes: pgTAP `48_ad_spend_cards.sql` (field `finished_at`, resume di luar rentang tetap tampil, summary tetap terfilter), web `report-spend-card.test.tsx`.

## A93 - Edit Deadline Kalender Iklan bisa menandai beberapa pengiklan (23 November 2026)

Permintaan pengguna: di Kalender Iklan, satu produk bisa diiklankan banyak pengiklan, tetapi form yang dipakai sekarang hanya bisa memilih satu pengiklan. Penandaan beberapa pengiklan harus berlaku juga saat melengkapi deadline yang sudah ada (termasuk deadline otomatis dari Citta).

### Keputusan

- **Form Edit Deadline memakai daftar centang pengiklan** yang sama dengan form Tambah Deadline. Saat dibuka, seluruh pengiklan pada deadline itu (event + produk + batch + tanggal yang sama) sudah tercentang, sehingga operator melihat anggota deadline yang sebenarnya.
- **Satu simpan mengurus satu deadline**, bukan satu baris: pengiklan yang tetap dicentang mendapat tanggal deadline baru, pengiklan baru dibuatkan baris, dan pengiklan yang dicabut centangnya dihapus dari deadline tersebut. Baris tanpa pengiklan (deadline otomatis Citta) dipakai ulang untuk pengiklan pertama sehingga id dan tautan draft tetap.
- **Client lama tetap aman**: body `advertiser_code` tunggal hanya mengubah baris itu dan tidak menghapus pengiklan lain pada deadline yang sama.
- Pengiklan tambahan yang sudah punya deadline untuk produk + batch yang sama tetap ditolak `409 AD_CALENDAR_EXISTS` agar aturan unik per pengiklan + produk + batch tidak dilanggar.

### Implementasi

- API `packages/api/src/ad-calendar/handlers.ts`: PATCH memuat grup deadline dari baris yang diedit, menyelaraskan daftar `advertiser_codes[]` (update/insert/delete), lalu membalas `{ id, updated: true, advertiser_codes }`. `readAdCalendarInput` menandai apakah body memakai daftar kode. Baris milik pengiklan nonaktif tidak ikut diselaraskan agar tidak terhapus diam-diam.
- Web `AdCalendarTab.tsx`: form edit memakai fieldset centang dengan prefill `deadlineAdvertiserCodes()` (hanya pengiklan aktif); `SaveAdCalendarInput` memakai `advertiser_codes[]`.
- Tes: API `ad-calendar.test.ts` (tambah pengiklan, cabut centang, client lama tidak menghapus pengiklan lain, bentrok 409); web `ad-calendar.test.tsx` (edit dengan dua pengiklan).

## A94 - Report Spend Iklan: urutan KPI → Tiket per Sesi → Perbandingan Pengiklan → tabel, Card Report jadi popup (23 November 2026)

Permintaan pengguna: urutan bagian halaman **Report Spend Iklan** menjadi (1) Card KPI, (2) Tiket per Sesi, (3) Perbandingan Pengiklan, (4) tabel Laporan Berjalan & Laporan Selesai. **Card Report** tidak lagi tampil sebagai bagian halaman: tombol **Buat Card Report** diganti **Laporan Iklan** yang membuka popup berisi tombol **Buat Kartu Baru**, filter berdasarkan produk, dan kartu laporan yang sudah dibuat. Pembuatan kartu maupun pengisian laporan spend dilakukan dari popup itu.

### Keputusan

- **Urutan halaman final**: Card KPI → Tiket Paid per Sesi → Perbandingan Pengiklan → tabel Laporan Berjalan/Selesai. Perbandingan Pengiklan tetap hanya muncul saat filter produk + batch terisi.
- **Card Report dipindah ke popup "Laporan Iklan"** yang dibuka dari header halaman. Tombol header selalu tampil agar kartu bisa dilihat semua pemegang izin lihat; tombol **+ Buat Kartu Baru** di dalam popup hanya muncul untuk pemegang izin input spend.
- **Popup berisi filter produk** (default "Semua produk") yang menyaring kartu, tombol Buat Kartu Baru, dan grid kartu berjalan dengan aksi **Tambah Laporan / Selesai / Hapus**. Form buat kartu dan form laporan tetap modal yang menumpuk di atas popup.
- **Produk pada form Buat Kartu Baru** mengikuti filter produk popup bila dipilih, lalu filter produk halaman.
- `?new=1` (dari tautan lain) membuka popup sekaligus form Buat Kartu Baru.

### Implementasi

- Web `apps/web/src/pages/report-spend/ReportSpendPage.tsx`: state `reportListOpen` + `cardProductFilter`; bagian Card Report inline dihapus; blok Tiket Paid per Sesi di bawah KPI; blok Perbandingan Pengiklan di atas tabel; Modal `Laporan Iklan` berisi filter produk, tombol Buat Kartu Baru, dan kartu berjalan.
- Tes: `apps/web/test/report-spend-card.test.tsx` diperbarui (semua aksi card lewat popup) dan menambah pemeriksaan urutan DOM KPI → Tiket Paid per Sesi → Perbandingan Pengiklan → tab Laporan Berjalan, serta tes popup + filter produk.

## A95 - Popup Laporan Iklan memakai daftar kartu sendiri, lepas dari filter halaman (23 November 2026)

Permintaan pengguna: filter produk di popup **Laporan Iklan** harus mengikuti filter produk milik popup itu sendiri, bukan filter produk halaman **Report Spend Iklan**.

### Keputusan

- **Daftar kartu popup dibaca dari RPC baru `ad_spend_cards_list()`** yang hanya memakai scope produk aktor (A44) dan privasi card advertiser (A89). RPC ini tidak menerima filter tanggal/produk/pengiklan/batch/jenis acara halaman.
- **Filter produk popup bekerja di browser** atas daftar itu; halaman tetap memakai `ad_spend_report` seperti sebelumnya untuk KPI, Tiket per Sesi, Perbandingan Pengiklan, dan tabel.
- **Form Buat Kartu Baru** mengambil produk dari filter popup (kosong bila "Semua produk") dan tidak lagi membawa batch/jenis acara dari filter halaman. Deep link `?new=1` tetap membawa konteks produk/batch/jenis acara dari URL halaman.
- Bentuk JSON card sama dengan `cards[]` (`own`, `can_edit`) supaya komponen popup dipakai tanpa cabang.

### Implementasi

- Migrasi `20261123130000_ad_spend_cards_list.sql` (`schema_version` 94): fungsi `ad_spend_cards_list()` security definer, cek izin `operasional.report_spend`, filter `actor_can_product` + card milik advertiser sendiri, hanya status `berjalan`, grant execute `authenticated`.
- Web `ReportSpendPage.tsx`: daftar kartu dimuat lewat `ad_spend_cards_list` saat popup dibuka (dan setelah refresh), dengan keadaan memuat/galat di popup; `openCreateCard()` menerima konteks opsional untuk deep link.
- Tes: web `report-spend-card.test.tsx` (popup memanggil RPC sendiri walau filter halaman berbeda, form kartu memakai produk filter popup), pgTAP `49_ad_spend_cards_list.sql`.

## A96 - Format ketiga nama produk: teks bebas dibaca dari belakang (25 November 2026)

Permintaan pengguna: tambah satu template nama produk lagi yang diawali **teks bebas**, dengan kode produk di
**paling belakang**, supaya operator bebas menulis apa saja di depan:

```text
Format 1 (kode):        MTIX01SO600 - S1 - Solo
Format 2 (nama):        01 - SO600 - Master Tiktok Indonesia - S1 - Solo
Format 3 (teks bebas):  Kelas Pagi - Live Zoom - S1 - MTIX01SO600
```

### Keputusan

- Format 3 punya empat bagian: `[TEKS BEBAS] - [KOTA] - [SESI] - [PRODUK][PENGIKLAN][JENIS][BATCH]`.
  **Sesi tetap ada**, sehingga tiket, akses Zoom per sesi, presensi, dan laporan tidak kehilangan dimensi.
- Parser membaca **dari belakang**: tiga pemisah ` - ` terakhir adalah batas kode, sesi, dan kota; seluruh sisanya
  teks bebas. Karena itu teks bebas boleh memuat ` - ` dan jumlah segmennya tidak dibatasi (minimal 4).
- Pemisah tetap **literal ` - `** (spasi-strip-spasi), sama seperti dua format lain. Penulisan tanpa spasi tidak
  diterima dan tetap menjadi Order Unmapped — lebih baik terlihat daripada tersimpan salah.
- Format 3 hanya dikenali bila **segmen terakhir cocok dengan kombinasi kode konfigurasi**. Bila tidak, aturan lama
  (3 segmen = format 1, 5 segmen = format 2) berlaku, sehingga format 1 dan 2 tidak berubah.
- Teks 5 segmen yang valid di format 2 **dan** format 3 ditolak sebagai `AMBIGUOUS_PRODUCT_FORMAT`; parser tidak
  memilih salah satu. Teks bebas tidak dicocokkan ke konfigurasi; sesi dan blok kode tetap harus tepat satu baris.
- Generator menampilkan **tiga hasil** dengan tombol Copy terpisah. Teks bebas wajib diisi agar ketiga hasil muncul
  bersamaan (D03: tidak ada hasil setengah jadi).

### Implementasi

- `packages/shared`: `buildTailName` + `validateProductNameAllFormats` / `buildProductNameAllFormats`
  (`domain/product-name.ts`; fungsi format 1 dan 2 tidak berubah); `splitTailSegments` + `parseTailProduct` dan
  deteksi dari belakang di `parseProductRaw` (`domain/product-parser.ts`), alasan gagal baru
  `AMBIGUOUS_PRODUCT_FORMAT`.
- Migrasi `20261125120000_tail_product_name_format.sql` (`schema_version` 95): `master_tail_parts`, lalu
  `master_setting_parts` dan `master_is_used` mengenali format teks bebas untuk order, alias, dan key Zoom/tiket.
- Web: `GeneratorPage.tsx` input **Teks bebas** + baris hasil **Format 3 — teks bebas** + tombol Copy; setiap baris
  menampilkan contoh pola, termasuk `(Area Teks bebas) - Solo - S1 - MTIX01SO600`, supaya ketiga opsi terlihat bahkan
  sebelum Generate.
- Tes: `packages/shared/test/product-name.test.ts` dan `product-parser.test.ts` (round-trip tiga format, teks bebas
  ber-` - `, kasus ambigu, sesi/kode tak dikenal), `apps/web/test/render-p9.test.tsx`, pgTAP
  `50_tail_product_name_format.sql`.

### Catatan operasional

- Kota tidak boleh memuat ` - ` (sudah dijaga generator). Kota yang memakai strip tanpa spasi, mis.
  `Jakarta-Selatan`, tetap aman karena hanya ` - ` yang dianggap pemisah.
- Order lama tidak terpengaruh; order format 3 langsung terparse saat webhook masuk, tanpa backfill.


## A97 - Product scope global di UI: pilih produk sekali di bar atas (26 November 2026)

Permintaan pengguna: saat berpindah ke Dashboard, Order, Presensi, Report Spend, Report Tax,
Performa, dan Kalender, produk tidak perlu dipilih ulang di setiap halaman. Produk dipilih
sekali di bagian atas DVFLOW, lalu seluruh halaman data mengikuti produk tersebut.

### Keputusan

- **Satu scope produk global** di shell web. Bar **Produk** di atas konten berisi daftar
  produk aktif (RLS tetap membatasi sesuai akses user) + opsi **Semua Produk**. Pilihan
  disimpan per user di `localStorage` selama **24 jam** sejak pemilihan/menggantian produk.
- **Halaman data digate** sampai pengguna memilih produk atau "Semua Produk":
  `/`, `/order`, `/order-refund`, `/presensi`, `/kalender`, `/report-spend`, `/report-tax`,
  `/performa`. Halaman konfigurasi, status, OTS, scan, cari peserta, order unmapped, generator,
  template follow-up, dan Tampilan Apps Lapangan tidak diubah.
- **Setelah 24 jam** pilihan dianggap kedaluwarsa dan gate muncul lagi. Pengecekan dilakukan
  saat mount, lewat timer, dan saat tab kembali aktif (`focus`/`visibilitychange`). Logout
  menandai pilihan kedaluwarsa dan menghapus kode produk dari perangkat, sehingga login
  berikutnya selalu meminta pilihan lagi. Berpindah halaman tidak memperpanjang masa berlaku;
  hanya memilih/mengganti produk yang memulai timer baru.
- **User dengan satu produk** otomatis memilih produk itu saat pertama kali. Setelah expiry,
  auto-select tidak diulang: pengguna harus memilih lagi.
- **"Semua Produk"** adalah pilihan yang sah dan diingat seperti produk biasa; nilainya
  diterjemahkan menjadi `p_product_code = null` pada RPC.
- **Dropdown produk di filter halaman dihapus** (termasuk chip "Produk: ...") supaya hanya ada
  satu sumber kebenaran. Filter batch dikosongkan saat produk berganti karena batch milik
  produk tertentu; konten halaman di-remount agar drawer/modal lama tidak menampilkan data
  produk sebelumnya.
- **Deep link `?productCode=...`** (mis. dari WA Bot) tetap dihormati: produk langsung dipilih,
  timer 24 jam dimulai ulang, dan parameter URL lama dihapus saat expiry agar refresh tidak
  mengaktifkan kembali pilihan lama.
- **Tidak ada perubahan database/RLS/RPC.** TTL 24 jam adalah kebijakan UI, bukan batas
  keamanan; akses data tetap ditentukan RLS/RPC.

### Implementasi

- Baru `apps/web/src/lib/product-scope.ts`: kunci per user `dvflow.productScope.<user_id>`,
  `chosenAt`, `PRODUCT_SCOPE_TTL_MS` (24 jam), daftar path ber-scope, serta helper baca/tulis/
  hapus (termasuk pembersihan semua user saat logout).
- Baru `apps/web/src/layout/ProductScope.tsx`: `ProductScopeProvider`, `ProductScopeBar`,
  `ProductPickerGate` ("Pilih Produk Dulu"), dan `ProductScopeOutlet` (gate + remount konten
  saat produk berganti). Auto-select satu produk hanya sekali saat inisialisasi.
- `AppShell.tsx`: provider + bar produk di header + gate untuk halaman ber-scope.
- `useFilterState.ts`: produk global mengisi `productCode`; batch dikosongkan saat produk
  berganti; `Clear All` dan penghapusan chip tidak melepas produk global.
- `StandardFilterBar.tsx`, `ReportSpendPage.tsx`, `PerformancePage.tsx`: dropdown/chip produk
  halaman dihapus. Filter produk popup Laporan Iklan tetap mandiri (A89/A95).
- `EventCalendarPage.tsx` + `AdCalendarTab.tsx`: daftar event/deadline difilter ke produk
  scope; form tambah default ke produk itu dan pilihan produk/event dibatasi saat spesifik.
- `LogoutPage.tsx`: `expireAllStoredProductScopes()` bersama `clearPersistedFilters()`.
  Marker `{ expired: true }` tanpa kode produk memaksa gate setelah logout, termasuk untuk
  user dengan satu produk.
- `queries.ts`: `fetchProductOptions()` ringan untuk mengisi bar.
- Tes: baru `apps/web/test/product-scope.test.tsx` (gate, auto-select, "Semua Produk", deep
  link, TTL 24 jam, expiry saat tab terbuka, single-product setelah expiry, integrasi
  AppShell); `filter-persistence.test.tsx` (produk scope + batch reset + Clear All); update
  `filter-layout`, `report-spend`, `report-spend-card`, dan `performance`.
- Gate: typecheck PASS; unit **929** (402 api + 180 shared + 3 wa-cron + 344 web) PASS;
  build PASS. Tidak ada migrasi.

## A98 - Pilih produk full-screen + switcher di sidebar + pencarian di kanan atas (26 November 2026)

Permintaan pengguna: sebelum produk dipilih, tampilkan satu layar penuh dan kunci semua menu; opsi tetap hanya produk yang ditugaskan + Semua Produk. Setelah memilih, pindahkan pencarian ke pojok kanan atas, tampilkan nama produk + kode + panah di bawah brand DVFLOW, dan klik nama produk membuka layar pilih produk penuh. Berlaku juga di Tampilan Apps Lapangan.

### Keputusan

- `ProductScopeLock` merender layar pilih produk penuh sebelum shell web/field app selama belum ada produk. Sidebar, header, menu, chat, dan pencarian tidak dirender; navigasi langsung ke halaman data tetap menampilkan layar pilih.
- Opsi: produk yang ditugaskan (RLS + `allowed_product_codes` di klien) + **Semua Produk** (gabungan produk yang ditugaskan). Master admin / all-access melihat semua produk aktif.
- **Auto-select dihapus**: user dengan satu produk tetap harus memilih.
- Setelah memilih: web menampilkan nama produk + kode + panah di bawah DVFLOW; field app di bawah judul halaman. Klik membuka layar pilih produk penuh mode ganti dengan tombol **Batal**; bukan dropdown.
- Pencarian menu global dipindah dari sidebar ke pojok kanan atas header konten (desktop berupa kolom, HP berupa ikon). Search filter halaman tidak berubah.
- 24 jam/logout: key produk dihapus dan layar pilih muncul. Marker `expired` dan logika auto-select dihapus.
- Belum ada produk: pesan + **Keluar**; admin dengan izin `config.produk` mendapat tombol **Kelola Produk** yang membuka shell di `/konfigurasi-produk` (bypass) agar tidak dead-end.
- Tidak ada perubahan database/RLS/RPC.

### Implementasi

- `ProductScope.tsx`: layar picker full-screen (mode awal/ganti), `ProductSwitcher` (sidebar/field), `ProductScopeLock`; filter opsi; state `pickerOpen`/`configBypass`; deep link dan timer 24 jam tetap.
- `AppShell.tsx`: provider + lock membungkus shell web dan field app; bar produk di header dihapus; `GlobalSearchButton` ke kanan atas header.
- `Sidebar.tsx`: `GlobalSearchButton` dihapus; nama produk + kode + panah di bawah DVFLOW.
- `FieldAppShell.tsx`: nama produk + kode + panah di header; tetap di dalam lock.
- `product-scope.ts`: TTL 24 jam; expiry/logout menghapus key; helper marker dihapus.
- `LogoutPage.tsx`: `clearAllStoredProductScopes()`.
- Tes: `product-scope` (full-screen, filter produk ditugaskan, single-product tanpa auto-select, ganti/Batal, expiry, bypass konfigurasi), `field-app` (gating + switcher), update sidebar/filter terkait.
- Revisi 26 November 2026: paragraf penjelasan di layar pilih dan teks "Assign"/"Produk aktif" dihapus; switcher hanya berisi nama produk + kode + panah.
- Gate: typecheck PASS; lint PASS; unit **930** (402 api + 180 shared + 3 wa-cron + 345 web); build PASS. Tidak ada migrasi.

## A99 - Menu aktif soft + Laporan Iklan mengikuti produk global (26 November 2026)

Permintaan pengguna: warna menu sidebar yang aktif terlalu bold; yang seharusnya menjadi aksen biru bold adalah **card/container nama produk** di atas (bukan sekadar teksnya), sedangkan menu aktif dibuat lebih lembut. Selain itu, popup **Laporan Iklan** harus mengikuti produk global, sehingga kartu yang muncul saat **Tambah Laporan** hanya kartu produk yang dipilih.

### Keputusan

- **Card produk** di `ProductSwitcher` sidebar memakai background `primary` penuh + teks putih + `shadow-card`; nama produk bold putih, kode dan panah putih lembut. Header field app tetap menampilkan nama produk `text-primary font-bold` (bukan card).
- **Menu aktif** memakai background `primary-soft` + teks `ink` normal, tanpa gradient, teks putih, atau shadow. Hover menu non-aktif dibuat `primary/10` agar tetap lebih ringan daripada menu aktif.
- **Filter produk di popup Laporan Iklan dihapus** (select, state, dan opsinya). Popup selalu mengikuti `state.applied.productCode`:
  - produk global spesifik → daftar kartu hanya produk itu;
  - produk global **Semua Produk** → semua kartu dalam scope user.
- **+ Buat Kartu Baru**:
  - produk global spesifik → produk terisi dan combobox produk dikunci ke produk itu;
  - Semua Produk → form tetap bisa memilih produk seperti biasa.
- **Tambah Laporan** hanya tersedia pada kartu yang lolos filter produk global. Tidak ada perubahan RPC/database; penyaringan memakai hasil `ad_spend_cards_list()` di browser.
- A95 (filter produk popup independen) digantikan untuk kasus produk global spesifik; saat Semua Produk tidak ada filter popup lagi.

### Implementasi

- `Sidebar.tsx`: class menu aktif `bg-primary-soft text-ink`; hover non-aktif `hover:bg-primary/10`.
- `ProductScope.tsx`: nama di `ProductSwitcher` `font-bold text-primary`.
- `ReportSpendPage.tsx`: hapus `cardProductFilter`/select popup; turunkan `globalProductCode` dari `state.applied`; filter `listedCards`; `openCreateCard` memakai produk global; opsi produk form dibatasi dan combobox dikunci saat produk global spesifik; empty state menyesuaikan.
- Tes: `report-spend-card.test.tsx` (produk global spesifik vs Semua Produk, form terkunci), `sidebar-accordion.test.tsx` (class menu aktif/hover).
- Gate: typecheck PASS; lint PASS; unit **931** (402 api + 180 shared + 3 wa-cron + 346 web); build PASS. Tidak ada migrasi.

## A100 - Cache konfigurasi + picker overlay + Dashboard bertahap (26 November 2026)

Permintaan pengguna: perpindahan produk A -> B terasa lama saat data muncul; cari bagian yang kurang efisien tanpa mengubah perilaku produk.

### Keputusan

- **Cache konfigurasi singkat (5 menit, per tab)** untuk `ConfigLists` dan opsi produk picker. Permintaan yang sedang berjalan digabung, hasil lama tidak boleh menimpa hasil baru, dan cache dibersihkan setiap Konfigurasi disimpan/dinonaktifkan/diaktifkan/dihapus. Setelah konfigurasi berubah, halaman yang memakai `refreshToken` tetap memaksa data baru.
- **Picker ganti produk menjadi overlay** di atas shell, bukan mengganti seluruh shell. Shell, sidebar, chat, dan state halaman tetap terpasang di belakang overlay dan diberi `inert` + `aria-hidden`; **Batal** kembali ke halaman yang sama tanpa remount. Layar pilih awal (belum ada produk) tetap tanpa shell.
- **Dashboard bertahap**: KPI utama diminta lebih dulu; tabel pembanding Online/OTS baru diminta setelah KPI utama selesai. Saat pengguna mengganti filter dan sudah ada data, pembanding tetap boleh berjalan bersamaan.
- Tidak ada perubahan RPC/database; schema tetap 95.

### Implementasi

- `config-cache.ts`: cache generik per slot, dedupe in-flight, version guard, TTL 5 menit, dan registry `invalidateConfigCaches()` tanpa dependensi agar aman dipakai `session.ts`.
- `queries.ts`: slot `configListsCache`/`productOptionsCache`, re-export konstanta dan invalidator; `fetchConfigLists`/`fetchProductOptions` memakai cache.
- `useConfigLists.ts`: `fetchConfigLists({ fresh: refreshToken > 0 })`.
- `ConfigSection.tsx`: `notifyConfigChanged()` memanggil `invalidateConfigCaches()` pada semua jalur sukses (simpan, nonaktifkan, hapus permanen, aktifkan).
- `session.ts`: login dan logout membersihkan cache agar tab yang dipakai berganti user tidak mewarisi daftar konfigurasi lama.
- `ProductScope.tsx`: `ProductPickerScreen({ overlay })`; `ProductScopeLock` mempertahankan shell dan memasang overlay `z-[80]`; picker tetap memakai opsi produk dari cache.
- `DashboardPage.tsx`: tabel pembanding bergantung pada `data !== null` dari ringkasan utama.
- Tes: `config-cache.test.ts` (cache, invalidasi, TTL), `dashboard-defer.test.tsx` (pembanding menunggu KPI utama), `product-scope.test.tsx` (shell tetap node yang sama + `inert` saat overlay, Batal melepas kunci).
- Gate: typecheck PASS; lint PASS; unit **935** (402 api + 180 shared + 3 wa-cron + 350 web); build PASS. Tidak ada migrasi.

## A101 - Batalkan request lama + saran batch lazy + attendance per halaman (26 November 2026)

Permintaan pengguna: jalankan P2 sekalian setelah P0/P1 — permintaan lama masih berjalan saat filter/produk berganti, saran batch dimuat walau field belum dibuka, dan `orders_page` menghitung `has_attendance` untuk semua baris filter.

### Keputusan

- **`useAsyncData` membuat `AbortController` per efek** dan membatalkannya saat deps berubah atau komponen dilepas. Signal diteruskan ke `supabaseSelect`/`supabaseRpc` dan loader halaman utama, sehingga respons filter lama berhenti di jaringan, bukan hanya diabaikan setelah tiba.
- **Saran batch lazy**: `useRecentBatches` mendapat `enabled`; filter batch bersama dan Performa baru meminta saran saat field difokuskan. Halaman yang memasang filter bar tidak lagi memanggil `recent_batches` saat mount.
- **`orders_page`/`export_orders_page`**: `EXISTS attendance_events` dipindah dari CTE `filtered` ke CTE `paged`, setelah `ORDER BY` + `LIMIT/OFFSET`. Total/ringkasan tetap dihitung dari filter; bentuk baris dan nilai `has_attendance` tidak berubah. Definisi mengikuti produksi 16 argumen (termasuk `p_source`) agar tidak membuat overload baru.
- Migrasi `20261126150000_orders_page_attendance_paged.sql`, `schema_version` 96.

### Implementasi

- `useAsyncData.ts`: signal ke loader + abort pada cleanup.
- `supabase-rest.ts`: `supabaseSelect`/`supabaseRpc`/`restRequest` menerima `AbortSignal`.
- `queries.ts` + halaman Dashboard/Order/Presensi/Refund/Report Spend/Report Tax/Performa: meneruskan signal ke RPC.
- `recent-batches.ts`, `FilterControls.tsx`, `PerformancePage.tsx`, `SuggestInput.tsx`: saran batch baru dimuat saat field dibuka.
- Tes: `async-data-abort.test.tsx` (signal + abort saat deps berubah/unmount), `recent-batches-lazy.test.tsx` (RPC tidak dipanggil saat nonaktif), penyesuaian assertion signal di tes Presensi/Dashboard/Performa/Report Tax.
- Dry-run produksi dalam transaksi: total 2019 dan 50 baris tetap sama, `has_attendance` ada dan nilainya identik, urutan `order_id` identik; migrasi diterapkan (`schema_version` 95 -> 96).
- Gate: typecheck PASS; lint PASS; unit **938** (402 api + 180 shared + 3 wa-cron + 353 web); build PASS.

## A102 - Perbaikan WA Citta AI (`inbox:0`) + pola perintah double-slash `//` anti-URL (5 Desember 2026)

Laporan pengguna: Citta AI tidak merespon sama sekali ketika dipanggil dari chat grup WA padahal Fonnte tetap terhubung (reminder harian tetap terkirim), dan sebelumnya balasan konfirmasi `YA` setelah `/add` gagal diproses. Selain itu, pengguna meminta agar kata `"ya"` biasa dan single-slash `/` tidak memicu Citta karena sering muncul di obrolan grup; seluruh perintah Citta dipindahkan ke pola double-slash (`//`) yang aman dari URL (`https://...`).

### Keputusan

- **Akar masalah produksi (`inbox:0`):** Di `public.wa_ai_inbox` produksi tercatat baris `inbox_id = "inbox:0"` (`2026-12-01T02:54:53Z`, `command = "confirm"`) karena Fonnte mengirim `inboxid: 0` saat fitur Inbox device tidak aktif. `dedupeKeyFor` memperlakukan `"0"` sebagai ID valid sehingga `"inbox:0"` memblokir seluruh perintah berikutnya yang datang dengan `inboxid: 0` (termasuk balasan konfirmasi setelah perintah tambah).
- **Validasi ID & timestamp webhook:** `normalizeWebhookId` menolak nilai kosong, `<= 0` (`0`, `"0"`, negatif), dan sentinel (`null`/`undefined`/`false`/`none`). `normalizeWebhookTimestamp` hanya menerima integer positif (`> 0`). Bila keduanya tidak tersedia, fallback jendela 60 detik menyertakan `draftId` untuk `confirm`/`cancel` agar dua konfirmasi cepat pada draft berbeda dalam menit yang sama tetap diproses sementara retry untuk draft yang sama ditahan.
- **Pola perintah serba double-slash (`//`) anti-URL:** Seluruh perintah Citta berubah dari `/add`, `/delete`, `YA`, `BATAL` menjadi **`//add`**, **`//delete`**, **`//ya`** (atau **`//ya <nomor>`**, termasuk variasi `*//ya*`, `//ya.`, `//ya!`), dan **`//batal`**. Anchor `^` di awal pesan + pemisah whitespace wajib setelah `//add`/`//delete` mencegah bentrok dengan URL (`https://...`, `http://...`, `//add.example.com/...`) maupun obrolan biasa (`/add`, `ya`, `batal`).
- **Penegakan gerbang draft pending (`A82`):** Untuk `//ya`/`//batal`, keberadaan draft pending di `ai_drafts` dicek **sebelum** `settings`, `checkRate`, dan `wa_ai_inbox`; bila tidak ada draft pending, webhook langsung mengembalikan `{ ignored: true, reason: 'NO_DRAFT' }` tanpa menulis `wa_ai_inbox` dan tanpa membalas grup.
- **Ketahanan tambahan:** `resolveGroup` ikut membaca field `group` Fonnte selain `sender`/`member`; perintah `//add`/`//delete` kosong membalas panduan singkat tanpa memanggil LLM; respons webhook menyertakan `reply_sent`.
- Tanpa migrasi database (`schema_version` tetap **96**); baris lama `inbox:0` tidak lagi dipakai oleh kode baru dan hilang otomatis oleh retensi 30 hari.

### Implementasi

- API: modul baru `packages/api/src/ai/webhook.ts` (`parseFonntePayload`, `normalizeWebhookId`, `normalizeWebhookTimestamp`, `parseAiCommand`, `dedupeKeyFor`); update `packages/api/src/ai/handlers.ts`.
- Web: sinkronisasi teks panduan & label perintah `//add`, `//delete`, `//ya`, `//batal` di `apps/web/src/pages/wa-bot/AiCittaSection.tsx` & `ProductSection.tsx`.
- Tes: update & perluasan `packages/api/test/ai-citta.test.ts` (24 kasus) dan `apps/web/test/wa-bot.test.tsx` (10 kasus).

## A103 - Penataan Sidebar Opsi 2, Label `Via Iklan` & `OTS`, dan Product Scope OTS/Scanner Opsi X (5 Desember 2026)

Pengguna meminta perapihan pengelompokan menu sidebar yang sebelumnya tumpang tindih (8 grup / 23 item), penyeragaman label sumber order `"Online"` agar tidak rancu dengan jenis acara `Webinar Online` / `Seminar Offline`, serta penyelarasan menu OTS, Cari Peserta, dan Scan QR terhadap Global Product Scope (`A97`–`A99`) sehingga tidak ada filter produk ganda dan tiket lintas produk tidak salah di-scan.

### Keputusan

- **Sidebar Opsi 2 (Gabung Tab, Ramping):** Disusun ulang menjadi **Dashboard** (pinned) + **5 grup accordion** (**Order & Transaksi**, **Operasional Acara**, **Iklan & Laporan**, **Pengaturan Bisnis**, **Tim & Integrasi**) + **footer kartu profil interaktif** (popover `Profil & Ganti Password` & `Logout`, menghapus grup `Akun`).
  - `OTS` (`/ots`) dipindah ke grup **Order & Transaksi** bersama `Order`, `Order Refund`, `Order Unmapped`, dan `Template Follow Up`.
  - `Status Produk` + `Status Pengiklan` digabung menjadi **`Status & Penugasan`** (`/status?tab=produk|advertiser`); `Konfigurasi Zoom` + `Konfigurasi Barcode / Tiket` digabung menjadi **`Zoom & Tiket`** (`/akses-peserta?tab=zoom|tiket`). Keempat URL lama (`/status-produk`, `/status-advertiser`, `/konfigurasi-zoom`, `/konfigurasi-tiket`) diarahkan otomatis via `<Navigate replace />`; hak akses per tab tetap mengikuti permission key RBAC masing-masing tanpa mengubah DB.
  - Label `Add Team` → `Tim`, `WA Admin Bot` → `WA Bot & Citta AI`, `Reset Data` diberi pemisah visual halus (`danger: true`), dan `Profil`/`Logout` tetap tersedia di Global Search (`Ctrl+K`).
- **Label Sumber Order (`Via Iklan` vs `OTS`):** Seluruh label UI untuk `source = 'orderonline'` diubah dari `"Online"` menjadi **`"Via Iklan"`** (Dashboard, Filter Bersama, Chip Filter, breakdown Presensi, dan modal duplikat OTS). Nilai internal database (`'orderonline'`/`'ots'`) tidak diubah.
- **Product Scope OTS, Cari Peserta, & Scan QR — Opsi X:**
  - `/ots`, `/scan-qr`, dan `/cari-peserta` masuk `PRODUCT_SCOPED_PATHS`.
  - Dropdown filter produk lokal di **Transaksi OTS** (`#ots-filter-product`) dan **Laporan OTS** (`#ots-report-product`) dihapus saat berada dalam `ProductScopeProvider` (selalu mengikuti `scope.code` global).
  - Saat 1 produk spesifik aktif (`scope.code !== ''`): form Pendaftaran OTS otomatis mengunci produk ke `scope.code` (tanpa Combobox pilih produk); tabel Transaksi & Laporan OTS meringkas tampilan tanpa mengulang nama produk secara redundan.
  - Saat **"Semua Produk"** aktif (`scope.code === ''`): tabel/kartu Transaksi OTS dan Rekap per Batch Laporan OTS menampilkan kolom/detail **Produk** secara eksplisit; form Pendaftaran OTS tetap menampilkan Combobox pilih produk.
  - **Opsi X untuk Scanner & Cari Peserta:** `GET /api/scanner/search` mendukung query opsional `product_code` (dalam batas `allowed_product_codes` user) saat produk spesifik aktif; `POST /checkin/:orderId` dan `POST /api/scanner/manual-checkin` memvalidasi `expected_product_code` opsional sebelum RPC check-in — bila tiket milik produk lain, tolak dengan `409 PRODUCT_SCOPE_MISMATCH` dan pesan jelas tanpa mencatat presensi. Saat **"Semua Produk"**, menerima semua produk berizin.
- Tanpa migrasi database (`schema_version` tetap **96**).

### Implementasi

- Navigasi & Hub Bertab: `apps/web/src/layout/navigation.ts`, `Sidebar.tsx`, `GlobalSearch.tsx`, `apps/web/src/lib/roles.ts`, `apps/web/src/App.tsx`, `apps/web/src/pages/status/StatusHubPage.tsx` (baru), `ProductStatusPage.tsx`, `AdvertiserStatusPage.tsx`, `apps/web/src/pages/config/AccessConfigHubPage.tsx` (baru), `ZoomPage.tsx`, `TicketConfigPage.tsx`.
- Label `Via Iklan` & `OTS`: `StandardFilterBar.tsx`, `filters.ts`, `DashboardPage.tsx`, `PresensiPage.tsx`, `OtsDrawer.tsx`.
- Product Scope OTS & Scanner (Opsi X): `apps/web/src/lib/product-scope.ts`, `apps/web/src/pages/scanner/OtsDrawer.tsx`, `apps/web/src/pages/ots/OtsReportPanel.tsx`, `apps/web/src/pages/scanner/ScanQrPage.tsx`, `apps/web/src/pages/scanner/scan-feedback.ts`, `packages/api/src/http/errors.ts`, `packages/api/src/scanner/handlers.ts`, `packages/api/src/participant/handlers.ts`.
- Tes: `apps/web/test/nav-hub-ots-scope.test.tsx` (baru), update `navigation.test.ts`, `sidebar-accordion.test.tsx`, `global-search.test.tsx`, `dashboard-finance.test.tsx`, `product-scope.test.tsx`, `team-zoom.test.tsx`, dan `packages/api/test/scanner.test.ts`.

## A104 - Sinkronisasi Manual Order Unmapped & Penggabungan Daftar Pengiklan ke Menu Tim (5 Desember 2026)

Pengguna melaporkan dua kendala operasional: (1) setelah menambah alias baru di **Daftar Alias Produk** (atau melengkapi kode master), order lama di **Order Unmapped** tidak ikut dipetakan tanpa centang manual per halaman — diperlukan 1 tombol manual (*on-demand*, tanpa polling berkala); (2) kartu **Daftar Pengiklan** masih berada di **Konfigurasi Produk** sehingga onboarding pengiklan baru memaksa admin berpindah-pindah 2 halaman (`Konfigurasi Produk` → `Tim`).

### Keputusan

- **Sinkronisasi Manual Order Unmapped (`POST /api/orders/unmapped/sync`):**
  - Ditambahkan tombol **"Sinkronisasikan Order"** di halaman **Order Unmapped** (`/order-unmapped`) dan tombol sekunder pada kartu **Daftar Alias Produk** (`Konfigurasi Produk`, tampil bila user memiliki izin `operasional.order_unmapped` + akses semua produk).
  - Sekali klik memindai maks 1.000 order `product_parse_status = 'invalid'` dalam jendela 90 hari, mencocokkan terhadap seluruh **Daftar Alias Produk** sekaligus **Parser Resmi 3 Format** (memakai seluruh master termasuk nonaktif, `K8`), lalu memetakan order yang cocok melalui RPC eksisting `batch_remap_orders` (`p_save_alias = false`) tanpa menyentuh order yang sudah valid/check-in dan tanpa membuat alias sampah saat cocok langsung lewat parser.
- **Pemindahan Daftar Pengiklan ke Menu `Tim` + Buat Pengiklan Inline 1 Langkah (Opsi 1):**
  - Kartu **Pengiklan** (`ADVERTISER_SPEC`) dihapus dari **Konfigurasi Produk** (`/konfigurasi-produk`) sehingga halaman tersebut fokus pada **Produk**, **Type**, **Sesi**, dan **Daftar Alias Produk**.
  - Halaman **Tim** (`/add-team`) memiliki 2 tab: **Anggota Tim** (`team.manage`) dan **Daftar Pengiklan** (`config.produk` + akses semua produk).
  - Saat memilih role `Advertiser` pada form tambah anggota tim, user berizin `config.produk` + akses semua produk dapat memilih **"Buat pengiklan baru"** (Nama, Kode 2 digit, Sapaan WA opsional) untuk membuat data `advertisers` + akun `users` sekaligus dalam 1 klik (`POST /api/internal/users` dengan `new_advertiser`, memakai validator kode 2 digit & anti-ambiguitas yang sama dengan `/api/config/advertisers`, plus *compensating delete* bila pembuatan akun gagal) atau **"Pilih pengiklan eksisting"**.
- Tanpa migrasi database (`schema_version` tetap **96**).

### Implementasi

- API: `syncUnmappedOrders` di `packages/api/src/aliases/handlers.ts` + rute `POST /api/orders/unmapped/sync` di `packages/api/src/routes.ts`; ekspor `createAdvertiserMaster` di `packages/api/src/config/handlers.ts`; dukungan `new_advertiser` + rollback aman di `packages/api/src/internal-users/handlers.ts`.
- Web: `apps/web/src/lib/unmapped-sync.ts` (baru), update `OrderUnmappedPage.tsx` & `ProductAliasSection.tsx`; `apps/web/src/pages/team/TeamAdvertiserFields.tsx` (baru), update `TeamPage.tsx`, `KonfigurasiProdukPage.tsx`, `apps/web/src/lib/roles.ts`, & `apps/web/src/layout/navigation.ts`.
- Tes: perluasan `packages/api/test/aliases-and-multiconnection.test.ts`, `packages/api/test/team-manage.test.ts`, `apps/web/test/order-unmapped.test.tsx`, `apps/web/test/team-manage.test.tsx`, serta penyesuaian `apps/web/test/render-p9.test.tsx`.



## A105 - Sidebar Full-Expanded, Tombol Ikon Pencarian, dan Menu Profil Pojok Kanan Atas (6 Desember 2026)

Pengguna meminta penyederhanaan tampilan navigasi utama dan header desktop/web: (1) seluruh menu sidebar ditampilkan penuh tanpa dropdown/accordion dengan pengkategorian dan jarak antar kategori yang tegas; (2) bar pencarian di kanan atas diganti menjadi tombol ikon kaca pembesar saja karena klik langsung membuka dialog pencarian global; (3) profil akun dipindahkan dari footer sidebar ke pojok kanan atas header di sebelah tombol pencarian dengan sapaan waktu (`Hai, {nama}. Selamat Pagi!`), ikon profil, `Profil & Ganti Password`, dan `Logout`.

### Keputusan

- **Sidebar Full-Expanded (`Sidebar.tsx`, `navigation.ts`):**
  - Properti `collapsible` dan state accordion (`dvflow.sidebar.open`, tombol toggle, chevron) dihapus; seluruh kategori dan item menu yang diizinkan role langsung tampil penuh (menggantikan perilaku lipat `A47` dan indentasi anak accordion `A55`).
  - Urutan kategori (`A103`), hak akses RBAC ketat (kategori kosong tidak tampil), warna menu aktif soft (`A99`: `bg-primary-soft text-ink`, hover `hover:bg-primary/10`), serta pemisahan visual `Reset Data` (`danger: true`) tetap dipertahankan.
  - Antar kategori dipisahkan tegas dengan garis tipis & jarak lega (`mt-4 border-t border-line pt-4`); header kategori memakai gaya *eyebrow* (`text-[11px] font-bold uppercase tracking-[0.06em] text-ink-soft`) sementara item menu tetap Title Case (`text-[12px] font-medium text-ink`, `min-h-9`, rata kiri bersih).
- **Tombol Ikon Pencarian (`GlobalSearch.tsx`, `AppShell.tsx`):**
  - `GlobalSearchButton` di header diubah menjadi tombol ikon kaca pembesar bulat (`h-9 w-9`) tanpa bar input `Cari menu…` maupun badge `Ctrl K` di permukaan header (tooltip `title="Cari menu (Ctrl+K)"` serta pintasan `Ctrl+K`/`Cmd+K` dan `GlobalSearchDialog` tetap bekerja).
- **Profil Pojok Kanan Atas (`HeaderAccountMenu.tsx`, `AppShell.tsx`):**
  - Kartu profil footer dihapus dari `Sidebar.tsx` dan dipindahkan ke komponen baru `HeaderAccountMenu.tsx` di sebelah kanan `GlobalSearchButton` pada `<header>` `AppShell.tsx`.
  - Menampilkan sapaan waktu lokal dinamis dalam format Title Case (kapital tiap kata) dengan sapaan pengiklan (`advertisers.salutation` via `profile.advertiser_salutation`) bila tersedia: `Hai {Sapaan} {Nama}, Selamat {Pagi|Siang|Sore|Malam}!` (mis. `Hai Mas Zul, Selamat Siang!`), atau `Hai {Nama}, Selamat {Pagi|Siang|Sore|Malam}!` bila tanpa sapaan (tanpa menggandakan bila nama sudah diawali sapaan). Pada layar sempit `< 640px`, teks sapaan tampil di bagian atas dropdown agar header HP tidak sesak.
  - Dropdown profil membuka ke bawah dengan header ringkas (`display_name` & label role), menu **`Profil & Ganti Password`** (mengikuti izin `/profil`), dan **`Logout`**.
- `FieldAppShell.tsx` (Apps Lapangan HP) tetap mempertahankan header ringkas dengan ikon pencarian & menu akun di pojok kanan atas.
- Tanpa perubahan route, RBAC, API, maupun migrasi database (`schema_version` tetap **96**).

### Implementasi

- Web layout: `apps/web/src/layout/HeaderAccountMenu.tsx` (baru), `apps/web/src/layout/navigation.ts`, `Sidebar.tsx`, `GlobalSearch.tsx`, `AppShell.tsx`.
- Tes: update `apps/web/test/navigation.test.ts`, `sidebar-accordion.test.tsx`, `global-search.test.tsx`, `product-scope.test.tsx`, `team-zoom.test.tsx`.

## A106 - Aturan Baku Isolasi Area QR Tiket Terhadap Mode Malam Perangkat (6 Desember 2026)

Pengguna melaporkan bahwa kode QR tiket peserta bermasalah saat dibuka dari ponsel yang menggunakan **Mode Malam (Dark Mode)** dan menetapkan aturan baku bahwa **khusus area kode QR tiket tidak boleh terpengaruh oleh tema perangkat yang membuka**.

### Keputusan

- **Mematikan Force Dark / Algorithmic Darkening secara native (`packages/api/src/participant/pages.ts`):**
  - Halaman tiket peserta mendeklarasikan `<meta name="color-scheme" content="light dark">` dan `<meta name="supported-color-schemes" content="light dark">`, `:root { color-scheme: light dark; }`, serta dukungan native `@media (prefers-color-scheme: dark)` untuk elemen halaman *di luar* area QR (`body`, `.card`, teks, stempel). Dengan dukungan dark mode native ini, Chrome Android, Android WebView (WhatsApp in-app browser), Samsung Internet, dan MIUI/HyperOS mematikan mesin *Force Dark* otomatisnya sehingga tidak membalik warna SVG QR.
- **Aturan baku khusus area QR (`.qr`, `.qr svg`, `.qr-surface`):**
  - Area QR tiket (serta Preview Tiket QR & QR Tes Scanner) **selalu terkunci terang permanen**: `color-scheme: only light !important`, `forced-color-adjust: none !important`, `isolation: isolate`, bingkai putih solid (`padding: 12px`, `background-color: #ffffff !important`, `background-image: linear-gradient(#ffffff, #ffffff) !important`, `color: #000000 !important`), `filter: none !important`, dan `mix-blend-mode: normal !important` — baik pada mode terang maupun di dalam `@media (prefers-color-scheme: dark)`.
- **Hardening SVG QR client-side (`apps/web/src/ticket/qr.ts`, `packages/shared/src/domain/constants.ts`):**
  - Kontrak **K37/K38** tetap utuh (SVG satu `<rect>` per modul gelap, `fill="#ffffff"` + `<g fill="#000000">`, `shape-rendering="crispEdges"`), ditambah atribut `style="color-scheme:only light;forced-color-adjust:none;background-color:#ffffff;filter:none;mix-blend-mode:normal"` langsung pada `<svg>`.
  - `TICKET_QR_ASSET_VERSION` dinaikkan dari `'qr-3'` ke `'qr-4'`.
  - CSP ketat halaman tiket (**K33/K57**) tetap tidak dilonggarkan.
- **Jaring pengaman scanner kamera (`apps/web/src/pages/scanner/useQrScanner.ts`):**
  - Pemanggilan `jsQR` diubah dari `inversionAttempts: 'dontInvert'` menjadi `'attemptBoth'` agar bila ada perangkat peserta yang mengaktifkan *Color Inversion* aksesibilitas OS atau browser lawas yang tetap membalik piksel layar, kamera scanner tetap dapat membacanya.
- Tanpa perubahan DB/migrasi (`schema_version` tetap **96**).

### Implementasi

- Backend & Shared: `packages/api/src/participant/pages.ts`, `packages/shared/src/domain/constants.ts`.
- Web & Scanner: `apps/web/src/ticket/qr.ts`, `apps/web/src/styles.css`, `apps/web/src/pages/config/TicketConfigPage.tsx`, `apps/web/src/pages/scanner/ScanQrPage.tsx`, `apps/web/src/pages/scanner/useQrScanner.ts`.
- Tes: `packages/api/test/participant.test.ts`, `apps/web/test/qr.test.ts`; verifikasi artefak `npm run verify:ticket-qr`.

## A107 - Product Scope Otomatis di Halaman Template Follow Up (6 Desember 2026)

Pengguna meminta pilihan **Produk** pada halaman **Template Follow Up** (`/template-follow-up`) mengikuti produk yang dipilih di **Global Product Scope** pasca-login: nama produk langsung tampil dalam keadaan terkunci (tidak bisa diklik) ketika 1 produk spesifik aktif, dan dropdown menjadi aktif kembali ketika **"Semua Produk"** dipilih.

### Keputusan

- `'/template-follow-up'` ditambahkan ke `PRODUCT_SCOPED_PATHS` (`apps/web/src/lib/product-scope.ts`) sehingga pergantian produk dari switcher sidebar otomatis me-remount halaman Template Follow Up.
- `FollowUpTemplatePage.tsx` membaca `useProductScope()`:
  - Bila 1 produk spesifik aktif (`chosen && code !== ''`), state `productCode` otomatis diset dan dikunci ke `scope.code`, dropdown **Produk** diset `disabled` (`disabled:cursor-not-allowed disabled:!text-ink`) dengan fallback nama produk langsung dari `scope.options`/`scope.selectedLabel`, serta langsung memuat template produk tersebut.
  - Bila **"Semua Produk"** aktif (`code === ''`), dropdown **Produk** aktif (`disabled={false}`) sehingga pengguna bebas memilih produk yang diizinkan.
- Tanpa perubahan API, RBAC, maupun migrasi database (`schema_version` tetap **96**).

### Implementasi

- Web: `apps/web/src/lib/product-scope.ts`, `apps/web/src/pages/follow-up/FollowUpTemplatePage.tsx`.
- Tes: `apps/web/test/follow-up.test.tsx`, `apps/web/test/product-scope.test.tsx`.

---

## A108 — Optimasi Performa Dashboard Skala 50.000+ Order (Single-Pass `dashboard_summary` + Indeks Komposit)

**Melengkapi & menggantikan sebagian:** `A100` (pemuatan bertahap tabel pembanding Dashboard ronde ke-2) dan implementasi `dashboard_summary` (`0065_presensi_tiket_dan_checkin_bertahap.sql` + `20261106062419_ots_source_separation.sql`).

**Masalah di lapangan (terukur pada 5.120 order produksi):**
1. Setiap kali memilih atau mengganti produk, `DashboardPage` memanggil `dashboard_summary` **3 kali dalam 2 ronde sekuensial** — ronde ke-2 memanggil `source: 'orderonline'` (100% duplikat ronde ke-1) dan `source: 'ots'` (~3,67 detik di DB saja, 4–5 detik di browser).
2. `dashboard_summary` masih `SECURITY INVOKER`, sehingga menjalankan RLS `orders_select_app_users` (`can_access_order` + hingga 5x `has_permission`) pada setiap baris `orders` yang dipindai.
3. Tiga correlated subquery ke `attendance_events` dieksekusi untuk setiap baris `orders` (termasuk 58% order `Pending`/`Cancelled` yang tidak pernah dipakai untuk metrik kehadiran).
4. Tabel `orders` belum memiliki composite index `(product_code, order_date DESC)`, `(source, order_date DESC)`, maupun partial index `(product_code, normalize_batch(effective_batch))` untuk `Paid`, dan `attendance_events` belum memiliki covering index `(order_id, attendance_type)`.

**Amendemen (`20261206160000_dashboard_perf_and_indexes.sql`, `schema_version = 97`):**
1. **4 Indeks Komposit Additive (tanpa mutasi data):**
   - `orders_product_order_date_idx ON public.orders (product_code, (coalesce(source_created_at, created_at)) desc)`
   - `orders_source_order_date_idx ON public.orders (source, (coalesce(source_created_at, created_at)) desc)`
   - `orders_product_effective_batch_paid_idx ON public.orders (product_code, public.normalize_batch(effective_batch)) WHERE app_status = 'Paid' AND product_parse_status = 'valid'`
   - `attendance_events_order_id_type_idx ON public.attendance_events (order_id, attendance_type)`
2. **`public.dashboard_summary(...)` Single-Pass `SECURITY DEFINER`:**
   - Signature 10 parameter dan seluruh field root JSONB tetap 100% kompatibel; hak `EXECUTE` tetap hanya untuk `authenticated` (dicabut dari `public`/`anon`).
   - Cek `has_permission('operasional.dashboard')` dan resolusi hak produk aktor (`users` + `user_product_access`, identik `actor_can_product` / `A44`, fail-closed) dilakukan **1x di awal fungsi** (dengan fast-path 0 scan bila produk di luar izin).
   - **Dynamic predicate pruning:** hanya menyusun klausa `WHERE` untuk parameter aktif (menghilangkan catch-all 9 kolom `ILIKE` saat pencarian kosong; pre-evaluasi batas tanggal WIB `timestamptz` sekali sebelum `EXECUTE`).
   - **1x `LEFT JOIN` agregasi `attendance_events`** khusus untuk order `Paid` yang lolos filter (memanfaatkan covering index `(order_id, attendance_type)`).
   - Mengembalikan field tambahan **`by_source`** (`{ orderonline: { paid, paid_tickets, gross_amount, sudah_hadir }, ots: { ... } }`) dari 1 scan tabel `orders` yang sama.
3. **Frontend (`DashboardPage.tsx` & `queries.ts`):**
   - `DashboardPage` kini hanya memanggil `fetchDashboardSummary` **1 kali** dan langsung merender KPI utama sekaligus tabel **Ringkasan per Sumber** dari `data.by_source` (dengan fallback defensif bila `by_source` tidak ada).
   - `fetchConfigLists()` memanfaatkan `fetchProductOptions({ fresh })` sehingga daftar `products` yang sudah di-cache layar Pilih Produk tidak di-query ulang saat pertama masuk Dashboard.

---

## A109 — Report Spend KPI Akurat per Entry Harian + Retensi Permanen Tiket, Perbandingan & Performa Analitik (7 Desember 2026)

**Melengkapi & memperbaiki:** `A88` (`ad_spend_resumes` + `purge_ad_spend_drafts`) dan `A92` (`ad_spend_report`).

**Masalah di lapangan:**
1. Saat sebuah Card Report ditandai **Selesai**, `ad_spend_report` mengeluarkan card itu dari `entry_base` (rincian harian) lalu menjumlahkan baris `ad_spend_resumes` (akumulasi total seluruh periode card) ke Card KPI hanya karena periode resume **beririsan (*overlap*)** dengan filter tanggal halaman — sehingga filter rentang pendek (mis. 3 hari dengan spend Rp 548 ribu) langsung melonjak menjadi total seluruh batch (mis. Rp 22 juta), padahal rincian hariannya masih tersimpan selama 3 bulan masa draft.
2. Saat card ditandai **Selesai**, data **Tiket Paid per Sesi** dan **Perbandingan Pengiklan** untuk card itu ikut hilang karena keduanya hanya membaca card berstatus `berjalan`.
3. Pasca retensi draft 3 bulan (`purge_ad_spend_drafts()` menghapus `ad_spend_cards` beserta `ad_spend_reports` secara cascade), `advertiser_performance`, `performance_month_resume`, dan `ad_calendar_publish_date` belum memiliki fallback ke `ad_spend_resumes`, sehingga data spend historis pengiklan berisiko hilang setelah 3 bulan.

**Keputusan (dikonfirmasi pengguna 7 Desember 2026):**
- **Tidak ada data pengiklan yang dihapus — hanya diringkas setelah 3 bulan.**
- **Laporan Berjalan** = hanya card aktif (`status = 'berjalan'`). **Laporan Selesai (masa draft ≤ 3 bulan)** = status tutup buku yang tetap menyimpan data harian asli (bisa diaktifkan lagi).
- **Card KPI, Tiket Paid per Sesi, dan Perbandingan Pengiklan** membaca rincian harian (`ad_spend_report_entries`) dari card `berjalan` **maupun** `selesai` (masa draft) sesuai filter tanggal, dengan deduplikasi `distinct on (order_id)` tunggal — sehingga menandai card Selesai **tidak mengubah** angka pada rentang tanggal mana pun.
- **Penyimpanan permanen pasca 3 bulan (Final):** `ad_spend_resumes` menyimpan `session_breakdown jsonb` (total tiket per sesi/kota/jenis acara per batch) bersama total spend/PPN/leads/paid/tiket/omzet. Pada halaman Report Spend, resume Final (`card_id IS NULL` / tanpa entry harian) mengikuti **Opsi A**: hanya ikut ke KPI, Tiket Paid per Sesi, dan Perbandingan Pengiklan jika tidak ada filter tanggal **atau** seluruh periode resume tercakup di dalam rentang filter (`r.date_from >= p_date_from AND r.date_to <= p_date_to`).
- **Performa Analitik & Kalender Iklan** membaca `ad_spend_reports` dan otomatis fallback ke `ad_spend_resumes` untuk card yang sudah diringkas pasca 3 bulan — tanpa tabel duplikat baru.

**Implementasi (`20261207100000_ad_spend_kpi_and_permanent_history.sql`, `schema_version = 98`):**
- DB: tambah kolom `ad_spend_resumes.session_breakdown` (+ backfill seluruh resume lama), perbarui `refresh_ad_spend_resume`, `ad_spend_report`, `advertiser_performance`, `performance_month_resume`, dan `ad_calendar_publish_date`.
- Web: perbarui teks keterangan subjudul `Tiket Paid per Sesi` di `apps/web/src/pages/report-spend/ReportSpendPage.tsx`.
- Tes: `supabase/tests/48_ad_spend_cards.sql` ditambah regresi filter parsial pasca Selesai, retensi permanen Tiket/Perbandingan/Opsi A pasca purge 3 bulan, serta fallback `advertiser_performance`, `performance_month_resume`, dan `ad_calendar_publish_date`.


---

## A110 — Pusat Integrasi & API (`/integrasi`): Koneksi Scalev + Registry Device Fonnte Fail-Closed (15 Desember 2026)

**Fase 1 Integrasi Native (`schema_version = 99`, `20261215140000_integrations_hub_scalev_fonnte.sql`).**

**Keputusan & Arsitektur (dikonfirmasi pengguna 15 Desember 2026):**
- Halaman `/integrasi` berevolusi menjadi **Pusat `Integrasi & API`** 3 tab (**OrderOnline**, **Scalev**, **WhatsApp (Fonnte)**) dengan RBAC per tab (`config.integrasi` untuk OrderOnline & Scalev; `config.integrasi` ATAU `config.wa_bot` untuk tab Fonnte), dan seluruh URL Webhook, Signing Secret, serta Checklist Setup disajikan melalui Slide-Over Drawer seragam (`IntegrationSetupDrawer`) agar layar utama tetap bersih.
- **Scalev (`scalev_connections` + `scalev_co_templates`):** mendukung multi-toko dengan enkripsi AES-GCM (`api_key_encrypted` `sk_...`, `storefront_key_encrypted` `sfpk_...`, `webhook_secret_encrypted`), kode toko 1–4 karakter unik lintas OrderOnline & melarang `'OTS'` (trigger `guard_connection_slug_unique`), konfigurasi `platform_fee_percent` terpisah per toko, `allowed_origins`, serta template CO Page per `(product_id, event_type_code)`.
- **Fonnte sebagai WA Gateway (`fonnte_devices` + `product_fonnte_devices`):** scan QR tetap 100% langsung di dashboard Fonnte (tidak ada endpoint `/qr` di DVFlow); DVFlow menyimpan Device Token terenkripsi, memisahkan peran `admin_bot` (maks 1 aktif, sinkron zero-downtime ke `wa_bot_settings`) vs `cs`, menyediakan tombol **Cek Status** read-only (`POST /device`), dan mengunci isolasi **1 produk = 1 nomor CS** tanpa rotator (*fail-closed* lintas produk, trigger `guard_product_fonnte_device_cs` + resolver `resolveCsWaDeviceForProduct` dengan error `WA_DEVICE_NOT_CONFIGURED_FOR_PRODUCT` / `WA_DEVICE_PRODUCT_MISMATCH`).
- **Sidebar (`navigation.ts`):** label `/integrasi` diperbarui menjadi **`Integrasi & API`** tanpa menambah item baru di Fase 1.

**Implementasi:**
- DB: `supabase/migrations/20261215140000_integrations_hub_scalev_fonnte.sql` (`schema_version` 98 → 99) + pgTAP `supabase/tests/52_integrations_hub_scalev_fonnte.sql`.
- API: `packages/api/src/scalev/{client,connections}.ts`, `packages/api/src/fonnte/devices.ts`, ekstensi opsional `packages/api/src/wa-bot/fonnte.ts`, route baru di `packages/api/src/routes.ts`, & kode error baru di `packages/api/src/http/errors.ts`.
- Web: `apps/web/src/pages/config/{IntegrationsPage,OrderOnlineConnectionsTab,ScalevConnectionsTab,FonnteDevicesTab,IntegrationSetupDrawer}.tsx`, `apps/web/src/layout/navigation.ts`, `apps/web/src/lib/roles.ts`, `apps/web/src/lib/api.ts`.
- Tes: `packages/api/test/scalev-connections.test.ts`, `packages/api/test/fonnte-devices.test.ts`, `apps/web/test/integrations.test.tsx`, `apps/web/test/navigation.test.ts`.

---

## A111 — Integrasi Scalev Fase 2: Two-Stage Webhook → Master Order Unified "Via Iklan" (15 Desember 2026)

**Fase 2 Integrasi Native Scalev (`schema_version = 100`, `20261215150000_scalev_webhook_orders.sql`).**

**Keputusan & Arsitektur:**
- **Unified *"Via Iklan"* tanpa regresi laporan:** seluruh order yang masuk dari Scalev tetap memakai `orders.source = 'orderonline'` sehingga langsung menyatu di grup *"Via Iklan"* pada seluruh 15+ RPC laporan eksisting (Dashboard `A108`, Report Spend `A109`, Performa, Presensi, Tax Report). Identitas platform dipisahkan di kolom baru `orders.provider` (`'orderonline' | 'scalev' | 'ots'`, termasuk backfill & trigger `sync_orders_provider_on_insert` untuk OTS).
- **Verifikasi keamanan & idempotensi:** endpoint `POST /api/webhooks/scalev/:connectionId` memverifikasi header `X-Scalev-Hmac-Sha256` atas **raw body bytes** secara *constant-time* melalui Web Crypto API (`401 INVALID_SIGNATURE` bila gagal; `404` bila koneksi tidak ditemukan/nonaktif), mengakui `business.test_event` (`200 OK`), dan menegakkan idempotensi ketat berbasis `event.unique_id` pada tabel `scalev_webhook_events`.
- **Two-Stage & Out-of-Order (`upsert_scalev_order`):**
  1. `order.created` → resolusi produk prioritas (1) `scalev_variant_mappings` by `variant_unique_id` (siap Fase 3) → (2) fallback `resolveProductAlias` + `parseProductRaw` pada `[variant_sku, variant_name, product_name]`; multi-orderline tidak ditebak (`invalid`). Menyimpan order dengan namespace `{SLUG}-{raw_order_id}` (`Pending`).
  2. `payment.received` (tanpa `orderlines`) → cocokkan via `(scalev_connection_id, scalev_order_uuid)` (tangani *out-of-order* bila tiba duluan, dan `order.created` yang menyusul dilarang menurunkan `Paid` ke `Pending`), ubah ke `Paid`, hitung snapshot Tax (`payment_fee_rules`) + Scalev Platform Fee koneksi (`scalev_connections.platform_fee_percent`), serta menjaga `product_raw` dan data Reschedule/Refund `A58`.
  3. `order.status_changed` → `canceled`/`cancelled` menjadi `Cancelled`; status tak dikenal ditolak `422 UNSUPPORTED_ORDER_STATUS` tanpa menebak dan dicatat di `webhook_logs` (`provider = 'scalev'`, tanpa PII/secret).
- **21 kode kanonikal Scalev & UI Platform:** `@dvflow/shared` (`payment-channels.ts`) menambah `SCALEV_PAYMENT_CHANNELS` (21 kode `va_bca`..`cod`) ke `KNOWN_PAYMENT_IDENTIFIERS`; `loadStoreCodes` (`/akses-peserta`) menggabungkan toko aktif OrderOnline & Scalev; `orders_page`/`export_orders_page` menyertakan `provider` & `payment_link_url`; `OrderDetailDrawer` menampilkan badge **Platform** (`OrderOnline` / `Scalev` / `OTS`) & tautan bayar.

**Implementasi:**
- DB: `supabase/migrations/20261215150000_scalev_webhook_orders.sql` (`schema_version` 99 → 100) + pgTAP `supabase/tests/53_scalev_webhook_orders.sql`.
- Shared & API: `packages/shared/src/domain/payment-channels.ts`, `packages/api/src/scalev/{webhook-adapter,webhook-handler}.ts`, `packages/api/src/routes.ts`, `packages/api/src/http/errors.ts`, `packages/api/src/webinar/handlers.ts`.
- Web: `apps/web/src/lib/queries.ts`, `apps/web/src/pages/order/OrderDetailDrawer.tsx`.
- Tes: `packages/api/test/scalev-webhook-adapter.test.ts`, `packages/api/test/scalev-webhook-handler.test.ts`, `packages/api/test/store-links.test.ts`, `apps/web/test/order-detail-platform.test.tsx`.


---

## A112 — Fase 3 Integrasi Scalev: Auto-Create Katalog dari Citta AI/Kalender, Dual-Topology, Sinkronisasi On-Demand, & 2 Output (`/produk-scalev`) (2026-12-15)

- **Migrasi:** `supabase/migrations/20261215160000_scalev_auto_catalog_pipeline.sql` (`schema_version` 100 → **101**); pgTAP `supabase/tests/54_scalev_auto_catalog.sql`.
- **Database & Fondasi Apps Jadwal:**
  - Perluasan `public.event_calendar`: `batch`, `session_code`, `event_type_code`, `price`, `quota`, `publish_status` (`'open' | 'limited' | 'sold_out' | 'hidden'`), `limited_label` + indeks komposit untuk katalog & calon Apps Jadwal.
  - Tabel baru `public.scalev_variant_mappings` (`unique (scalev_connection_id, variant_unique_id)`, indeks komposit 6 variabel kode produk, `source_origin`: `'dvflow_multi_variant' | 'dvflow_single_variant' | 'scalev_manual_sync'`, `co_page_url` wajib HTTPS, RLS terkunci `service_role`).
  - Tabel antrean asinkron & idempoten `public.scalev_catalog_batches` & `public.scalev_catalog_jobs` + RPC `scalev_catalog_job_claim` (`SKIP LOCKED`) & `scalev_catalog_job_mark`.
  - Update RPC `ai_confirm_draft` agar menyimpan `batch`, `session_code`, `event_type_code`, dan `price` ke `event_calendar`.
- **Shared Domain (`packages/shared/src/domain/scalev-catalog.ts`):**
  - `buildCanonicalVariantCode` (Format 1 paling pendek di level VARIAN + Hard Guard round-trip `parseProductRaw()`).
  - `extractScalevVariantDimensions` (pencocokan 3 format DVFlow untuk tombol **Sinkronisasi Produk** on-demand).
  - `buildScalevDirectCheckoutSnippet` (generator Output 2 Embed Code HTML+JS Checkout Mandiri).
- **Backend API & Cron (`packages/api/src/scalev/`, `packages/api/src/ai/`, `apps/wa-cron/src/index.ts`):**
  - `packages/api/src/scalev/client.ts`: `createScalevProduct`, `listScalevProducts`, `createScalevPage`, `listScalevPages`.
  - `packages/api/src/scalev/catalog-generator.ts`: `GET /api/scalev/catalog` (filter 6 variabel + scope produk & isolasi mutlak Advertiser), `POST /api/scalev/catalog/generate` (topologi `multi_variant` & `single_variant`), `PATCH /api/scalev/catalog/:id`, `POST /api/scalev/catalog/jobs/:id/retry`, dan cron processor `POST /api/internal/scalev-catalog/run` (`X-WA-Cron-Secret`, backoff `429`, notifikasi WA grup selesai).
  - `packages/api/src/scalev/catalog-sync.ts`: `POST /api/scalev/connections/:id/sync-products` (Sinkronisasi On-Demand tanpa polling tiap jam + tautan otomatis ke `event_calendar`).
  - `packages/api/src/ai/parser.ts` (`MAX_ADD_ITEMS` 10 → 20, ekstraksi `session_code`/`event_type_code`/`price`) + `packages/api/src/ai/scalev-enqueue.ts` (preview & antrean asinkron saat `//ya` agar balasan `<1s`).
  - `apps/wa-cron/src/index.ts`: menambah trigger `runScalevCatalogScheduled` (`/api/internal/scalev-catalog/run`).
- **Frontend Web:**
  - Menambah tepat **1 menu sidebar** **`Link & Produk Scalev`** (`/produk-scalev`) di grup **Iklan & Laporan** tepat di bawah `Product Name Generator` (patuh `ProductScope` & isolasi Advertiser).
  - Halaman modular `apps/web/src/pages/scalev/{ScalevCatalogPage,ScalevGenerateModal,ScalevEmbedCodeModal,types}.tsx`: filter 6 variabel kode produk, tombol **Sinkronisasi Produk**, **Generate dari Kalender**, dan 2 aksi 1-klik Copy (**Output 1 Link CO Page** & **Output 2 Embed Code**).
- **Tes:** `packages/shared/test/scalev-catalog.test.ts`, `packages/api/test/scalev-catalog.test.ts`, `apps/web/test/scalev-catalog.test.tsx`, `apps/wa-cron/test/index.test.ts`, `supabase/tests/54_scalev_auto_catalog.sql`.

---

## A113 — Fase 4 Integrasi Fonnte: Otomasi WhatsApp Customer, Webhook Status/Koneksi, & Pusat Follow Up WA (2026-12-15)

- **Konteks:** Melengkapi integrasi Fonnte (Fase 1 `A110`) sebagai pure WA Gateway tanpa rotator dan tanpa scan QR di dalam DVFlow (scan QR tetap 100% di dashboard Fonnte). DVFlow bertindak sebagai pengatur jadwal, template, dan pemicu pengiriman WhatsApp customer per produk (`1 Produk = 1 Nomor CS`, fail-closed).
- **Database (`supabase/migrations/20261215170000_customer_wa_automation.sql`, `schema_version()` 101 → 102):**
  - Tabel `public.customer_wa_rules`: aturan trigger per Produk × Jenis Acara (`order_created_pending`, `unpaid_daily_followup`, `payment_confirmed`, `event_reminder`, `post_event_followup`, `order_rescheduled`), jadwal offset menit/hari + jam WIB, toggle `respect_quiet_hours`, filter `allowed_providers` (`scalev`/`orderonline`/`ots`), `attendance_filter` (`all`/`attended`/`absent`), template pesan, dan lampiran `media_url` wajib HTTPS. RLS aktif, akses hanya `service_role`.
  - Tabel `public.customer_wa_jobs`: outbox antrean + log status (`queued`/`sending`/`sent`/`delivered`/`read`/`failed`/`cancelled`), anti-spam unique partial index `(order_id, rule_id, sequence_key) where rule_id is not null`, pelacakan `fonnte_message_id` dan timestamps `sent_at`/`delivered_at`/`read_at`.
  - RPC `customer_wa_enqueue_for_order`: enqueue event-driven + pembatalan otomatis antrean unpaid saat order berubah `Paid`, pembatalan semua antrean queued saat `Cancelled`/`Refund`, serta pembatalan reminder jadwal lama saat `Reschedule` (`A58`).
  - RPC `customer_wa_plan_event_jobs`: menjadwalkan pengingat H-x & follow up pasca acara H+x bagi order `Paid` berdasarkan jadwal efektif (`effective_batch`/`effective_session`/`effective_city`) + filter presensi (`attendance_events`).
  - RPC `customer_wa_claim` (`SKIP LOCKED`): memulihkan job `sending` macet >5 menit, menegakkan jam tenang `08:00–20:00 WIB` bila `respect_quiet_hours = true`, dan re-check status order live sebelum mengirim.
  - RPC `customer_wa_mark` (retry backoff / terminal status) & `purge_expired_customer_wa_jobs` (retensi 90 hari).
- **Shared, Backend API, Webhook & Cron:**
  - `packages/shared/src/domain/customer-wa.ts`: definisi trigger, validasi & render 12 placeholder (`{nama}`, `{order_id}`, `{produk}`, `{jenis}`, `{batch}`, `{sesi}`, `{kota}`, `{tanggal_acara}`, `{jam_acara}`, `{lokasi}`, `{link_bayar}`, `{link_tiket}`), deteksi quiet hours WIB, dan format tanggal/jam acara.
  - `packages/api/src/customer-wa/{handlers,dispatcher}.ts`: CRUD aturan, tes kirim fail-closed via `resolveCsWaDeviceForProduct`, antrean/log paginated (50/100) + cancel/retry, kirim manual gateway per order, riwayat WA per order, serta cron dispatcher `POST /api/internal/customer-wa/run` (`X-WA-Cron-Secret`, `typing=true`, `duration=2`, `delay='5-15'`, `connectOnly=false`, 12 pesan/menit).
  - `packages/api/src/fonnte/status-webhook.ts`: `POST /api/webhooks/fonnte/status/:deviceId/:secret` (update status `sent`→`delivered`→`read` secara monotonik) & `POST /api/webhooks/fonnte/connect/:deviceId/:secret` (update `fonnte_devices.last_status` + kirim alert ke grup WA admin saat `disconnect` agar scan QR ulang di dashboard Fonnte).
  - Hook best-effort `enqueueCustomerWaBestEffort` di `scalev/webhook-handler.ts`, `webhooks/handlers.ts` (OrderOnline), dan `orders/handlers.ts` (`rescheduleOrder` & `refundOrder`).
  - `apps/wa-cron/src/index.ts` menambah `runCustomerWaScheduled` (`/api/internal/customer-wa/run`).
- **UI/UX:**
  - Menu sidebar `/template-follow-up` berganti label menjadi **`Follow Up WA`** (nol menu baru di sidebar) dan berkembang menjadi hub 3 tab: **Follow Up Manual** (`A76` utuh) | **Otomasi WA (Fonnte)** (indikator nomor CS pengirim + CRUD aturan + Tes Kirim) | **Antrean & Log** (filter status/order, Batalkan, Kirim Ulang).
  - `OrderDetailDrawer.tsx` menambah seksi ringkas **Riwayat WA Otomatis** per order.
- **Tes:** `packages/shared/test/customer-wa.test.ts`, `packages/api/test/customer-wa-automation.test.ts`, `packages/api/test/fonnte-status-webhook.test.ts`, `apps/web/test/customer-wa-automation.test.tsx`, `apps/wa-cron/test/index.test.ts`, `supabase/tests/55_customer_wa_automation.sql`.
