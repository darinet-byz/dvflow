# STATE — Live Operational Snapshot (`dvflow`)

> **Cara pakai:** File ini hanya mencatat **status operasional terkini** (bukan aturan main).
> Aturan kerja & invariants ada di [`AGENTS.md`](AGENTS.md); keputusan teknis `K1`–`K63` & `O1`–`O10` ada di [`docs/DECISIONS-LOCKED.md`](docs/DECISIONS-LOCKED.md); arsip P0–A101 ada di [`docs/archive/STATE-HISTORY.md`](docs/archive/STATE-HISTORY.md).
> **Saat menyelesaikan task:** cukup baca 25 baris terakhir lalu append 1 baris ringkas di `§5 Log`.

- **Terakhir diperbarui:** 2026-12-06
- **Nama aplikasi:** **dvflow** (`OrderOnline` tetap nama provider, bukan nama aplikasi)
- **Production live:** https://dvflow.pages.dev (GitHub Actions `.github/workflows/deploy.yml` → Cloudflare Pages)
- **Database `public.schema_version()`:** **97** (`20261206160000_dashboard_perf_and_indexes.sql`)
- **Amendemen terakhir:** **A108** (daftar lengkap auto-generated: `docs/AMENDMENTS-INDEX.md`)

---

## 1. Status Ringkas

| Area | Status |
|---|---|
| **Baseline MVP (P0–P10)** | ✅ PASS & live di Cloudflare Pages + Supabase produksi (riwayat detail: `docs/archive/STATE-HISTORY.md`) |
| **Pasca-MVP (`A1`–terbaru, Fitur 2.0, Fitur 3.0 WA Bot, Citta AI, Product Scope)** | ✅ Live sampai `schema_version = 97` (lihat `docs/AMENDMENTS-INDEX.md` & `§5 Log`) |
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

> Log lama (`2026-10-12` s.d. `A101`) diarsipkan di `docs/archive/STATE-HISTORY.md`. Pertahankan maks ~15 entri terbaru di sini; tulis 1 baris ringkas per rilis.

