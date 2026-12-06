# APP-MAP — Daftar Isi Aplikasi `dvflow`

> **Titik cek #1 sebelum debug, revisi, atau menambah fitur baru.**
> Temukan baris modul/menu yang dimaksud di bawah ini untuk langsung mengetahui lokasi **UI**, **API Handler**, **Shared Logic**, **DB Tabel/RPC**, dan **File Test Target** tanpa scan repo.
>
> - Untuk cek kode TS/TSX: buka file target lewat **Serena** (`get_symbols_overview` → `find_symbol`).
> - Untuk cek definisi tabel/RPC SQL terkini: lihat **`docs/SCHEMA-CURRENT-INDEX.md`** (langsung ke 1 migrasi terakhir + line range).
> - Untuk cek amendemen aturan (`A1`–`A101`): lihat **`docs/AMENDMENTS-INDEX.md`**.

---

## 1. Struktur Monorepo & Entrypoint Inti

| Layer | Folder / File | Peran |
|---|---|---|
| **Web Admin + Field App** | `apps/web/src/App.tsx`, `apps/web/src/styles.css` | Router utama React + Tailwind, guard auth & product scope |
| **Layout & Shell** | `apps/web/src/layout/AppShell.tsx`, `FieldAppShell.tsx`, `Sidebar.tsx`, `HeaderAccountMenu.tsx`, `navigation.ts`, `ProductScope.tsx`, `ProductPickerGrid.tsx`, `GlobalSearch.tsx`, `PageHeader.tsx` | Shell desktop, shell HP lapangan, menu full-expanded, menu profil header, global product picker & grid, global search |
| **UI Primitives (Shared)** | `apps/web/src/ui/index.ts` (`Badge`, `Button`, `Card`, `Combobox`, `ComparisonChart`, `ExportButton`, `Feedback`, `Field`, `Filters`, `Overlay`, `Pagination`, `SuggestInput`, `Table`, `Toast`, `TrendChart`) | Komponen desain bersama — wajib dipakai ulang, jangan styling terpisah |
| **Filter & Data Lib Web** | `apps/web/src/pages/shared/` (`StandardFilterBar.tsx`, `FilterControls.tsx`, `DateRangeField.tsx`, `MobileOrderCards.tsx`, `useFilterState.ts`) & `apps/web/src/lib/` (`queries.ts`, `supabase-rest.ts`, `api.ts`, `filters.ts`, `session.ts`, `product-scope.ts`, `config-cache.ts`, `useAsyncData.ts`, `useConfigLists.ts`, `export.ts`, `meta-conversion.ts`) | Baca data via Supabase RLS (`queries.ts`), tulis via Backend API (`api.ts`), cache config & pembatalan request |
| **Backend API Core** | `packages/api/src/routes.ts`, `router.ts`, `index.ts`, `env.ts`, `permissions.ts`, `users.ts`, `db/postgrest.ts`, `db/types.ts`, `http/` | Tabel route datar, port `Db`, enforcement RBAC & product scope, cookie/CSRF/error mapping |
| **Cloudflare Pages Functions** | `functions/api/[[path]].ts`, `functions/access/[[path]].ts`, `functions/checkin/[orderId].ts`, `functions/_lib/handler.ts` | Adapter produksi same-origin ke `packages/api` |
| **Shared Pure Domain** | `packages/shared/src/domain/` (`product-parser.ts`, `product-name.ts`, `tax.ts`, `status.ts`, `attendance.ts`, `checkin-qr.ts`, `config-code.ts`, `payment-identifier.ts`, `payment-channels.ts`, `follow-up.ts`, `wa-reminder.ts`, `validate.ts`, `constants.ts`, `text.ts`) | Aturan bisnis murni (TS + unit test) cermin dari logika SQL |
| **WA Cron Worker** | `apps/wa-cron/src/index.ts` | Worker terpisah untuk trigger cron pengingat WA Admin Bot (Fitur 3.0) |
| **Halaman Tiket Peserta** | `packages/api/src/participant/handlers.ts`, `pages.ts` & `apps/web/src/ticket/entry.ts`, `qr.ts`, `watch.ts` | SSR HTML minimal + skrip IIFE QR client-side (`dist/assets/ticket-qr.js`) |

