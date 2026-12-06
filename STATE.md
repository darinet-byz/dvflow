# STATE — Live Operational Snapshot (`dvflow`)

> **Cara pakai:** File ini hanya mencatat **status operasional terkini** (bukan aturan main).
> Aturan kerja & invariants ada di [`AGENTS.md`](AGENTS.md); keputusan teknis `K1`–`K63` & `O1`–`O10` ada di [`docs/DECISIONS-LOCKED.md`](docs/DECISIONS-LOCKED.md); arsip P0–A95 ada di [`docs/archive/STATE-HISTORY.md`](docs/archive/STATE-HISTORY.md).
> **Saat menyelesaikan task:** cukup baca 25 baris terakhir lalu append 1 baris ringkas di `§5 Log`.

- **Terakhir diperbarui:** 2026-12-06
- **Nama aplikasi:** **dvflow** (`OrderOnline` tetap nama provider, bukan nama aplikasi)
- **Production live:** https://dvflow.pages.dev (GitHub Actions `.github/workflows/deploy.yml` → Cloudflare Pages)
- **Database `public.schema_version()`:** **96** (`20261126150000_orders_page_attendance_paged.sql`)
- **Amendemen terakhir:** **A105** (`docs/AMENDMENTS-INDEX.md`)

---

## 1. Status Ringkas

| Area | Status |
|---|---|
| **Baseline MVP (P0–P10)** | ✅ PASS & live di Cloudflare Pages + Supabase produksi (riwayat detail: `docs/archive/STATE-HISTORY.md`) |
| **Pasca-MVP (`A1`–`A101`, Fitur 2.0, Fitur 3.0 WA Bot, Citta AI, Product Scope)** | ✅ Live sampai `schema_version = 96` (lihat `§5 Log`) |
| **Status Production-Ready** | ⚠️ **BELUM boleh diklaim production-ready** selama blocker `VA-1` (sample payload OrderOnline lengkap) masih terbuka |

---

## 2. Perintah Cepat

```bash
# Pre-commit / CI-parity gate (WAJIB 100% PASS sebelum commit)
npm run gate                  # typecheck + lint + test:quiet + build + docs:index:check

# Iterasi cepat & maintenance (tanpa Docker)
npm run typecheck             # shared, api, worker, functions, web
npm run lint                  # eslint seluruh workspace
npm run test:quiet            # unit test seluruh workspace (--reporter=dot)
npm run build                 # aplikasi web + assets/ticket-qr.js
npm run docs:index            # regenerasi SCHEMA-CURRENT-INDEX.md & AMENDMENTS-INDEX.md
npm run docs:index:check      # cek apakah indeks masih sinkron (tanpa menulis file)
npm run verify:ticket-qr      # wajib bila aset tiket/QR berubah
npm run smoke:local           # wajib bila functions/ atau _headers berubah
npm run deploy:wa-cron        # deploy Worker cron WA Admin Bot (Fitur 3.0)

# Database lokal (butuh Docker Desktop menyala)
npm run db:start && npm run db:reset
supabase db reset --no-seed && npm run test:db   # pgTAP
npm run test:integration                         # butuh SUPABASE_URL/SECRET_KEY/DB_URL
```

---

## 3. Blocker Aktif & Catatan Platform

| Item | Dampak | Detail / Tindak Lanjut |
|---|---|---|
| `BLOCKED_BY_EXTERNAL_ORDERONLINE_PAYLOAD` (**VA-1**) | Menahan klaim *production-ready* P4 | Ingestion berjalan & teruji; masih kurang sample `processing`/`complete`/`cancelled`, metode bayar kedua, serta `payment.data`/`channels` terisi bila fee per bank diinginkan (`docs/AMENDMENTS.md` `VA-1`). |
| **Uji kamera perangkat nyata & lintas browser** | Bukan blocker rilis, perlu uji fisik | jsdom tidak punya kamera nyata (`getUserMedia`); halaman tiket perlu dicek fisik di Safari/Firefox sebelum acara. |
| **Catatan PostgreSQL 17.6 lokal (pgTAP)** | Khusus test DB lokal | Memanggil fungsi yang hak `EXECUTE`-nya dicabut memicu segfault di image PG 17.6 lokal; test wajib pakai `has_function_privilege` (`supabase/tests/README.md`). |

