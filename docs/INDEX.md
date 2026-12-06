# INDEX — Peta Routing Dokumen `dvflow`

> **Jangan membaca banyak dokumen sekaligus.** Gunakan tabel ini untuk membuka **hanya 1 dokumen/bagian spesifik** sesuai kebutuhan task.
>
> **Hierarki Kebenaran:** Aturan di `docs/AMENDMENTS.md` (`A1`–terbaru, lihat `docs/AMENDMENTS-INDEX.md`) **mengikat dan menggantikan** klausul lama yang diamendemen; semua aturan lain yang tidak diamendemen tetap tunduk penuh pada `PRD.md`, `Blueprint.md`, `UI-UX-Design-Guideline`, dan kontrak `00`–`06`.

| Kebutuhan / Topik Task | Buka Ini Dulu (Ringkas) | Rujukan Lengkap (On-Demand Saja) |
|---|---|---|
| **Aturan kerja, SOP, Impact Check, & `npm run gate`** | `AGENTS.md` | `docs/00-AI-AGENT-BUILD-CONSTITUTION.md` |
| **Cari lokasi file UI, API, Shared, RPC, Test & Blast Radius** | **`docs/APP-MAP.md`** | — |
| **Cek keputusan teknis terkunci (`K1`–`K63`) & pertanyaan terbuka (`O1`–`O10`)** | **`docs/DECISIONS-LOCKED.md`** *(grep sub-bab terkait)* | — |
| **Cari definisi tabel / RPC SQL versi terakhir** | **`docs/SCHEMA-CURRENT-INDEX.md`** *(grep nama tabel/RPC)* | `docs/02-DATABASE-SCHEMA-AND-DATA-DICTIONARY.md` |
| **Cek deviasi / fitur pasca-MVP (`A1`–terbaru)** | **`docs/AMENDMENTS-INDEX.md`** *(grep topik)* → baca `Lstart-Lend` | `docs/AMENDMENTS.md` *(200 KB — jangan baca utuh!)* |
| **Status live, blocker aktif, perintah cepat, & 15 log terbaru** | `STATE.md` *(baca tail 25 baris saat append log)* | `docs/archive/STATE-HISTORY.md` *(log lama P0–A101)* |
| **Kontrak route API, error code, response shape** | `packages/api/src/routes.ts` | `docs/03-WORKER-API-CONTRACT.md` |
| **Auth, JWT, RBAC, permission, security boundary** | `AGENTS.md §2` + `docs/DECISIONS-LOCKED.md §1` | `docs/04-RBAC-AUTH-AND-SECURITY.md`, `docs/Fitur-2.0/08-AUDIT-ROLE-PERMISSION-DAN-KONFIGURASI-PRODUK.md` |
| **Payload webhook OrderOnline & Meta CSV** | `AMENDMENTS-INDEX.md` (`VA-1`, `A16`, `A35`) | `docs/Reference-Webhook-*`, `docs/Reference-Meta-Conversion-Audience-Format.md` |
| **Desain UI, warna, komponen, modal vs drawer** | `apps/web/src/ui/index.ts` | `docs/UI-UX-Design-Guideline-OrderOnline-App.md` |
| **Edge cases & acceptance tests** | `docs/APP-MAP.md` (kolom Test Target & §2.5 Blast Radius) | `docs/05-EDGE-CASES-AND-ACCEPTANCE-TESTS.md` |
| **Deploy, env vars, & migrasi produksi** | `.serena/memories/testing_and_deploy.md` | `docs/06-DEPLOYMENT-ENV-AND-BUILD-RUNBOOK.md`, `docs/Fitur-2.0/09-RUNBOOK-MIGRASI-PRODUKSI.md` |
| **Spesifikasi Fitur 2.0 (QR Scanner, Role, Alias)** | `docs/Fitur-2.0/README.md` | `docs/Fitur-2.0/01`–`09` |
| **Spesifikasi Fitur 3.0 (WA Admin Bot / Fonnte)** | `docs/Fitur 3.0 (WA Admin Bot)/README.md` | `docs/Fitur 3.0 (WA Admin Bot)/01`–`07` |
| **Scope produk MVP asli & keputusan awal** | `docs/01-IMPLEMENTATION-DECISIONS.md` | `docs/PRD.md`, `docs/Blueprint.md` |