---

## 2. Peta Fitur & Menu (Hulu ke Hilir)

### A. Auth, Session, Product Scope & Shell
| Fitur / Menu | Frontend UI & Lib | API Handler (`packages/api/src/`) | Shared / DB Tabel & RPC Utama | Test Target (Tier 1) |
|---|---|---|---|---|
| **Login / Logout / Session JWT** | `apps/web/src/pages/LoginPage.tsx`, `LogoutPage.tsx`, `apps/web/src/lib/session.ts`, `useSession.ts` | `auth/handlers.ts`, `auth/jwt.ts`, `auth/session-token.ts` | `users`, `app_sessions`, RPC `verify_login`, `change_password` | `packages/api/test/auth.test.ts`, `jwt.test.ts`, `apps/web/test/session.test.ts`, `require-auth.test.tsx` |
| **Global Product Scope & Switcher** | `apps/web/src/layout/ProductScope.tsx`, `ProductPickerGrid.tsx`, `apps/web/src/lib/product-scope.ts` | — | `user_product_access` | `apps/web/test/product-scope.test.tsx`, `apps/web/test/field-app.test.tsx` |
| **Sidebar, Global Search & Field App HP** | `apps/web/src/layout/Sidebar.tsx`, `HeaderAccountMenu.tsx`, `navigation.ts`, `GlobalSearch.tsx`, `FieldAppShell.tsx`, `apps/web/src/pages/field/CariPesertaPage.tsx`, `FieldOtsPage.tsx`, `apps/web/src/lib/field-app.ts` | — | `app_roles` (`field_app_enabled`) | `apps/web/test/navigation.test.ts`, `sidebar-accordion.test.tsx`, `global-search.test.tsx`, `field-app.test.tsx`, `role-field-app.test.tsx` |

### B. Operasional & Acara
| Fitur / Menu | Frontend UI & Lib | API Handler (`packages/api/src/`) | Shared / DB Tabel & RPC Utama | Test Target (Tier 1) |
|---|---|---|---|---|
| **Dashboard (`/`)** | `apps/web/src/pages/dashboard/DashboardPage.tsx`, `SessionSummaryCard.tsx`, `apps/web/src/lib/queries.ts` | *(Baca langsung via RLS)* | RPC `dashboard_summary`, `dashboard_session_summary` | `apps/web/test/dashboard-defer.test.tsx`, `dashboard-finance.test.tsx`, `dashboard-session.test.tsx`, `supabase/tests/32_dashboard_session_summary.sql` |
| **OTS (`/ots` & Drawer)** | `apps/web/src/pages/ots/OtsPage.tsx`, `OtsReportPanel.tsx`, `apps/web/src/pages/scanner/OtsDrawer.tsx`, `apps/web/src/pages/field/FieldOtsPage.tsx` | `ots/handlers.ts` | `orders`, RPC `save_ots_registration`, `ots_list`, `ots_events`, `ots_duplicates`, `ots_finance_report` | `packages/api/test/ots.test.ts`, `apps/web/test/ots-drawer.test.tsx`, `supabase/tests/19_ots.sql`, `36_ots_source_separation.sql` |
| **Scan QR (`/scan-qr`)** | `apps/web/src/pages/scanner/ScanQrPage.tsx`, `useQrScanner.ts`, `useScannerStick.ts`, `camera-permission.ts`, `scan-feedback.ts` | `scanner/handlers.ts`, `participant/handlers.ts` | `packages/shared/src/domain/checkin-qr.ts`, `attendance_events`, RPC `checkin_seminar` | `packages/api/test/scanner.test.ts`, `participant.test.ts`, `apps/web/test/scanner-stick.test.tsx`, `scan-feedback.test.ts`, `camera-permission.test.ts`, `supabase/tests/03_seminar_checkin.sql` |
| **Presensi Acara (`/presensi`)** | `apps/web/src/pages/presensi/PresensiPage.tsx`, `PresensiDetailDrawer.tsx` | `presensi/handlers.ts` (koreksi manual & reset) | `packages/shared/src/domain/attendance.ts`, `attendance_events`, RPC `presensi_page`, `export_presensi_page`, `presensi_summary` | `packages/api/test/presensi.test.ts`, `apps/web/test/presensi-realtime.test.tsx`, `presensi-koreksi.test.tsx`, `supabase/tests/33_presensi_tiket_dan_checkin_bertahap.sql`, `38_presensi_realtime.sql` |
| **Kalender Event & Iklan (`/kalender`)** | `apps/web/src/pages/calendar/CalendarPage.tsx`, `EventCalendarPage.tsx`, `AdCalendarTab.tsx`, `apps/web/src/lib/event-calendar.ts`, `ad-calendar.ts` | `event-calendar/handlers.ts`, `ad-calendar/handlers.ts` | `event_calendar`, `ad_calendar`, RPC `ad_calendar_page` | `packages/api/test/event-calendar.test.ts`, `ad-calendar.test.ts`, `apps/web/test/event-calendar.test.tsx`, `ad-calendar.test.tsx`, `supabase/tests/43_event_calendar.sql`, `44_ad_calendar.sql`, `47_ad_calendar_auto.sql` |

