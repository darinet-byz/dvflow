# AGENTS.md — Universal AI Coding Agent Operating Rules (`dvflow`)

> **Single Source of Truth** untuk **semua coding agent** (Antigravity, OpenCode, Codex, Claude Code, Copilot, Cursor, dll.).
> Bahasa laporan default: **Bahasa Indonesia** (ringkas, konkret, sebutkan hasil verifikasi & blocker apa adanya).

---

## 1. SOURCE OF TRUTH & KEPATUHAN HULU-KE-HILIR

1. **Hierarki Kebenaran:**
   - `docs/AMENDMENTS.md` (`A1`–terbaru, lihat `docs/AMENDMENTS-INDEX.md`) **mengikat dan menggantikan** klausul dokumen lama yang diamendemen (mis. A1 bcrypt di Postgres, Fitur 2.0 dynamic RBAC + product scope, A58 reschedule/refund, A75/A96 3 format produk, dst.).
   - Semua ketentuan yang **tidak diamendemen** tetap tunduk penuh pada `docs/PRD.md`, `docs/Blueprint.md`, `docs/UI-UX-Design-Guideline-OrderOnline-App.md`, dan kontrak `docs/00`–`docs/06`.
   - Keputusan teknis terkunci (`K1`–`K63`) & pertanyaan yang sengaja belum diputuskan (`O1`–`O10`) disimpan per domain di **`docs/DECISIONS-LOCKED.md`** — jangan diubah tanpa keputusan baru dan jangan mengarang jawaban untuk `O1`–`O10`.
   - Jika kode bertentangan dengan dokumen otoritatif dan tidak tercatat di `AMENDMENTS.md` → **kode yang salah**.
   - Peta routing dokumen lengkap: `docs/INDEX.md`.
2. **Dilarang Mengarang Requirement:** Bila perilaku produk tidak ada di dokumen, **berhenti** dan laporkan `BLOCKED_BY_REQUIREMENT` / `BLOCKED_BY_EXTERNAL_ORDERONLINE_PAYLOAD` / `BLOCKED_BY_ENVIRONMENT`.
3. **Larangan Klaim Production-Ready:** Jangan menyebut sistem *production-ready* selama blocker webhook `VA-1` (sample OrderOnline `processing`/`complete`/`cancelled` + metode bayar kedua) masih terbuka.

---

## 2. BINDING INVARIANTS (NON-NEGOTIABLE)

