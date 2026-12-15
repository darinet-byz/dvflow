# AMENDMENTS-INDEX — Daftar Isi Cepat `docs/AMENDMENTS.md`

> **Auto-generated** oleh `npm run docs:index` (`scripts/generate-indexes.mjs`). Jangan edit manual.
> **Cara pakai:** Cari ID/topik amendemen di tabel ini, lalu baca **HANYA rentang barisnya** di `docs/AMENDMENTS.md` (jangan baca seluruh 200 KB file).

- **Total entri:** 114 (dari `A1` sampai `A113`, total 2840 baris di `docs/AMENDMENTS.md`)

| ID | Ringkasan | Baris di `docs/AMENDMENTS.md` |
|---|---|---|
| **A1** | Algoritma password: PBKDF2 → bcrypt | L15-L42 |
| **A2** | Kolom kredensial di `users` | L43-L65 |
| **A3** | Claim access JWT: tambah `iss` dan `aud` | L66-L94 |
| **A4** | Objek database tambahan (fungsi) | L95-L122 |
| **A5** | Kolom `*_normalized` dihitung database (generated), bukan ditulis pemanggil | L123-L155 |
| **A6** | `set_updated_at()` dan trigger `updated_at` | L156-L176 |
| **A7** | Semantik merge webhook berulang | L177-L207 |
| **A9** | RPC baca tambahan: `orders_page` | L208-L232 |
| **A8** | Nilai warna badge jenis acara (Seminar / Webinar) | L233-L256 |
| **VA-1** | Pemetaan payload OrderOnline yang sudah TERVERIFIKASI (dan yang belum) | L257-L386 |
| **Blocker (bukan amendemen)** | Blocker (bukan amendemen) | L387-L396 |
| **A10 ? Revisi operasional pengguna, 13 Oktober 2026** | A10 ? Revisi operasional pengguna, 13 Oktober 2026 | L397-L408 |
| **A11 ? Multi-connection OrderOnline API & Webhook (2026-10-13)** | A11 ? Multi-connection OrderOnline API & Webhook (2026-10-13) | L409-L417 |
| **A12** | Scoped Zoom & Seminar Barcode/QR Ticket Configuration, Full CRUD, and Sidebar Placement (2026-10-13) | L418-L437 |
| **A13** | Perbaikan pasca-audit, 14 Oktober 2026 | L438-L456 |
| **A14** | Jenis acara HYBRID, 14 Oktober 2026 | L457-L480 |
| **A15** | Platform Fee, E-payment Fee Tax, dan laporan uang hanya order Paid (15 Oktober 2026) | L481-L509 |
| **A16** | Kode metode bayar OrderOnline dan katalog Konfigurasi Tax (15 Oktober 2026) | L510-L536 |
| **A17** | Pemetaan order dikunci walau alias dihapus (16 Oktober 2026) | L537-L549 |
| **A18** | Kapasitas database, batas list 500 baris, default tanggal 30 hari (16 Oktober 2026) | L550-L571 |
| **A19** | Tiket QR disederhanakan, jumlah tiket, stempel check-in (16 Oktober 2026) | L572-L610 |
| **A20** | Role Advertiser: hanya order hasil iklannya sendiri (16 Oktober 2026) | L611-L636 |
| **A21** | Label role mengikuti Konfigurasi Role (16 Oktober 2026) | L637-L645 |
| **A22** | Status Scanner Stick berdasarkan data yang benar-benar diterima (16 Oktober 2026) | L646-L656 |
| **A23** | Ringkasan Presensi tanpa izin Dashboard + QR Tes Scanner (16 Oktober 2026) | L657-L669 |
| **A24** | Filter tanggal: tanggal order OrderOnline dalam hari WIB (16 Oktober 2026) | L670-L689 |
| **A25** | Jumlah Tiket di Dashboard (16 Oktober 2026) | L690-L696 |
| **A26** | Koreksi jumlah tiket order lama dari nominal: SEKALI JALAN (16 Oktober 2026) | L697-L704 |
| **A27** | Link peserta selalu memakai kode toko (16 Oktober 2026) | L705-L715 |
| **A28** | Bar filter seragam & default "Hari Ini" (17 Oktober 2026) | L716-L724 |
| **A29** | Peserta OTS: bayar di lokasi seminar (17 Oktober 2026) | L725-L759 |
| **A30** | Tampilan Apps Lapangan di HP (17 Oktober 2026) | L760-L787 |
| **A31** | Filter Kota & Batch tidak membedakan huruf besar/kecil (18 Oktober 2026) | L788-L794 |
| **A32** | Batch berbagai panjang & cakupan Zoom/Tiket (18 Oktober 2026) | L795-L811 |
| **A33** | Nol di depan batch diabaikan (18 Oktober 2026) | L812-L835 |
| **A34** | OTS cepat untuk meja registrasi (20 Oktober 2026) | L836-L863 |
| **A35** | Export Meta Conversion Audience (20 Oktober 2026) | L864-L881 |
| **A36** | Role legacy Admin Master & Staff dihapus (22 Oktober 2026) | L882-L898 |
| **A37** | Report Spend Iklan (22 Oktober 2026) | L899-L935 |
| **A38** | Pengelompokan menu sidebar (23 Oktober 2026) | L936-L959 |
| **A39** | Resume Batch: tiket Paid per sesi (24 Oktober 2026) | L960-L989 |
| **A40** | Hapus massal Order Unmapped (24 Oktober 2026) | L990-L1013 |
| **A41** | Retensi presensi kembali 30 hari (24 Oktober 2026) | L1014-L1020 |
| **A42** | Produk webinar: label "Kota / Live Zoom" + halaman tunggu link Zoom (25 Oktober 2026) | L1021-L1044 |
| **A43** | Report Spend Iklan: tiket Paid per sesi × pengiklan (26 Oktober 2026) | L1045-L1065 |
| **A44** | Akun Advertiser: produk dikontrol bersama (26 Oktober 2026) | L1066-L1097 |
| **A45** | Report Spend Iklan: Jumlah Tiket di kartu & kolom Total Tiket (27 Oktober 2026) | L1098-L1117 |
| **A46** | Performa / Analitik + perbandingan pengiklan (27 Oktober 2026) | L1118-L1171 |
| **A47** | Sidebar accordion (27 Oktober 2026) | L1172-L1192 |
| **A48** | Performa / Analitik: scope pengiklan per role (28 Oktober 2026) | L1193-L1229 |
| **A49** | Revisi tampilan tabel, Add Team, dan sidebar (28 Oktober 2026) | L1230-L1259 |
| **A50** | Delegasi Manajemen Tim (28 Oktober 2026) | L1260-L1274 |
| **A51** | Performa / Analitik: tiga grafik soft line (28 Oktober 2026) | L1275-L1287 |
| **A52** | Halaman Status Produk dan Status Pengiklan (28 Oktober 2026) | L1288-L1307 |
| **A53** | Sidebar uppercase (28 Oktober 2026) | L1308-L1315 |
| **A54** | Kebijakan hapus team (28 Oktober 2026) | L1316-L1324 |
| **A55** | Sidebar: inden anak menu accordion (28 Oktober 2026) | L1325-L1338 |
| **A56** | Performa / Analitik: satu grafik utama + grafik per batch/produk (29 Oktober 2026) | L1339-L1365 |
| **A57** | Performa / Analitik: batang semua + batas batch terakhir (29 Oktober 2026) | L1366-L1386 |
| **A58** | Reschedule & Refund (29 Oktober 2026) | L1387-L1424 |
| **A59** | Dashboard: gabung Resume Batch menjadi Data per Sesi (29 Oktober 2026) | L1425-L1450 |
| **A60** | Status Produk: kolom pengiklan memakai nama (29 Oktober 2026) | L1451-L1459 |
| **A61** | Presensi per tiket, check-in rombongan bertahap, tabel 20 baris (29 Oktober 2026) | L1460-L1516 |
| **A62** | Operator check-in, e-tiket bertahap, dan koreksi presensi manual (2 November 2026) | L1517-L1563 |
| **A63** | Revisi operasional: filter tab, sesi 14 hari, QR, Report Spend, OTS, pencarian menu, dan nama pengiklan (4 November 2026) | L1564-L1578 |
| **A64** | Pemisahan sumber Online dan OTS (6 November 2026) | L1579-L1588 |
| **A65** | Advertiser Notes, OTS sebagai menu utama, dan saran batch (6 November 2026) | L1589-L1636 |
| **A66** | WA Admin Bot: pengingat laporan iklan harian (11 November 2026) | L1637-L1665 |
| **A67** | WA Admin Bot level produk, nomor pengiklan, dan retensi 3 hari (12 November 2026) | L1666-L1688 |
| **A68** | Presensi Realtime, tanggal presensi, dan total tiket + OTS (12 November 2026) | L1689-L1711 |
| **A69** | Status koneksi Fonnte dan perbaikan redirect Workers (12 November 2026) | L1712-L1726 |
| **A70** | Placeholder mention memakai nama pengiklan (12 November 2026) | L1727-L1741 |
| **A71** | Nomor HP dihapus dan mention seluruh pengiklan per grup (12 November 2026) | L1742-L1759 |
| **A72** | Audiens per jadwal: semua pengiklan atau hanya yang belum lapor (12 November 2026) | L1760-L1777 |
| **A73** | Drill-down Sisa Tiket pada Presensi Realtime (13 November 2026) | L1778-L1792 |
| **A74** | Status sesi khusus Developer + sesi OTS wajib dipilih (13 November 2026) | L1793-L1812 |
| **A75** | Dua format nama produk + nama produk terkunci (14 November 2026) | L1813-L1861 |
| **A76** | Follow Up Manual via WhatsApp (14 November 2026) | L1862-L1907 |
| **A77** | Koreksi tampilan HP: Order + Follow Up masuk Apps Lapangan (14 November 2026) | L1908-L1937 |
| **A78** | Satu kartu untuk Order & Presensi + Follow Up di Presensi (14 November 2026) | L1938-L1964 |
| **A79** | Notes menjadi Chat Internal + Kalender Event (16 November 2026) | L1965-L2025 |
| **A80** | Kalender Iklan, deadline batch, dan kedisiplinan pengiklan (19 November 2026) | L2026-L2075 |
| **A82** | Citta — DVFLOW AI via grup WhatsApp (19 November 2026) | L2076-L2100 |
| **A83** | KPI Performa global + detail tahun + snapshot bulanan (20 November 2026) | L2101-L2122 |
| **A84** | Kalender Iklan otomatis dari Citta + tanda data belum lengkap (19 November 2026) | L2123-L2145 |
| **A85** | Perapian toolbar KPI Performa + hapus penanda beku (20 November 2026) | L2146-L2161 |
| **A86** | Perbaikan konfirmasi `YA` Citta + tanggal berhari + label Workshop (20 November 2026) | L2162-L2180 |
| **A87** | Card Report Iklan: banyak budget per batch + koreksi hitung dobel (21 November 2026) | L2181-L2204 |
| **A88** | Card Report sebagai template + laporan harian + resume draft 3 bulan + sync penugasan produk (21 November 2026) | L2205-L2233 |
| **A89** | Card Report privat per pengiklan + Tambah Deadline multi-pengiklan (22 November 2026) | L2234-L2254 |
| **A90** | Reminder WA Admin Bot menyebut semua pengiklan produk dengan sapaan (22 November 2026) | L2255-L2274 |
| **A91** | Satu variabel sapaan: `{{advertiser_name}}` (22 November 2026) | L2275-L2294 |
| **A92** | Laporan Selesai: kolom "Ditandai Selesai" + arsip tidak ikut filter tanggal (23 November 2026) | L2295-L2312 |
| **A93** | Edit Deadline Kalender Iklan bisa menandai beberapa pengiklan (23 November 2026) | L2313-L2329 |
| **A94** | Report Spend Iklan: urutan KPI → Tiket per Sesi → Perbandingan Pengiklan → tabel, Card Report jadi popup (23 November 2026) | L2330-L2346 |
| **A95** | Popup Laporan Iklan memakai daftar kartu sendiri, lepas dari filter halaman (23 November 2026) | L2347-L2363 |
| **A96** | Format ketiga nama produk: teks bebas dibaca dari belakang (25 November 2026) | L2364-L2411 |
| **A97** | Product scope global di UI: pilih produk sekali di bar atas (26 November 2026) | L2412-L2471 |
| **A98** | Pilih produk full-screen + switcher di sidebar + pencarian di kanan atas (26 November 2026) | L2472-L2498 |
| **A99** | Menu aktif soft + Laporan Iklan mengikuti produk global (26 November 2026) | L2499-L2523 |
| **A100** | Cache konfigurasi + picker overlay + Dashboard bertahap (26 November 2026) | L2524-L2546 |
| **A101** | Batalkan request lama + saran batch lazy + attendance per halaman (26 November 2026) | L2547-L2567 |
| **A102** | Perbaikan WA Citta AI (`inbox:0`) + pola perintah double-slash `//` anti-URL (5 Desember 2026) | L2568-L2586 |
| **A103** | Penataan Sidebar Opsi 2, Label `Via Iklan` & `OTS`, dan Product Scope OTS/Scanner Opsi X (5 Desember 2026) | L2587-L2612 |
| **A104** | Sinkronisasi Manual Order Unmapped & Penggabungan Daftar Pengiklan ke Menu Tim (5 Desember 2026) | L2613-L2635 |
| **A105** | Sidebar Full-Expanded, Tombol Ikon Pencarian, dan Menu Profil Pojok Kanan Atas (6 Desember 2026) | L2636-L2659 |
| **A106** | Aturan Baku Isolasi Area QR Tiket Terhadap Mode Malam Perangkat (6 Desember 2026) | L2660-L2683 |
| **A107** | Product Scope Otomatis di Halaman Template Follow Up (6 Desember 2026) | L2684-L2702 |
| **A108** | Optimasi Performa Dashboard Skala 50.000+ Order (Single-Pass `dashboard_summary` + Indeks Komposit) | L2703-L2730 |
| **A109** | Report Spend KPI Akurat per Entry Harian + Retensi Permanen Tiket, Perbandingan & Performa Analitik (7 Desember 2026) | L2731-L2754 |
| **A110** | Pusat Integrasi & API (`/integrasi`): Koneksi Scalev + Registry Device Fonnte Fail-Closed (15 Desember 2026) | L2755-L2772 |
| **A111** | Integrasi Scalev Fase 2: Two-Stage Webhook → Master Order Unified "Via Iklan" (15 Desember 2026) | L2773-L2794 |
| **A112** | Fase 3 Integrasi Scalev: Auto-Create Katalog dari Citta AI/Kalender, Dual-Topology, Sinkronisasi On-Demand, & 2 Output (`/produk-scalev`) (2026-12-15) | L2795-L2819 |
| **A113** | Fase 4 Integrasi Fonnte: Otomasi WhatsApp Customer, Webhook Status/Koneksi, & Pusat Follow Up WA (2026-12-15) | L2820-L2840 |