### C. Order, Lifecycle & Webhook
| Fitur / Menu | Frontend UI & Lib | API Handler (`packages/api/src/`) | Shared / DB Tabel & RPC Utama | Test Target (Tier 1) |
|---|---|---|---|---|
| **Order (`/order`)** | `apps/web/src/pages/order/OrderPage.tsx`, `OrderDetailDrawer.tsx`, `OrderLifecycleActions.tsx`, `apps/web/src/lib/queries.ts`, `meta-conversion.ts` | `orders/handlers.ts` (reschedule/refund) | `orders`, `order_reschedules`, `order_refunds`, RPC `orders_page`, `export_orders_page`, `reschedule_order`, `refund_order`, `cancel_refund` | `packages/api/test/orders.test.ts`, `apps/web/test/order-mobile.test.tsx`, `meta-conversion.test.ts`, `render.test.tsx`, `supabase/tests/06_orders_page.sql`, `31_reschedule_refund.sql` |
| **Order Refund (`/order-refund`)** | `apps/web/src/pages/refund/OrderRefundPage.tsx` | `orders/handlers.ts` | `order_refunds`, RPC `orders_page` | `packages/api/test/orders.test.ts`, `supabase/tests/31_reschedule_refund.sql` |
| **Order Unmapped (`/order-unmapped`)** | `apps/web/src/pages/order/OrderUnmappedPage.tsx`, `apps/web/src/lib/unmapped-sync.ts` | `aliases/handlers.ts` (`syncUnmappedOrders`) | `product_aliases`, RPC `batch_remap_orders`, `delete_unmapped_orders` | `packages/api/test/aliases-and-multiconnection.test.ts`, `delete-unmapped.test.ts`, `apps/web/test/order-unmapped.test.tsx`, `supabase/tests/26_delete_unmapped_orders.sql` |
| **Follow Up WA (Modal + `/template-follow-up`)** | `apps/web/src/pages/order/FollowUpModal.tsx`, `apps/web/src/pages/follow-up/FollowUpTemplatePage.tsx`, `apps/web/src/lib/follow-up.ts`, `useFollowUpActions.ts` | `follow-up/handlers.ts` | `packages/shared/src/domain/follow-up.ts`, `follow_up_templates`, `order_follow_ups` | `packages/api/test/follow-up.test.ts`, `packages/shared/test/follow-up.test.ts`, `apps/web/test/follow-up.test.tsx`, `supabase/tests/41_follow_up.sql` |
| **Webhook OrderOnline & Tiket Peserta** | `apps/web/src/ticket/entry.ts`, `qr.ts`, `watch.ts` | `webhooks/handlers.ts`, `webhooks/adapter.ts`, `participant/handlers.ts`, `pages.ts` | `packages/shared/src/domain/product-parser.ts`, `status.ts`, `tax.ts`, `orders`, `webhook_logs`, RPC `upsert_order_webhook` | `packages/api/test/webhook-adapter.test.ts`, `webhook-handler.test.ts`, `participant.test.ts`, `packages/shared/test/product-parser.test.ts`, `apps/web/test/qr.test.ts`, `supabase/tests/02_webhook_upsert.sql` |

