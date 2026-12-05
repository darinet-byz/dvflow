# dvflow — AI Agent Pack & Peta Dokumen

Paket dokumen di folder ini adalah sumber kontrak produk, arsitektur, database, API, RBAC, dan runbook deploy `dvflow`.

## Jalur Baca untuk Coding Agent (WAJIB — Jangan Baca Semua Sekaligus)

1. **`AGENTS.md`** *(di root repo)* — aturan kerja universal, *binding invariants*, Impact Check, dan `npm run gate`.
2. **`docs/INDEX.md`** — peta routing 1-halaman untuk membuka **hanya 1 dokumen/bagian spesifik** sesuai topik.
3. **`docs/APP-MAP.md`** — daftar lokasi file UI, API, Shared, DB RPC, Test Target, dan **Peta Blast Radius**.
4. **Indeks cepat (grep-first, jangan baca file induk utuh):**
   - `docs/SCHEMA-CURRENT-INDEX.md` (tabel & RPC versi terakhir dari 96+ migrasi)
   - `docs/AMENDMENTS-INDEX.md` → baca hanya `Lstart-Lend` di `docs/AMENDMENTS.md`
   - `docs/DECISIONS-LOCKED.md` (keputusan teknis terkunci `K1`–`K63` & `O1`–`O10` per domain)

## Daftar Kontrak Lengkap (On-Demand / Onboarding Manusia)

Buka dokumen di bawah ini **hanya bila topik task memerlukannya** (ingat: `AMENDMENTS.md` `A1`–`A101` menggantikan klausul lama yang diamendemen):

1. `PRD.md`
2. `Blueprint.md`
3. `UI-UX-Design-Guideline-OrderOnline-App.md`
3b. `Reference-Webhook-Order-From-Checkout-Form` + `Reference-Webhook-Order-Form-Storefront`
4. `00-AI-AGENT-BUILD-CONSTITUTION.md`
5. `01-IMPLEMENTATION-DECISIONS.md`
6. `02-DATABASE-SCHEMA-AND-DATA-DICTIONARY.md`
7. `03-WORKER-API-CONTRACT.md`
8. `04-RBAC-AUTH-AND-SECURITY.md`
9. `05-EDGE-CASES-AND-ACCEPTANCE-TESTS.md`
10. `06-DEPLOYMENT-ENV-AND-BUILD-RUNBOOK.md`

Referensi format tambahan:
- `Reference-Meta-Conversion-Audience-Format.md` — kontrak CSV **Export Meta (Paid)** (A35).

## Kenapa dokumen ini dibutuhkan
Dokumen sumber sudah sangat lengkap untuk product scope dan UI, tetapi sengaja menyisakan area engineering sebagai "belum ditentukan". Paket ini mengunci area tersebut agar coding agent tidak menebak sendiri.

## Satu dependency eksternal yang masih wajib diambil
**Sample payload webhook OrderOnline nyata.**

Dua sample sudah tersedia di folder ini (`Reference-Webhook-Order-From-Checkout-Form` dan
`Reference-Webhook-Order-Form-Storefront`), tetapi keduanya hanya berstatus `pending` dengan
`payment.method = bank_transfer`. Adapter OrderOnline belum boleh dianggap final sebelum sample
payload `processing`/`complete`/`cancelled` dan minimal satu payment method kedua tersedia — lihat
`VA-1` di `AMENDMENTS.md` untuk daftar yang masih kurang.

## Yang sengaja TIDAK ditambahkan (kecuali diamendemen eksplisit di `AMENDMENTS.md`)
- menu baru di luar spesifikasi/amendemen
- user management page terpisah di luar modul tim/role yang dispesifikasikan
- menu export terpisah (tombol export tabel diatur A10/A35)
- notification center
- audit log UI
- custom report baru di luar spesifikasi
- edit/delete Master Order
- public password reset
- OAuth
- public signup

## Prinsip
Kalau detail sudah ada di dokumen source/contract/amendments, agent ikuti.
Kalau tidak ada, agent stop dan tandai `BLOCKED_BY_REQUIREMENT`.