- **Orders & Leads:** `1 Order ID = 1 Master Order` (selalu UPSERT, tidak pernah INSERT duplikat per retry webhook). 1 unique Order ID = 1 lead. Tidak ada fitur edit/delete Master Order.
- **Status Mapping:** `pending → Pending`, `processing/complete → Paid`, `cancelled → Cancelled` (selalu dari status ORDER, bukan `payment.status`, K23). Status tak dikenal → `422 UNSUPPORTED_ORDER_STATUS` (jangan ditebak). `Refund` hanya ditulis lewat manual refund RPC (`A58`).
- **Reschedule (`A58`):** Reschedule menimpa jadwal efektif (`event_batch`/`event_session`/`event_city`) untuk presensi, tiket, scanner, dan dashboard sesi; **revenue & atribusi iklan tetap di field asli**; webhook OrderOnline **dilarang** menimpa data reschedule.
- **Config & Parser:** Tidak boleh hardcode Product, Advertiser, Event Type, Session, atau Tax rule. Parser memakai **semua baris konfigurasi termasuk nonaktif** (`K8`). 3 format nama produk (`A75`/`A96`) tanpa fuzzy guess; `batch` tetap string (`normalizeBatch`, leading zero tidak signifikan; kode pengiklan tetap 2 digit dengan leading zero). Parse invalid → simpan order + `product_raw` + `product_parse_status = invalid`, tutup akses peserta.
- **Tax:** Flat / percentage (`0.7` = `0.7%`, `gross * fee_value / 100`), exact normalized match, active rule only, **historical snapshot** (ubah rule tidak mengubah order lama). Aritmetika tersimpan dihitung di SQL; TS adalah cermin (`K10`).
- **Attendance & QR:** Row-based di `attendance_events` (dilarang kolom `timestamp_1..10`), retensi 30 hari tanpa menghapus Master Order. Webinar = append per klik (wajib HTTPS destination, 302). Seminar = idempotent per `order_id` (`ALREADY_CHECKED_IN`). QR dibuat **client-side** (`ticket-qr.js` IIFE) & **bukan otorisasi** — server wajib revalidasi operator + order + Paid + Seminar Offline.
- **Arsitektur Baca/Tulis & Security:** Browser membaca langsung ke Supabase via **RLS** (Access JWT hanya di memory, **NEVER `localStorage`**; Refresh cookie `HttpOnly`+`Secure`+`SameSite=Lax`, CSRF same-origin `Origin`). **Semua penulisan** lewat backend (`packages/api` / Pages Functions → port `Db`). Permission & product scope **wajib ditegakkan server-side/RLS**. Jangan bocorkan secret/service key/stack trace/raw SQL ke browser.
- **Query & UI:** Pagination (50/100), filter, search (debounce 300ms, literal escape `%`/`_`/`\`), sort **server-side** (whitelist). Pakai shared components `apps/web/src/ui/` & `apps/web/src/pages/shared/`; modal untuk aksi cepat/konfirmasi, drawer untuk inspeksi detail.
- **Migrasi & Deploy CI:** Migrasi SQL **selalu forward-only** (file baru, dilarang edit migrasi lama) dan **wajib bump `public.schema_version()`**. CI (`scripts/check-schema-version.mjs`) menolak deploy bila DB produksi tertinggal → **terapkan migrasi produksi + backup/dry-run dulu sebelum push ke `main`**.

---

## 3. ALUR KERJA WAJIB — 3-HOP LOOKUP + IMPACT CHECK (HEMAT TOKEN & ANTI-REGRESI)

> **Aturan #1:** Dilarang scan repo membabi-buta, dilarang membaca `PRD.md` / `AMENDMENTS.md` (200 KB) / 96 migrasi SQL secara utuh, dan dilarang `Get-Content`/`cat` berantai.

1. **HOP 1 — Peta Lokasi (`docs/APP-MAP.md`):**
   - Buka/cari modul target di `docs/APP-MAP.md` untuk langsung mendapat exact path UI, API handler, Shared helper, DB Tabel/RPC, dan file Test Target.
2. **HOP 2 — Baca Presisi per Layer:**
   - **TS / TSX (Web, API, Shared — Serena Hybrid):** Untuk file **>200 baris**, pakai **Serena** (`get_symbols_overview` → `find_symbol(symbol, include_body=True)`) — **dilarang full-read file >200 baris** tanpa alasan kuat. Untuk file pendek (**≤200 baris**), file test, atau file non-TS (SQL/CSS/Markdown), langsung gunakan `read_file` tanpa overhead aktivasi Serena.
   - **SQL / RPC / Database:** Grep nama tabel/RPC di **`docs/SCHEMA-CURRENT-INDEX.md`** (jangan baca penuh 189 baris bila hanya mencari 1 objek) → langsung lompat ke **1 file migrasi TERAKHIR + exact line range**.
   - **Kontrak / Amendemen / Keputusan Lama:** Grep topik di **`docs/AMENDMENTS-INDEX.md`** → baca **HANYA rentang `Lstart-Lend`** di `docs/AMENDMENTS.md`. Bila menyentuh area sensitif, grep 1 sub-bab terkait di **`docs/DECISIONS-LOCKED.md`**.
3. **HOP 2.5 — Mandatory Impact Check (WAJIB Sebelum Mengedit Kode Bersama):**
   - Cek tabel **`§2.5 Peta Blast Radius (Shared Hotspots)`** di `docs/APP-MAP.md`.
   - Jika mengubah signature, tipe, props, komponen `ui/`, hook shared, RPC, atau helper `packages/shared/src/domain/*` → **WAJIB** jalankan **`find_referencing_symbols` (Serena)** atau 1 grep lintas workspace (`packages/shared`, `packages/api`, `apps/web`, `supabase`) untuk melihat **semua pemanggil, pasangan TS↔SQL, dan file test terdampak** sebelum menyunting.
   - Pastikan RBAC (`assertPermission` + `assertProductAccess` + RLS) dan Global Product Scope tidak ikut rusak di halaman/endpoint lain.
4. **HOP 3 — Edit Bedah & Verifikasi CI-Parity:**
   - Gunakan **minimal diff (`edit_file`)** sebagai default untuk ubahan kecil; pakai `replace_symbol_body` (Serena) hanya bila mengganti seluruh isi simbol pendek secara utuh (hindari `replace_symbol_body` pada komponen React/handler panjang karena boros output token). **Dilarang re-read file** untuk konfirmasi setelah edit sukses.
   - **Tier 1 (saat iterasi):** jalankan file test target + test hotspot terdampak (`npx vitest run <file1> <file2> --reporter=dot`). Dilarang run `build` / full `npm test` sebelum seluruh edit selesai.
   - **Tier 2 (Pre-Commit Final Gate — 100% selaras `.github/workflows/deploy.yml`, jalankan 1x sebelum selesai/commit):**
     ```bash
     npm run gate
     # menjalankan: npm run typecheck && npm run lint && npm run test:quiet && npm run build && npm run docs:index:check
     ```
   - **Gate Tambahan Wajib Sesuai Area yang Disentuh:**
     - Ubah tiket/QR (`apps/web/src/ticket/`, `checkin-qr.ts`) → `npm run verify:ticket-qr`.
     - Ubah `functions/` atau `apps/web/public/_headers` → `npm run smoke:local`.
     - Tambah migrasi SQL / amendemen `Axx` → jalankan **`npm run docs:index`** sebelum `npm run gate`, plus bump `public.schema_version()` & apply ke produksi dulu sebelum push ke `main`.

---

## 4. PLAYBOOK EKSEKUSI (REVISI vs FITUR BARU vs INVESTIGASI BESAR)

### Playbook A — Revisi / Perbaikan Bug (Target: 8–20 turn, context <40K)
1. Cari modul di `docs/APP-MAP.md` → temukan file, blast radius, & test target.
2. Lacak gejala secara presisi (Serena `get_symbols_overview` → `find_symbol` untuk file TS/TSX >200 baris; `read_file` langsung untuk file ≤200 baris/test) dan/atau grep `docs/SCHEMA-CURRENT-INDEX.md` + `docs/DECISIONS-LOCKED.md` (sub-bab terkait saja).
3. Jalankan **Impact Check** (`find_referencing_symbols` bila menyentuh simbol bersama) lalu tulis mini-plan (5–10 baris: akar masalah, file+simbol, dampak lintas modul/RBAC, test target).
4. Edit bedah → Tier 1 test → **`npm run gate`** 1x → append 1 baris ringkas di `STATE.md` (baca 25 baris terakhir saja).

### Playbook B — Fitur Baru (Additive-First, Anti-Bongkar Code Raksasa)
1. Baca `.serena/memories/project_architecture.md` + `docs/APP-MAP.md` (pilih **1 modul eksisting paling mirip** sebagai pola + cek Blast Radius) + baris `schema_version` di `docs/SCHEMA-CURRENT-INDEX.md`.
2. Susun plan 4 fase: **(1) Migrasi SQL + 1 file pgTAP → (2) Shared/API + unit test → (3) Web UI + render test → (4) `npm run docs:index` + `npm run gate` + update 1 baris `docs/APP-MAP.md` & `STATE.md`**.
3. **Aturan Modular (Anti-Monolitik):** Tambah file baru terisolasi per domain (`packages/shared/src/domain/<fitur>.ts`, `packages/api/src/<fitur>/handlers.ts`, `apps/web/src/pages/<fitur>/`). Jika menyentuh file >400 baris (mis. `ReportSpendPage.tsx`, `PerformancePage.tsx`, `ai/handlers.ts`), **ekstrak sub-komponen/helper baru ke file terpisah** — jangan memperbesar file monolitik atau membongkar modul lain.
4. **Pecah Sesi per Fase:** Setelah DB+API lulus, wajib `/compact` atau buka chat baru sebelum masuk fase UI.

### Playbook C — Investigasi Besar / Deep Debugging Lintas Layer
Jika bug kompleks butuh bukti luas, **kumpulkan bukti selengkap mungkin, tetapi JANGAN menyeret ratusan KB raw output ke turn coding berikutnya**:
1. **Scripted Aggregation:** Gunakan 1 skrip read-only Node/Python untuk mengumpulkan & meringkas bukti lintas banyak file/migrasi/log menjadi 1 tabel padat (<4 KB) dalam 1 turn.
2. **Subagent Isolation:** Jika agent mendukung subagent (`research`/`Agent`/`task`), delegasikan pengumpulan bukti berat agar hanya ringkasan ~1–2 KB masuk konteks utama.
3. **Distill-to-File:** Tulis bukti terverifikasi (exact file+line, error nyata, hipotesis terbukti/gugur, plan) ke 1 file sementara (~2–3 KB di `.local-backups/` atau memori Serena).
4. **Two-Stage Split:** Setelah Fase 1 (Investigasi & Plan) disetujui, **wajib `/compact` atau buka sesi baru** dengan membawa ringkasan 2–3 KB tersebut untuk Fase 2 (Eksekusi).

---

## 5. HARD GUARDRAILS ANTI-LEDAKAN TOKEN

- **Parallel Batching:** Gabungkan semua lookup independen dalam 1 turn paralel.
- **No Redundant Reads / No Shell Dumps:** Dilarang baca ulang file yang sudah ada di konteks; dilarang `cat`/`Get-Content` berantai; jaga output shell <4 KB.
- **2-Strike Stop:** Jika error/test yang sama gagal **2x berturut-turut**, **berhenti** dan analisis akar masalah (atau lapor ke user) — dilarang *trial-and-error* berulang.
- **Hard Session Cap:** Saat sesi mendekati **~25–30 turn** atau **~70K–80K token**, wajib sarankan `/compact` atau lanjut di sesi baru dengan ringkasan 5–10 baris.
- **Maintenance Indeks:** Setiap menambah migrasi SQL atau amendemen `Axx`, wajib jalankan `npm run docs:index` (diverifikasi otomatis oleh `npm run gate`).