### D. Status, Laporan & Pajak
| Fitur / Menu | Frontend UI & Lib | API Handler (`packages/api/src/`) | Shared / DB Tabel & RPC Utama | Test Target (Tier 1) |
|---|---|---|---|---|
| **Status & Penugasan (`/status`; redirect `/status-produk`, `/status-advertiser`)** | `apps/web/src/pages/status/StatusHubPage.tsx`, `ProductStatusPage.tsx`, `AdvertiserStatusPage.tsx`, `StatusShared.tsx` | *(Baca via RLS; mutasi lewat `internal-users/handlers.ts`)* | `products`, `advertisers`, `user_product_access` | `apps/web/test/status-pages.test.tsx`, `nav-hub-ots-scope.test.tsx`, `supabase/tests/28_team_manage_status.sql`, `49_product_assignment_sync.sql` |
| **Report Spend Iklan (`/report-spend`)** | `apps/web/src/pages/report-spend/ReportSpendPage.tsx` *(monolitik 1.296 baris — ekstrak sub-komponen baru bila menambah fitur!)* | `ad-spend/handlers.ts` | `ad_spend_cards`, `ad_spend_reports`, `ad_spend_report_entries`, `ad_spend_resumes`, RPC `ad_spend_report`, `ad_spend_cards_list`, `save_ad_spend_card` | `packages/api/test/ad-spend.test.ts`, `apps/web/test/report-spend.test.tsx`, `report-spend-card.test.tsx`, `supabase/tests/24_ad_spend_reports.sql`, `48_ad_spend_cards.sql`, `49_ad_spend_cards_list.sql` |
| **Performa / Analitik (`/performa`)** | `apps/web/src/pages/performance/PerformancePage.tsx` *(monolitik 1.127 baris)*, `apps/web/src/lib/performance.ts` | `performance/handlers.ts` | `performance_kpi_targets`, `performance_monthly`, `performance_frozen_months`, RPC `advertiser_performance`, `performance_freeze` | `packages/api/test/performance-kpi.test.ts`, `apps/web/test/performance.test.tsx`, `supabase/tests/26_advertiser_performance.sql`, `46_performance_kpi_snapshot.sql` |
| **Report Tax (`/report-tax`) & Konfigurasi Tax (`/konfigurasi-tax`)** | `apps/web/src/pages/report-tax/ReportTaxPage.tsx`, `apps/web/src/pages/config/KonfigurasiTaxPage.tsx` | `config/handlers.ts` (`platform-fee`, `payment_fee_rules`) | `packages/shared/src/domain/tax.ts`, `payment-identifier.ts`, `payment_fee_rules`, RPC `tax_report` | `packages/api/test/platform-fee.test.ts`, `packages/shared/test/tax.test.ts`, `apps/web/test/konfigurasi-tax.test.tsx`, `supabase/tests/04_tax_snapshot.sql`, `10_platform_fee.sql` |