*(Catatan keamanan lama: bila `.claude/settings.local.json` pernah dibagikan, rotasi key OpenRouter terkait; file sudah di-`.gitignore`.)*

---

## 4. Peta Rujukan Cepat

- Aturan main, invariants, Impact Check & gate: **[`AGENTS.md`](AGENTS.md)**
- Peta routing dokumen: **[`docs/INDEX.md`](docs/INDEX.md)**
- Daftar file fitur + **Peta Blast Radius**: **[`docs/APP-MAP.md`](docs/APP-MAP.md)**
- Keputusan terkunci `K1`–`K63` & `O1`–`O10`: **[`docs/DECISIONS-LOCKED.md`](docs/DECISIONS-LOCKED.md)**
- Schema SQL terkini & Amendemen (auto-generated): **[`docs/SCHEMA-CURRENT-INDEX.md`](docs/SCHEMA-CURRENT-INDEX.md)**, **[`docs/AMENDMENTS-INDEX.md`](docs/AMENDMENTS-INDEX.md)**

---

## 5. Log

> Log lama (`2026-10-12` s.d. `A95`) diarsipkan di `docs/archive/STATE-HISTORY.md`. Pertahankan maks ~15 entri terbaru di sini; tulis 1 baris ringkas per rilis.

| Tanggal | Fase | Kejadian |
|---|---|---|
| 2026-11-25 | A96 | **Format ketiga nama produk: teks bebas dibaca dari belakang**: generator menghasilkan tiga nama; format 3 = `[teks bebas] - [kota] - [sesi] - [kode]`, teks bebas boleh memuat ` - ` dan kota tetap tanpa pemisah. Parser mengenali format 3 lebih dulu dari tiga pemisah terakhir; teks 5 segmen yang valid di dua format ditolak `AMBIGUOUS_PRODUCT_FORMAT`. Migrasi `20261125120000_tail_product_name_format.sql` (`schema_version` 95): `master_tail_parts` + `master_setting_parts`/`master_is_used` tiga format. Gate: typecheck PASS; lint PASS; unit **905** (402 api + 180 shared + 3 wa-cron + 320 web); build PASS; pgTAP belum dijalankan (Docker Desktop tidak aktif), tetapi SQL migrasi diuji ke produksi lewat dry-run `begin/rollback` + verifikasi setelah apply. |
| 2026-11-25 | - | **Migrasi + deploy production A96**: `schema_version` 94 -> **95**; migrasi `20261125120000_tail_product_name_format.sql` diterapkan via `npx supabase@3.1.0 db push --db-url --yes` (history tercatat) setelah dry-run `begin/rollback`. Tanpa backup data karena migrasi hanya `create or replace` fungsi; jumlah baris sebelum/sesudah identik (11 produk, 9 sesi, 11 pengiklan, 3 event type, 3167 order, 18 alias, 3 setting). Verifikasi produksi: `master_tail_parts('Kelas Pagi - Solo - S1 - AIRV01SO600')` -> AIRV/01/SO/S1, teks bebas ber-` - ` -> AIRV/01/SO/ST, `master_setting_parts` key Zoom -> AIRV, `master_tail_parts` tidak dapat dieksekusi `anon` (401). Commit `6830b66`; workflow **Deploy to Cloudflare Pages** run `45555768005` sukses; aset produksi `index-BBK82mzr.js` memuat 'Format 3', 'teks bebas', 'generator-teks-bebas'; `GET /generator` 200; `schema_version` = 95. |
| 2026-11-25 | - | **Revisi generator A96**: setiap baris hasil menampilkan contoh pola — Format 1 `MTIX01SO600 - S1 - Solo`, Format 2 `01 - SO600 - Master Tiktok Indonesia - S1 - Solo`, Format 3 `(Area Teks bebas) - Solo - S1 - MTIX01SO600` — supaya ketiga opsi terlihat bahkan sebelum Generate. Tanpa migrasi (`schema_version` tetap 95). Gate: typecheck PASS; lint PASS; tes web `render-p9` **21 PASS**; build PASS. Commit `0bc6d5b`; workflow **Deploy to Cloudflare Pages** run `45558741849` sukses; aset produksi `index-CdChakeR.js` memuat ketiga pola. |
| 2026-11-26 | A97 | **Product scope global di UI**: produk dipilih sekali di bar atas DVFLOW (atau "Semua Produk"), dipakai Dashboard/Order/Order Refund/Presensi/Kalender/Report Spend/Report Tax/Performa; halaman data digate sampai memilih; pilihan disimpan per user 24 jam, kedaluwarsa lewat timer + focus/visibility, logout menandai expired (kode produk dihapus); user satu produk auto-select sekali (tidak setelah expiry); deep link `?productCode=` dihormati; dropdown/chip produk di filter halaman dihapus, batch dikosongkan saat produk berganti, konten di-remount. Tanpa migrasi. Gate: typecheck PASS; unit **929** (402 api + 180 shared + 3 wa-cron + 344 web) PASS; build PASS. |
| 2026-11-26 | - | **Deploy production A97**: tanpa migrasi (schema_version tetap 95); commit 934d29d; workflow **Deploy to Cloudflare Pages** run 45835478221 sukses; aset produksi index-BsPMCwMd.js memuat Pilih Produk Dulu, Semua Produk, dan productScope; GET / 200. |
| 2026-11-26 | A98 | **Pilih produk full-screen + switcher sidebar**: sebelum produk dipilih, hanya layar pilih produk yang dirender (menu/header/search/chat dikunci); opsi hanya produk yang ditugaskan + Semua Produk; auto-select dihapus sehingga user satu produk tetap memilih; setelah memilih, nama produk + kode + panah tampil di bawah DVFLOW (web) dan header field app, klik membuka layar pilih produk penuh dengan Batal; search global pindah ke kanan atas header; expiry/logout menghapus pilihan; admin tanpa produk bisa bypass ke Konfigurasi Produk; paragraf penjelasan layar pilih dan teks Assign/Produk aktif dihapus. Tanpa migrasi. Gate: typecheck PASS; lint PASS; unit **930** (402 api + 180 shared + 3 wa-cron + 345 web); build PASS. |
| 2026-11-26 | - | **Deploy production A98**: tanpa migrasi (schema_version tetap 95); commit a18fcf1; workflow **Deploy to Cloudflare Pages** run 45839623430 sukses; aset produksi index-Cu6NhXOS.js memuat Pilih Produk Dulu, Ganti Produk, Semua Produk, Assign, Produk aktif, dan dvflow.productScope; GET / dan /login 200. |
| 2026-11-26 | - | **Deploy production A98 (revisi tampilan)**: tanpa migrasi (schema_version tetap 95); commit 1059bfa; workflow **Deploy to Cloudflare Pages** run 45841271142 sukses; aset produksi index-BWXmG5mV.js; paragraf penjelasan, teks Assign, dan label Produk aktif tidak ada; Ganti Produk, Pilih Produk Dulu, dan dvflow.productScope ada; GET / dan /login 200. |
| 2026-11-26 | A99 | **Menu aktif soft + Laporan Iklan mengikuti produk global**: card produk di switcher memakai primary penuh + teks putih; menu sidebar aktif memakai lavender `primary-soft` + teks ink, hover non-aktif `primary/10`; filter produk di popup Laporan Iklan dihapus, popup memakai produk global (spesifik: daftar dan form Buat Kartu Baru terkunci; Semua Produk: semua kartu), Tambah Laporan hanya untuk kartu produk global. Tanpa migrasi. Gate: typecheck PASS; lint PASS; unit **931** (402 api + 180 shared + 3 wa-cron + 346 web); build PASS. |
| 2026-11-26 | - | **Deploy production A99**: tanpa migrasi (schema_version tetap 95); commit f2143a0; workflow **Deploy to Cloudflare Pages** run 45845037846 sukses; aset produksi index-Dh3NAxfw.js; string filter popup "Filter berdasarkan produk" dan gradient menu aktif lama tidak ada; bg-primary-soft, hover:bg-primary/10, Laporan Iklan, dan Tambah Laporan ada; GET / dan /login 200. |
| 2026-11-26 | - | **Deploy production A99 (revisi card produk)**: tanpa migrasi (schema_version tetap 95); commit 67e3ba9; workflow **Deploy to Cloudflare Pages** run 45846090117 sukses; aset produksi index-D3OUoLoD.js + index-BXJ_p_QB.css; card produk memakai bg-primary/text-white, menu aktif bg-primary-soft, hover primary/10; filter popup "Filter berdasarkan produk" tidak ada; Laporan Iklan dan Tambah Laporan ada; GET / dan /login 200. |
| 2026-11-26 | A100 | **Cache konfigurasi + picker overlay + Dashboard bertahap**: `ConfigLists` dan opsi produk picker memakai cache 5 menit per tab dengan dedupe in-flight; cache dibersihkan setelah Konfigurasi disimpan/dinonaktifkan/diaktifkan/dihapus serta saat login/logout, sehingga picker tidak query ulang setiap dibuka dan tidak mewarisi data user sebelumnya. Picker ganti produk menjadi overlay di atas shell yang tetap terpasang (`inert`, `aria-hidden`), sehingga Batal mempertahankan state halaman/sidebar/chat. Dashboard meminta KPI utama lebih dulu, lalu tabel pembanding Online/OTS. Tanpa migrasi (schema 95). Gate: typecheck PASS; lint PASS; unit **935** (402 api + 180 shared + 3 wa-cron + 350 web); build PASS. |
| 2026-11-26 | - | **Deploy production A100**: tanpa migrasi (schema_version tetap 95); commit ad256fd; workflow **Deploy to Cloudflare Pages** run 45849776551 sukses; aset produksi index-qwyg5SEm.js (906.942 byte) memuat Ganti Produk, Pilih Produk Dulu, Semua Produk, Ringkasan per Sumber, inert, dan aria-hidden; POST /api/ad-spend-cards dan /api/ad-calendar 401 tanpa auth; GET /, /login, /report-spend 200. |
| 2026-11-26 | A101 | **AbortController + saran batch lazy + attendance per halaman**: `useAsyncData` membatalkan request lama saat filter/produk berganti; signal diteruskan ke RPC utama. Saran batch bersama dan Performa baru dimuat saat field difokuskan. `orders_page`/`export_orders_page` memindahkan `EXISTS attendance_events` ke CTE `paged` setelah limit, mempertahankan `has_attendance`, total, dan urutan. Migrasi `20261126150000_orders_page_attendance_paged.sql` (`schema_version` 96) diterapkan; dry-run produksi: total 2019, 50 baris, nilai attendance dan order ID identik. Gate: typecheck PASS; lint PASS; unit **938** (402 api + 180 shared + 3 wa-cron + 353 web); build PASS. |
| 2026-11-26 | - | **Deploy production A101**: migrasi `20261126150000_orders_page_attendance_paged.sql` diterapkan (`schema_version` 95 -> **96**, history tercatat); dry-run: total 2019/50 baris, nilai `has_attendance` dan `order_id` identik. Commit fce9d0d; workflow **Deploy to Cloudflare Pages** run 45852178586 sukses; aset produksi index-NKQTh5ut.js (907.205 byte) memuat AbortController, onFocus, recent_batches, Ganti Produk, dan Ringkasan per Sumber; POST /api/ad-spend-cards 401; GET /, /login, /order 200. |
| 2026-12-04 | UI | **Grid card pilih produk (`ProductPickerScreen`)**: daftar pilih produk pasca-login & overlay Ganti Produk diubah dari list vertikal menjadi grid card responsif (`ProductPickerGrid.tsx`, maks 3 card/baris kiri-ke-kanan di desktop `md:grid-cols-3`, 2 di `sm`, 1 di HP) dengan card **Semua Produk** selalu di posisi pertama (pojok kiri atas), container diperlebar `max-w-4xl`, dan skeleton loading 3 card. Tanpa migrasi (`schema_version` tetap 96). Gate: typecheck PASS; lint PASS; build PASS; unit `product-scope` + `field-app` **35/35 PASS** (full suite 937/939; 2 fail pre-existing di `ad-calendar.test.tsx` karena assertion hardcoded bulan November 2026). |
| 2026-12-05 | Docs | **Perapihan alur pra-coding & CI-parity gate**: `K1`–`K63` & `O1`–`O10` dipindah lossless ke `docs/DECISIONS-LOCKED.md` (per domain); `STATE.md` dirampingkan; `AGENTS.md` ditambah Reschedule A58, HOP 2.5 Impact Check, & `npm run gate` (`typecheck`+`lint`+`test:quiet`+`build`+`docs:index:check`); `docs/APP-MAP.md` ditambah tabel Blast Radius & `ProductPickerGrid.tsx`; `docs/README.md`, `README.md`, & `.serena/memories/*` disinkronkan. Tanpa ubah kode aplikasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **939/939** unit test, build, `docs:index:check`). |
| 2026-12-05 | A102 | **Perbaikan WA Citta AI (`inbox:0`) + perintah double-slash `//` anti-URL**: menolak `inboxid: 0` dan `timestamp: 0` sebagai kunci dedupe (mencegah racun global `inbox:0` di `wa_ai_inbox`); seluruh perintah beralih ke `//add`, `//delete`, `//ya [N]`, `//batal` dengan anchor awal pesan & batas whitespace agar tidak bentrok URL (`https://...`, `//domain.com`) maupun obrolan biasa; `//ya`/`//batal` tanpa draft pending langsung diabaikan sebelum `wa_ai_inbox`; dukungan field `group` Fonnte, guard perintah kosong, `draftId` pada fallback 60 detik, dan ekstraksi `packages/api/src/ai/webhook.ts` + sinkronisasi UI `AiCittaSection`/`ProductSection`. Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **944/944** unit test, build, `docs:index:check`). |
| 2026-12-05 | A103 | **Sidebar Opsi 2, label `Via Iklan` & `OTS`, dan Product Scope OTS/Scanner Opsi X**: sidebar dirampingkan menjadi Dashboard pinned + 5 grup accordion + footer kartu profil interaktif (hapus grup `Akun`, `OTS` pindah ke **Order & Transaksi**, hub bertab `Status & Penugasan` `/status` & `Zoom & Tiket` `/akses-peserta` dengan redirect dari 4 URL lama, `Reset Data` dipisah visual); seluruh label sumber `orderonline` diubah dari `Online` menjadi `Via Iklan` (nilai DB tetap); `/ots`, `/scan-qr`, `/cari-peserta` masuk `PRODUCT_SCOPED_PATHS`, filter produk lokal OTS dihapus saat di dalam `ProductScopeProvider` (kolom Produk tampil saat `Semua Produk`, form terkunci saat 1 produk aktif), dan Scanner Opsi X menyaring pencarian manual per `product_code` serta menolak check-in beda produk (`409 PRODUCT_SCOPE_MISMATCH`). Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **955/955** unit test, build, `docs:index:check`). |
| 2026-12-05 | A104 | **Sinkronisasi manual Order Unmapped & Penggabungan Daftar Pengiklan ke Menu Tim**: tambah `POST /api/orders/unmapped/sync` + tombol manual **"Sinkronisasikan Order"** di **Order Unmapped** dan **Daftar Alias Produk** (scan maks 1.000 order `invalid` 90 hari terhadap Daftar Alias + parser resmi 3 format lalu petakan lewat RPC `batch_remap_orders` `p_save_alias=false`); kartu **Pengiklan** dipindah dari **Konfigurasi Produk** ke Tab 2 halaman **Tim** (`/add-team`) dan form tambah anggota tim untuk role `Advertiser` mendukung pembuatan pengiklan baru inline 1 langkah (`new_advertiser` + compensating rollback jika pembuatan akun gagal). Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **961/961** unit test, build, `docs:index:check`). |
| 2026-12-06 | A105 | **Sidebar full-expanded, tombol ikon pencarian, & profil kanan atas header**: hapus dropdown/accordion sidebar (`collapsible` & `dvflow.sidebar.open`) sehingga seluruh kategori & menu berizin tampil penuh dengan pemisah tegas (`mt-4 border-t border-line pt-4`, label kategori *eyebrow* uppercase, item rata kiri `min-h-9`); `GlobalSearchButton` disederhanakan menjadi tombol ikon kaca pembesar bulat (`title="Cari menu (Ctrl+K)"`); kartu profil footer sidebar dipindah ke `HeaderAccountMenu.tsx` di pojok kanan atas sebelah kanan tombol pencarian dengan sapaan waktu dinamis Title Case memakai `advertisers.salutation` (`Hai Mas Zul, Selamat Siang!`), avatar, dan dropdown `Profil & Ganti Password` + `Logout`. Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **961/961** unit test, build, `docs:index:check`). |
| 2026-12-06 | A106 | **Aturan baku isolasi area QR tiket terhadap mode malam perangkat**: halaman tiket peserta (`/access/:orderId`) kini mendeklarasikan `color-scheme: light dark` + `@media (prefers-color-scheme: dark)` native agar Chrome Android, WhatsApp WebView, Samsung Internet, dan MIUI/HyperOS mematikan *Force Dark* otomatis, sementara **khusus area QR** (`.qr`, `.qr svg`, `.qr-surface`, & atribut `style` di `buildCheckinQrSvg`) dikunci terang permanen (`color-scheme: only light !important`, `forced-color-adjust: none !important`, `isolation: isolate`, bingkai putih + `linear-gradient(#ffffff, #ffffff)`, `filter: none !important`, `mix-blend-mode: normal !important`); `TICKET_QR_ASSET_VERSION` naik ke `qr-4`; Preview Tiket QR & QR Tes Scanner memakai `.qr-surface`; `useQrScanner` memakai `jsQR` `inversionAttempts: 'attemptBoth'` sebagai jaring pengaman. Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **963/963** unit test, build, `docs:index:check`) + `npm run verify:ticket-qr` PASS. |
| 2026-12-06 | A107 | **Product Scope otomatis di halaman Template Follow Up**: `/template-follow-up` dimasukkan ke `PRODUCT_SCOPED_PATHS` (`product-scope.ts`) dan `FollowUpTemplatePage.tsx` dihubungkan ke `useProductScope()` — saat 1 produk aktif terpilih pasca-login, dropdown **Produk** otomatis menampilkan kode & nama produk dalam kondisi terkunci (`disabled`, tidak bisa diklik) dan langsung memuat template produk itu; saat **"Semua Produk"** aktif, dropdown **Produk** kembali aktif untuk memilih produk. Tanpa migrasi (`schema_version` tetap 96). Gate: `typecheck` PASS; `lint` PASS; unit **965/965** PASS (415 api + 180 shared + 3 wa-cron + 367 web, termasuk `follow-up.test.tsx` & `product-scope.test.tsx` **28/28** dan `report-spend-card.test.tsx` **8/8** terisolasi setelah 1 timeout beban CPU paralel); `build` PASS; `docs:index:check` PASS. |