| Tanggal | Fase | Kejadian |
|---|---|---|
| 2026-12-04 | UI | **Grid card pilih produk (`ProductPickerScreen`)**: daftar pilih produk pasca-login & overlay Ganti Produk diubah dari list vertikal menjadi grid card responsif (`ProductPickerGrid.tsx`, maks 3 card/baris kiri-ke-kanan di desktop `md:grid-cols-3`, 2 di `sm`, 1 di HP) dengan card **Semua Produk** selalu di posisi pertama (pojok kiri atas), container diperlebar `max-w-4xl`, dan skeleton loading 3 card. Tanpa migrasi (`schema_version` tetap 96). Gate: typecheck PASS; lint PASS; build PASS; unit `product-scope` + `field-app` **35/35 PASS** (full suite 937/939; 2 fail pre-existing di `ad-calendar.test.tsx` karena assertion hardcoded bulan November 2026). |
| 2026-12-05 | Docs | **Perapihan alur pra-coding & CI-parity gate**: `K1`–`K63` & `O1`–`O10` dipindah lossless ke `docs/DECISIONS-LOCKED.md` (per domain); `STATE.md` dirampingkan; `AGENTS.md` ditambah Reschedule A58, HOP 2.5 Impact Check, & `npm run gate` (`typecheck`+`lint`+`test:quiet`+`build`+`docs:index:check`); `docs/APP-MAP.md` ditambah tabel Blast Radius & `ProductPickerGrid.tsx`; `docs/README.md`, `README.md`, & `.serena/memories/*` disinkronkan. Tanpa ubah kode aplikasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **939/939** unit test, build, `docs:index:check`). |
| 2026-12-05 | A102 | **Perbaikan WA Citta AI (`inbox:0`) + perintah double-slash `//` anti-URL**: menolak `inboxid: 0` dan `timestamp: 0` sebagai kunci dedupe (mencegah racun global `inbox:0` di `wa_ai_inbox`); seluruh perintah beralih ke `//add`, `//delete`, `//ya [N]`, `//batal` dengan anchor awal pesan & batas whitespace agar tidak bentrok URL (`https://...`, `//domain.com`) maupun obrolan biasa; `//ya`/`//batal` tanpa draft pending langsung diabaikan sebelum `wa_ai_inbox`; dukungan field `group` Fonnte, guard perintah kosong, `draftId` pada fallback 60 detik, dan ekstraksi `packages/api/src/ai/webhook.ts` + sinkronisasi UI `AiCittaSection`/`ProductSection`. Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **944/944** unit test, build, `docs:index:check`). |
| 2026-12-05 | A103 | **Sidebar Opsi 2, label `Via Iklan` & `OTS`, dan Product Scope OTS/Scanner Opsi X**: sidebar dirampingkan menjadi Dashboard pinned + 5 grup accordion + footer kartu profil interaktif (hapus grup `Akun`, `OTS` pindah ke **Order & Transaksi**, hub bertab `Status & Penugasan` `/status` & `Zoom & Tiket` `/akses-peserta` dengan redirect dari 4 URL lama, `Reset Data` dipisah visual); seluruh label sumber `orderonline` diubah dari `Online` menjadi `Via Iklan` (nilai DB tetap); `/ots`, `/scan-qr`, `/cari-peserta` masuk `PRODUCT_SCOPED_PATHS`, filter produk lokal OTS dihapus saat di dalam `ProductScopeProvider` (kolom Produk tampil saat `Semua Produk`, form terkunci saat 1 produk aktif), dan Scanner Opsi X menyaring pencarian manual per `product_code` serta menolak check-in beda produk (`409 PRODUCT_SCOPE_MISMATCH`). Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **955/955** unit test, build, `docs:index:check`). |
| 2026-12-05 | A104 | **Sinkronisasi manual Order Unmapped & Penggabungan Daftar Pengiklan ke Menu Tim**: tambah `POST /api/orders/unmapped/sync` + tombol manual **"Sinkronisasikan Order"** di **Order Unmapped** dan **Daftar Alias Produk** (scan maks 1.000 order `invalid` 90 hari terhadap Daftar Alias + parser resmi 3 format lalu petakan lewat RPC `batch_remap_orders` `p_save_alias=false`); kartu **Pengiklan** dipindah dari **Konfigurasi Produk** ke Tab 2 halaman **Tim** (`/add-team`) dan form tambah anggota tim untuk role `Advertiser` mendukung pembuatan pengiklan baru inline 1 langkah (`new_advertiser` + compensating rollback jika pembuatan akun gagal). Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **961/961** unit test, build, `docs:index:check`). |
| 2026-12-06 | A105 | **Sidebar full-expanded, tombol ikon pencarian, & profil kanan atas header**: hapus dropdown/accordion sidebar (`collapsible` & `dvflow.sidebar.open`) sehingga seluruh kategori & menu berizin tampil penuh dengan pemisah tegas (`mt-4 border-t border-line pt-4`, label kategori *eyebrow* uppercase, item rata kiri `min-h-9`); `GlobalSearchButton` disederhanakan menjadi tombol ikon kaca pembesar bulat (`title="Cari menu (Ctrl+K)"`); kartu profil footer sidebar dipindah ke `HeaderAccountMenu.tsx` di pojok kanan atas sebelah kanan tombol pencarian dengan sapaan waktu dinamis Title Case memakai `advertisers.salutation` (`Hai Mas Zul, Selamat Siang!`), avatar, dan dropdown `Profil & Ganti Password` + `Logout`. Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **961/961** unit test, build, `docs:index:check`). |
| 2026-12-06 | A106 | **Aturan baku isolasi area QR tiket terhadap mode malam perangkat**: halaman tiket peserta (`/access/:orderId`) kini mendeklarasikan `color-scheme: light dark` + `@media (prefers-color-scheme: dark)` native agar Chrome Android, WhatsApp WebView, Samsung Internet, dan MIUI/HyperOS mematikan *Force Dark* otomatis, sementara **khusus area QR** (`.qr`, `.qr svg`, `.qr-surface`, & atribut `style` di `buildCheckinQrSvg`) dikunci terang permanen (`color-scheme: only light !important`, `forced-color-adjust: none !important`, `isolation: isolate`, bingkai putih + `linear-gradient(#ffffff, #ffffff)`, `filter: none !important`, `mix-blend-mode: normal !important`); `TICKET_QR_ASSET_VERSION` naik ke `qr-4`; Preview Tiket QR & QR Tes Scanner memakai `.qr-surface`; `useQrScanner` memakai `jsQR` `inversionAttempts: 'attemptBoth'` sebagai jaring pengaman. Tanpa migrasi (`schema_version` tetap 96). Gate: `npm run gate` PASS (typecheck, lint, **963/963** unit test, build, `docs:index:check`) + `npm run verify:ticket-qr` PASS. |
| 2026-12-06 | A107 | **Product Scope otomatis di halaman Template Follow Up**: `/template-follow-up` dimasukkan ke `PRODUCT_SCOPED_PATHS` (`product-scope.ts`) dan `FollowUpTemplatePage.tsx` dihubungkan ke `useProductScope()` — saat 1 produk aktif terpilih pasca-login, dropdown **Produk** otomatis menampilkan kode & nama produk dalam kondisi terkunci (`disabled`, tidak bisa diklik) dan langsung memuat template produk itu; saat **"Semua Produk"** aktif, dropdown **Produk** kembali aktif untuk memilih produk. Tanpa migrasi (`schema_version` tetap 96). Gate: `typecheck` PASS; `lint` PASS; unit **965/965** PASS (415 api + 180 shared + 3 wa-cron + 367 web, termasuk `follow-up.test.tsx` & `product-scope.test.tsx` **28/28** dan `report-spend-card.test.tsx` **8/8** terisolasi setelah 1 timeout beban CPU paralel); `build` PASS; `docs:index:check` PASS. |
| 2026-12-06 | Docs | **Perapihan alur kerja agent (Serena Hybrid), deduplikasi memori, arsip `STATE.md`, & fix flaky timeout test**: ubah aturan Serena ke pola Hybrid (`>200` baris + `find_referencing_symbols` untuk Impact Check; file pendek & ubahan kecil langsung `read_file`/`edit_file`) di `AGENTS.md`, `CLAUDE.md`, `.serena/project.yml`, & `docs/APP-MAP.md`; hapus duplikat `.serena/memories/coding_playbook.md` dan rampingkan `domain_invariants.md`/`testing_and_deploy.md` agar on-demand tanpa mengulang `AGENTS.md`; ganti label hardcoded `A1–A101`/`A105` ke rujukan dinamis `docs/AMENDMENTS-INDEX.md`, perbarui Blast Radius Product Scope (`A103`/`A107`), & tambah banner baseline MVP 1.0 di `docs/00-AI-AGENT-BUILD-CONSTITUTION.md`; arsipkan 15 baris log `A96`–`A101` secara lossless dari `STATE.md` ke `docs/archive/STATE-HISTORY.md`; perbaiki flaky timeout paralel di `apps/web/test/report-spend-card.test.tsx` (`timeout: 15_000` / `10_000`). Tanpa perubahan kode aplikasi/DB (`schema_version` tetap 96). Gate: `npm run gate` PASS 1x jalan (typecheck, lint, **965/965** unit test, build, `docs:index:check`). |
| 2026-12-06 | A108 | **Optimasi performa Dashboard skala 50K+ order (single-pass `dashboard_summary` + 4 indeks komposit + 1 RPC)**: migrasi `20261206160000_dashboard_perf_and_indexes.sql` (`schema_version` 96 → **97**, murni additive) memasang `orders_product_order_date_idx`, `orders_source_order_date_idx`, `orders_product_effective_batch_paid_idx`, dan `attendance_events_order_id_type_idx`, serta menulis ulang `dashboard_summary` menjadi single-pass `SECURITY DEFINER` (cek izin & product scope 1x, dynamic predicate pruning, 1x `LEFT JOIN` agregasi `attendance_events` khusus `Paid`, dan mengembalikan `by_source` `orderonline`/`ots` sekaligus); `DashboardPage.tsx` dipangkas dari 3 panggilan RPC (2 ronde) menjadi **1 RPC tunggal** dan `fetchConfigLists` berbagi cache `products` dengan `fetchProductOptions`; tambah pgTAP `51_dashboard_perf_single_pass.sql`. Produksi: dry-run `REPEATABLE READ` (22/22 paritas 100% identik, speedup 21×–123×) lalu apply (`212 ms`, history tercatat); audit pasca-apply **44/44 tabel & seluruh nominal order/spend 100% identik** (`5.120` order, Gross `366.283.780`, Spend `164.821.660`, 0 baris hilang); live query `Semua Produk` turun **3.150 ms → 46,9 ms** (`MTIX` **1.807 ms → 48,4 ms**); `anon` execute `false`. Gate: `npm run gate` PASS (typecheck, lint, **965/965** unit test, build, `docs:index:check`). |
| 2026-12-07 | A109 | **Report Spend KPI akurat per entry harian + retensi permanen Tiket, Perbandingan, & Performa Analitik**: migrasi `20261207100000_ad_spend_kpi_and_permanent_history.sql` (`schema_version` 97 → **98**) menambah `ad_spend_resumes.session_breakdown` (+ backfill seluruh resume lama), memperbarui `ad_spend_report` agar Card KPI, Tiket Paid per Sesi, dan Perbandingan Pengiklan membaca `ad_spend_report_entries` dari card `berjalan` maupun `selesai` (masa draft 3 bulan) sesuai filter tanggal (menandai Selesai tidak lagi menarik total resume penuh ke filter rentang parsial) dan menerapkan Opsi A untuk resume Final (`card_id IS NULL`: masuk hanya bila tanpa filter tanggal atau rentang tercakup penuh), serta menambah fallback `ad_spend_resumes` pasca purge 3 bulan di `advertiser_performance`, `performance_month_resume`, dan `ad_calendar_publish_date`; `ReportSpendPage.tsx` memperbarui subjudul `Tiket Paid per Sesi`; `supabase/tests/48_ad_spend_cards.sql` ditambah tes regresi lengkap A109. pgTAP lokal (Docker Postgres 17, 98/98 migrasi): `24_ad_spend_reports`, `26_advertiser_performance`, `46_performance_kpi_snapshot`, `48_ad_spend_cards` **PASS** (100% subtest lulus). Produksi: backup `prod-pre-a109` + dry-run (`253 ms`, rollback) + apply (`163 ms`, `schema_version = 98` tercatat); audit pasca-apply **100% identik** (`5.163` order, Gross `369.628.270`, Spend `173.747.783`, `7/7` resume terisi `session_breakdown`, Performa Analitik identik, `anon` execute `false`, 0 baris hilang). Gate: `npm run gate` PASS (typecheck, lint, **965/965** unit test, build, `docs:index:check`). |