### E. Konfigurasi Produk, Acara, Sistem, WA Bot & AI
| Fitur / Menu | Frontend UI & Lib | API Handler (`packages/api/src/`) | Shared / DB Tabel & RPC Utama | Test Target (Tier 1) |
|---|---|---|---|---|
| **Konfigurasi Produk & Alias (`/konfigurasi-produk`)** | `apps/web/src/pages/config/KonfigurasiProdukPage.tsx`, `ConfigSection.tsx`, `ProductAliasSection.tsx`, `specs.tsx` | `config/handlers.ts`, `config/resources.ts`, `aliases/handlers.ts` | `packages/shared/src/domain/config-code.ts`, `products`, `advertisers`, `event_types`, `sessions_config`, `product_aliases` | `packages/api/test/config.test.ts`, `apps/web/test/config-session-toggle.test.tsx`, `render-p9.test.tsx`, `supabase/tests/39_session_active_dev_toggle.sql` |
| **Product Name Generator (`/generator`)** | `apps/web/src/pages/generator/GeneratorPage.tsx` | *(Client-side dari konfigurasi aktif)* | `packages/shared/src/domain/product-name.ts`, `product-parser.ts`, RPC `master_detailed_parts`, `master_tail_parts` | `packages/shared/test/product-name.test.ts`, `product-parser.test.ts`, `apps/web/test/render-p9.test.tsx`, `supabase/tests/40_dual_product_name_format.sql`, `50_tail_product_name_format.sql` |
| **Zoom & Tiket (`/akses-peserta`; redirect `/konfigurasi-zoom`, `/konfigurasi-tiket`)** | `apps/web/src/pages/config/AccessConfigHubPage.tsx`, `ZoomPage.tsx`, `TicketConfigPage.tsx`, `ParticipantLinkTemplates.tsx` | `webinar/handlers.ts` | `app_settings`, `webinar_destinations` / `seminar_tickets` | `packages/api/test/team-webinar.test.ts`, `store-links.test.ts`, `apps/web/test/team-zoom.test.tsx`, `nav-hub-ots-scope.test.tsx` |
| **Tim, Daftar Pengiklan & Konfigurasi Role (`/add-team`, `/konfigurasi-role`)** | `apps/web/src/pages/team/TeamPage.tsx`, `TeamAdvertiserFields.tsx`, `apps/web/src/pages/config/RoleConfigPage.tsx`, `apps/web/src/lib/roles.ts` | `internal-users/handlers.ts`, `config/handlers.ts` (`createAdvertiserMaster`), `roles/handlers.ts`, `permissions.ts` | `users`, `advertisers`, `app_roles`, `role_permissions`, `permissions`, `user_product_access`, RPC `admin_create_user` | `packages/api/test/roles.test.ts`, `rbac.test.ts`, `permission-enforcement.test.ts`, `team-manage.test.ts`, `apps/web/test/role-config.test.tsx`, `team-manage.test.tsx`, `supabase/tests/07_permission_enforcement.sql` |
| **API & Webhook (`/integrasi`)** | `apps/web/src/pages/config/IntegrationsPage.tsx` | `integrations/handlers.ts`, `integrations/crypto.ts` | `orderonline_connections` | `packages/api/test/integrations.test.ts`, `apps/web/test/integrations.test.tsx` |
| **WA Admin Bot (`/wa-bot`) + Cron** | `apps/web/src/pages/wa-bot/WaBotPage.tsx`, `ConnectionSection.tsx`, `ProductSection.tsx`, `TemplateSection.tsx`, `ScheduleSection.tsx`, `LogSection.tsx`, `types.ts` | `wa-bot/handlers.ts`, `wa-bot/fonnte.ts`, `apps/wa-cron/src/index.ts` | `packages/shared/src/domain/wa-reminder.ts`, `wa_bot_settings`, `wa_product_groups`, `wa_reminder_templates`, `wa_reminder_schedules`, `wa_reminder_logs`, RPC `wa_reminder_claim`, `wa_reminder_preview`, `wa_render_reminder` | `packages/api/test/wa-bot.test.ts`, `packages/shared/test/wa-reminder.test.ts`, `apps/web/test/wa-bot.test.tsx`, `supabase/tests/37_wa_admin_bot.sql` |
| **Citta AI (Tab di `/wa-bot`)** | `apps/web/src/pages/wa-bot/AiCittaSection.tsx` | `ai/handlers.ts`, `ai/webhook.ts`, `ai/deepseek.ts`, `ai/parser.ts` | `ai_settings`, `ai_drafts`, `ai_runs`, `wa_ai_inbox`, RPC `ai_confirm_draft` | `packages/api/test/ai-citta.test.ts`, `apps/web/test/wa-bot.test.tsx`, `supabase/tests/45_citta_ai.sql` |
| **Chat Internal (Floating Panel)** | `apps/web/src/pages/chat/ChatWorkspace.tsx`, `apps/web/src/lib/chat.ts` | `chat/handlers.ts` | `chat_threads`, `chat_messages` | `packages/api/test/chat.test.ts`, `apps/web/test/chat.test.tsx`, `supabase/tests/42_chat.sql` |
| **Reset Data (`/reset-data`) & Profil (`/profil`)** | `apps/web/src/pages/developer/ResetDataPage.tsx`, `apps/web/src/pages/profile/ProfilePage.tsx` | `developer/handlers.ts`, `profile/handlers.ts` | RPC `developer_reset_data`, `purge_expired_unmapped_orders` | `packages/api/test/developer-reset.test.ts`, `apps/web/test/reset-data.test.tsx` |

---

## 2.5 Peta Blast Radius (Shared Hotspots — Wajib Impact Check)

> **Sebelum mengedit salah satu area di bawah**, jalankan `find_referencing_symbols` (Serena) atau 1 grep lintas workspace + cek sub-bab terkait di `docs/DECISIONS-LOCKED.md`, lalu sertakan test wajib di kolom kanan pada Tier 1 test.

| Area Shared / Hotspot | File Kunci | Dampak Lintas Modul (Wajib Cek!) | Test Wajib Ikut Dijalankan |
|---|---|---|---|
| **Parser & Nama Produk (3 format)** | `packages/shared/src/domain/product-parser.ts`, `product-name.ts` | Paritas wajib dengan SQL (`master_tail_parts`, `master_setting_parts`, `upsert_order_webhook`) + Generator + Webhook + Alias remap (`K8`, `K9`, `K54`, `A75`, `A96`) | `packages/shared/test/product-parser.test.ts`, `product-name.test.ts`, `packages/api/test/webhook-handler.test.ts`, `apps/web/test/render-p9.test.tsx` |
| **Tax & Status Mapping** | `packages/shared/src/domain/tax.ts`, `status.ts`, `payment-identifier.ts` | Paritas wajib dengan SQL tax snapshot (`K10`) & status ORDER (`K23`, `422` unknown) + Report Tax + Konfigurasi Tax + Webhook | `packages/shared/test/tax.test.ts`, `packages/api/test/platform-fee.test.ts`, `packages/api/test/webhook-handler.test.ts` |
| **Global Product Scope & Config Cache** | `ProductScope.tsx`, `ProductPickerGrid.tsx`, `product-scope.ts`, `config-cache.ts`, `useConfigLists.ts` | Dipakai 8+ halaman data + `FieldAppShell` + `ReportSpend` popup + invalidasi cache saat login/logout/mutasi config (`A97`–`A100`) | `apps/web/test/product-scope.test.tsx`, `apps/web/test/field-app.test.tsx`, `apps/web/test/report-spend-card.test.tsx` |
| **Filter Bersama & AbortController** | `StandardFilterBar.tsx`, `useFilterState.ts`, `useAsyncData.ts`, `queries.ts` | Dipakai Dashboard, Order, Refund, Presensi, Report Tax, Report Spend, Performa; perubahan argumen/signal/RPC berdampak luas (`K43`–`K46`, `A101`) | `apps/web/test/render.test.tsx`, `apps/web/test/dashboard-defer.test.tsx`, `apps/web/test/presensi-realtime.test.tsx` |
| **Auth, RBAC & Product Access** | `packages/api/src/permissions.ts`, `routes.ts`, `auth/*`, `apps/web/src/lib/session.ts` | Enforcement server-side + RLS (`K19`–`K21`, `K32`, `K40`) + sidebar (`navigation.ts`) + Field App | `packages/api/test/rbac.test.ts`, `permission-enforcement.test.ts`, `roles.test.ts`, `auth.test.ts`, `apps/web/test/session.test.ts` |
| **UI Primitives** | `apps/web/src/ui/*` | Dipakai seluruh halaman admin & field app; ubah props/layout cek kontrak tampilan (`K48`, `K52`) | `apps/web/test/render.test.tsx`, `apps/web/test/render-p9.test.tsx` |
| **Pages Functions, Tiket & Headers** | `functions/**`, `apps/web/public/_headers`, `apps/web/src/ticket/*` | Rute non-`/api` wajib berkas Function sendiri (`K56`); CSP tiket ketat (`K33`, `K57`); QR IIFE (`ticket-qr.js`, `K39`) | `npm run verify:ticket-qr`, `npm run smoke:local`, `packages/api/test/participant.test.ts`, `apps/web/test/qr.test.ts` |

---

## 3. Aturan Pemeliharaan `APP-MAP.md`
- Saat menambah halaman/modul/handler/RPC baru, perbarui **1 baris terkait** di file ini (dan jalankan `npm run docs:index` untuk memperbarui indeks SQL & Amendments otomatis).
