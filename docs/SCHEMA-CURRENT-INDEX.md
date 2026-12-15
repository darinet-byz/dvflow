# SCHEMA-CURRENT-INDEX — Peta Schema & RPC Terkini (`dvflow`)

> **Auto-generated** oleh `npm run docs:index` (`scripts/generate-indexes.mjs`). Jangan edit manual.
> **Cara pakai:** Saat butuh cek definisi tabel/RPC, lihat file migrasi **TERAKHIR** + nomor baris exact di tabel ini — **DILARANG** memindai seluruh 96+ file migrasi.

- **Total file migrasi:** 102 (`0001_extensions.sql` .. `20261215170000_customer_wa_automation.sql`)
- **`public.schema_version()` tertinggi:** **102** (`20261215170000_customer_wa_automation.sql`)
- **Tabel aktif:** 54 | **Fungsi/RPC aktif:** 130

---

## 1. Tabel Aktif

| Tabel | Dibuat di | Alter Terakhir (jumlah) |
|---|---|---|
| `ad_calendar` | `20261119120000_ad_calendar_dan_performance_discipline.sql`#L36 | `20261120110000_ad_calendar_auto_incomplete.sql`#L16 (2x) |
| `ad_spend_cards` | `20261121120000_ad_spend_cards.sql`#L13 | `20261121120000_ad_spend_cards.sql`#L49 (1x) |
| `ad_spend_report_entries` | `20261121160000_ad_spend_entries_schema.sql`#L11 | `20261121160000_ad_spend_entries_schema.sql`#L28 (1x) |
| `ad_spend_reports` | `0048_ad_spend_reports.sql`#L9 | `20261121160000_ad_spend_entries_schema.sql`#L41 (4x) |
| `ad_spend_resumes` | `20261121170000_ad_spend_resumes.sql`#L8 | `20261207100000_ad_spend_kpi_and_permanent_history.sql`#L24 (2x) |
| `advertisers` | `0005_advertisers.sql`#L5 | `20261122130000_wa_reminder_assigned_salutation.sql`#L14 (7x) |
| `ai_drafts` | `20261119140000_citta_ai_grup.sql`#L143 | `20261119140000_citta_ai_grup.sql`#L177 (1x) |
| `ai_runs` | `20261119140000_citta_ai_grup.sql`#L184 | `20261119140000_citta_ai_grup.sql`#L201 (1x) |
| `ai_settings` | `20261119140000_citta_ai_grup.sql`#L119 | `20261119140000_citta_ai_grup.sql`#L136 (1x) |
| `app_permissions` | `0024_dynamic_roles_and_product_access.sql`#L16 | `0024_dynamic_roles_and_product_access.sql`#L165 (1x) |
| `app_role_permissions` | `0024_dynamic_roles_and_product_access.sql`#L25 | `0024_dynamic_roles_and_product_access.sql`#L166 (1x) |
| `app_roles` | `0024_dynamic_roles_and_product_access.sql`#L6 | `20261119140000_citta_ai_grup.sql`#L22 (2x) |
| `app_sessions` | `0003_app_sessions.sql`#L13 | `0015_rls_policies_and_grants.sql`#L23 (1x) |
| `app_settings` | `0011_app_settings.sql`#L12 | `0031_platform_fee_and_epayment_tax.sql`#L29 (3x) |
| `attendance_events` | `0010_attendance_events.sql`#L14 | `0065_presensi_tiket_dan_checkin_bertahap.sql`#L18 (3x) |
| `chat_messages` | `20261116120000_chat_dan_kalender_event.sql`#L86 | `20261116120000_chat_dan_kalender_event.sql`#L100 (1x) |
| `chat_threads` | `20261116120000_chat_dan_kalender_event.sql`#L73 | `20261116120000_chat_dan_kalender_event.sql`#L99 (1x) |
| `customer_wa_jobs` | `20261215170000_customer_wa_automation.sql`#L88 | `20261215170000_customer_wa_automation.sql`#L160 (1x) |
| `customer_wa_rules` | `20261215170000_customer_wa_automation.sql`#L19 | `20261215170000_customer_wa_automation.sql`#L81 (1x) |
| `event_calendar` | `20261116120000_chat_dan_kalender_event.sql`#L425 | `20261215160000_scalev_auto_catalog_pipeline.sql`#L22 (3x) |
| `event_types` | `0006_event_types.sql`#L9 | `20261113120000_session_active_dev_toggle.sql`#L99 (4x) |
| `follow_up_templates` | `20261114095000_follow_up_templates.sql`#L24 | `20261114095000_follow_up_templates.sql`#L58 (1x) |
| `fonnte_devices` | `20261215140000_integrations_hub_scalev_fonnte.sql`#L129 | `20261215140000_integrations_hub_scalev_fonnte.sql`#L159 (1x) |
| `order_follow_up_marks` | `20261114095000_follow_up_templates.sql`#L46 | `20261114095000_follow_up_templates.sql`#L59 (1x) |
| `order_refunds` | `0063_reschedule_and_refund.sql`#L86 | `0063_reschedule_and_refund.sql`#L110 (1x) |
| `order_reschedules` | `0063_reschedule_and_refund.sql`#L49 | `0063_reschedule_and_refund.sql`#L67 (1x) |
| `orderonline_connections` | `0022_orderonline_connections.sql`#L1 | `0041_ots_registrations.sql`#L18 (3x) |
| `orderonline_order_sources` | `0022_orderonline_connections.sql`#L16 | `0025_product_aliases_and_multi_connection.sql`#L39 (3x) |
| `orders` | `0009_orders.sql`#L14 | `20261215150000_scalev_webhook_orders.sql`#L26 (10x) |
| `payment_fee_rules` | `0008_payment_fee_rules.sql`#L8 | `0032_payment_methods_catalog.sql`#L9 (3x) |
| `performance_frozen_months` | `20261120100000_performance_kpi_dan_snapshot.sql`#L76 | `20261120100000_performance_kpi_dan_snapshot.sql`#L82 (1x) |
| `performance_kpi_targets` | `20261120100000_performance_kpi_dan_snapshot.sql`#L20 | `20261120100000_performance_kpi_dan_snapshot.sql`#L33 (1x) |
| `performance_monthly` | `20261120100000_performance_kpi_dan_snapshot.sql`#L46 | `20261120100000_performance_kpi_dan_snapshot.sql`#L72 (1x) |
| `product_advertisers` | `0059_status_pages.sql`#L55 | `0059_status_pages.sql`#L63 (1x) |
| `product_aliases` | `0025_product_aliases_and_multi_connection.sql`#L94 | `0025_product_aliases_and_multi_connection.sql`#L107 (1x) |
| `product_fonnte_devices` | `20261215140000_integrations_hub_scalev_fonnte.sql`#L166 | `20261215140000_integrations_hub_scalev_fonnte.sql`#L180 (1x) |
| `products` | `0004_products.sql`#L8 | `20261114090000_dual_product_name_format.sql`#L44 (6x) |
| `scalev_catalog_batches` | `20261215160000_scalev_auto_catalog_pipeline.sql`#L127 | `20261215160000_scalev_auto_catalog_pipeline.sql`#L160 (1x) |
| `scalev_catalog_jobs` | `20261215160000_scalev_auto_catalog_pipeline.sql`#L164 | `20261215160000_scalev_auto_catalog_pipeline.sql`#L196 (1x) |
| `scalev_co_templates` | `20261215140000_integrations_hub_scalev_fonnte.sql`#L98 | `20261215140000_integrations_hub_scalev_fonnte.sql`#L122 (1x) |
| `scalev_connections` | `20261215140000_integrations_hub_scalev_fonnte.sql`#L22 | `20261215140000_integrations_hub_scalev_fonnte.sql`#L54 (1x) |
| `scalev_variant_mappings` | `20261215160000_scalev_auto_catalog_pipeline.sql`#L63 | `20261215160000_scalev_auto_catalog_pipeline.sql`#L120 (1x) |
| `scalev_webhook_events` | `20261215150000_scalev_webhook_orders.sql`#L83 | `20261215150000_scalev_webhook_orders.sql`#L98 (1x) |
| `sessions_config` | `0007_sessions_config.sql`#L8 | `20261113120000_session_active_dev_toggle.sql`#L100 (3x) |
| `user_product_access` | `0024_dynamic_roles_and_product_access.sql`#L39 | `0024_dynamic_roles_and_product_access.sql`#L167 (1x) |
| `users` | `0002_users.sql`#L5 | `20261119140000_citta_ai_grup.sql`#L40 (4x) |
| `wa_ai_inbox` | `20261119140000_citta_ai_grup.sql`#L205 | `20261119140000_citta_ai_grup.sql`#L217 (1x) |
| `wa_bot_settings` | `20261111120000_wa_admin_bot.sql`#L21 | `20261111120000_wa_admin_bot.sql`#L159 (1x) |
| `wa_product_groups` | `20261112090000_wa_bot_product_level.sql`#L46 | `20261119140000_citta_ai_grup.sql`#L87 (2x) |
| `wa_reminder_groups` | `20261111120000_wa_admin_bot.sql`#L32 | `20261111120000_wa_admin_bot.sql`#L160 (1x) |
| `wa_reminder_logs` | `20261111120000_wa_admin_bot.sql`#L95 | `20261112180000_wa_group_mentions.sql`#L23 (3x) |
| `wa_reminder_schedules` | `20261111120000_wa_admin_bot.sql`#L73 | `20261122130000_wa_reminder_assigned_salutation.sql`#L29 (3x) |
| `wa_reminder_templates` | `20261111120000_wa_admin_bot.sql`#L53 | `20261111120000_wa_admin_bot.sql`#L161 (1x) |
| `webhook_logs` | `0012_webhook_logs.sql`#L13 | `0015_rls_policies_and_grants.sql`#L32 (1x) |

*Tabel dihapus:* `advertiser_notes` (`20261116120000_chat_dan_kalender_event.sql`)

---

## 2. Fungsi & RPC Aktif (Versi Terakhir)

| Fungsi / RPC | File Migrasi Terakhir | Baris | Rev | Signature Ringkas |
|---|---|---|---:|---|
| `activate_ad_spend_card` | `20261121170000_ad_spend_resumes.sql` | L226-L249 | 1x | `(p_actor uuid, p_card_id uuid)` |
| `actor_can_assign_products` | `0058_team_manage_delegation.sql` | L65-L90 | 1x | `(p_actor uuid, p_all boolean, p_codes text[])` |
| `actor_can_assign_role` | `0058_team_manage_delegation.sql` | L30-L61 | 1x | `(p_actor uuid, p_role text)` |
| `actor_can_order` | `0054_advertiser_shared_product.sql` | L9-L11 | 2x | `(p_actor uuid, p_product_code text, p_advertiser_code text)` |
| `actor_can_product` | `0047_remove_legacy_roles.sql` | L49-L62 | 2x | `(p_actor uuid, p_code text)` |
| `actor_has_permission` | `0058_team_manage_delegation.sql` | L13-L25 | 3x | `(p_actor uuid, p_key text)` |
| `ad_calendar_page` | `20261120110000_ad_calendar_auto_incomplete.sql` | L45-L166 | 3x | `(p_actor uuid, p_from date default null, p_to date default null)` |
| `ad_calendar_publish_date` | `20261207100000_ad_spend_kpi_and_permanent_history.sql` | L670-L719 | 2x | `(p_advertiser_id uuid, p_product_id uuid, p_batch text)` |
| `ad_calendar_scores` | `20261119120000_ad_calendar_dan_performance_discipline.sql` | L107-L175 | 1x | `(p_actor uuid, p_date_from date, p_date_to date, p_advertiser_key text default null, p_...)` |
| `ad_spend_actor_advertiser` | `0048_ad_spend_reports.sql` | L161-L171 | 1x | `(p_actor uuid)` |
| `ad_spend_actor_can_edit_card` | `20261121170000_ad_spend_resumes.sql` | L53-L83 | 1x | `(p_actor uuid, p_card_id uuid)` |
| `ad_spend_cards_list` | `20261123130000_ad_spend_cards_list.sql` | L10-L51 | 1x | `()` |
| `ad_spend_report` | `20261207100000_ad_spend_kpi_and_permanent_history.sql` | L210-L664 | 11x | `(p_date_from date default null, p_date_to date default null, p_product_code text defaul...)` |
| `ad_spend_reports_block_finished` | `20261121170000_ad_spend_resumes.sql` | L597-L613 | 1x | `()` |
| `ad_spend_reports_set_card` | `20261121170000_ad_spend_resumes.sql` | L619-L692 | 2x | `()` |
| `ad_spend_reports_set_entry` | `20261121160000_ad_spend_entries_schema.sql` | L108-L165 | 1x | `()` |
| `admin_create_user` | `20261121150000_product_assignment_sync.sql` | L125-L253 | 6x | `(p_actor_user_id uuid, p_username text, p_display_name text, p_initial_password text, p...)` |
| `admin_delete_user` | `0060_team_delete_policy.sql` | L24-L42 | 3x | `(p_actor uuid, p_target uuid)` |
| `admin_update_user` | `20261121150000_product_assignment_sync.sql` | L258-L372 | 5x | `(p_actor_user_id uuid, p_target_user_id uuid, p_display_name text, p_role text, p_activ...)` |
| `advertiser_breakdown` | `0062_performance_recent_batches.sql` | L18-L289 | 2x | `(p_advertiser_code text default null, p_product_code text default null, p_batch text de...)` |
| `advertiser_performance` | `20261207100000_ad_spend_kpi_and_permanent_history.sql` | L858-L1460 | 4x | `(p_advertiser_code text default null, p_product_code text default null, p_batch text de...)` |
| `advertiser_performance_year` | `20261120100000_performance_kpi_dan_snapshot.sql` | L252-L455 | 1x | `(p_advertiser_code text, p_product_code text default null)` |
| `advertiser_status_list` | `0059_status_pages.sql` | L128-L171 | 1x | `()` |
| `ai_cancel_draft` | `20261119140000_citta_ai_grup.sql` | L391-L420 | 1x | `(p_draft_id uuid, p_group_id text)` |
| `ai_confirm_draft` | `20261215160000_scalev_auto_catalog_pipeline.sql` | L203-L508 | 3x | `(p_actor uuid, p_draft_id uuid, p_group_id text, p_selection integer[] default null)` |
| `ai_retention` | `20261119140000_citta_ai_grup.sql` | L426-L439 | 1x | `()` |
| `app_role` | `0027_permission_enforcement.sql` | L2-L4 | 2x | `()` |
| `batch_remap_orders` | `0029_post_audit_fixes.sql` | L77-L152 | 3x | `(p_order_ids text[], p_canonical_target text, p_parsed jsonb, p_save_alias boolean defa...)` |
| `batch_session_summary` | `0064_dashboard_session_summary.sql` | L156-L169 | 4x | `(p_product_code text, p_batch text, p_event_type text default null)` |
| `calc_epayment_fee` | `0032_payment_methods_catalog.sql` | L20-L29 | 1x | `(p_gross numeric, p_type text, p_value numeric, p_flat numeric)` |
| `calc_epayment_tax_amount` | `0031_platform_fee_and_epayment_tax.sql` | L38-L45 | 1x | `(p_epayment_fee numeric, p_type text, p_value numeric)` |
| `calc_tax_amount` | `0014_functions_domain.sql` | L58-L76 | 1x | `(p_gross_amount numeric, p_fee_type text, p_fee_value numeric)` |
| `can_access_order` | `0037_advertiser_role.sql` | L32-L34 | 1x | `(p_product_code text, p_advertiser_code text)` |
| `can_access_product` | `0027_permission_enforcement.sql` | L37-L39 | 1x | `(p_code text)` |
| `can_read_configuration` | `20261116120000_chat_dan_kalender_event.sql` | L30-L38 | 10x | `()` |
| `cancel_refund` | `0063_reschedule_and_refund.sql` | L361-L420 | 1x | `(p_actor uuid, p_order_id text, p_reason text default null)` |
| `change_password` | `0017_write_rpcs.sql` | L495-L539 | 1x | `(p_user_id uuid, p_current_password text, p_new_password text, p_new_password_confirmat...)` |
| `chat_messages_page` | `20261116120000_chat_dan_kalender_event.sql` | L243-L303 | 1x | `(p_actor uuid, p_thread_id uuid)` |
| `chat_recipients` | `20261116120000_chat_dan_kalender_event.sql` | L107-L157 | 1x | `(p_actor uuid)` |
| `chat_threads_page` | `20261116120000_chat_dan_kalender_event.sql` | L163-L237 | 1x | `(p_actor uuid)` |
| `checkin_seminar` | `0066_presensi_operator_dan_koreksi_manual.sql` | L41-L217 | 6x | `(p_order_id text, p_source text, p_scanner_user_id uuid, p_tickets integer default null)` |
| `current_advertiser_id` | `0037_advertiser_role.sql` | L35-L37 | 1x | `()` |
| `customer_wa_claim` | `20261215170000_customer_wa_automation.sql` | L504-L649 | 1x | `(p_now timestamptz default now(), p_limit integer default 12)` |
| `customer_wa_enqueue_for_order` | `20261215170000_customer_wa_automation.sql` | L167-L349 | 1x | `(p_order_id text, p_event text, p_now timestamptz default now(), p_sequence_key text de...)` |
| `customer_wa_mark` | `20261215170000_customer_wa_automation.sql` | L655-L729 | 1x | `(p_job_id uuid, p_status text, p_fonnte_message_id text default null, p_fonnte_device_i...)` |
| `customer_wa_plan_event_jobs` | `20261215170000_customer_wa_automation.sql` | L355-L498 | 1x | `(p_now timestamptz default now())` |
| `dashboard_session_summary` | `0064_dashboard_session_summary.sql` | L23-L151 | 1x | `(p_product_code text, p_batch text, p_event_type text default null, p_search text defau...)` |
| `dashboard_summary` | `20261206160000_dashboard_perf_and_indexes.sql` | L30-L314 | 9x | `(p_search text default null::text, p_date_from date default null::date, p_date_to date ...)` |
| `delete_ad_spend_card` | `20261121170000_ad_spend_resumes.sql` | L530-L550 | 2x | `(p_actor uuid, p_card_id uuid)` |
| `delete_ad_spend_entry` | `20261121170000_ad_spend_resumes.sql` | L392-L421 | 1x | `(p_actor uuid, p_entry_id uuid)` |
| `delete_ad_spend_report` | `20261121170000_ad_spend_resumes.sql` | L555-L592 | 3x | `(p_actor uuid, p_id uuid)` |
| `delete_config_master` | `20261113120000_session_active_dev_toggle.sql` | L25-L54 | 2x | `(p_actor uuid, p_resource text, p_id uuid)` |
| `delete_ots_registration` | `0041_ots_registrations.sql` | L144-L167 | 1x | `(p_actor uuid, p_order_id text)` |
| `delete_unmapped_orders` | `0051_delete_unmapped_orders.sql` | L7-L48 | 1x | `(p_actor_id uuid, p_order_ids text[])` |
| `developer_reset_data` | `0028_master_configuration_rules.sql` | L140-L220 | 2x | `(p_scopes text[], p_actor_id uuid)` |
| `export_orders_page` | `20261215150000_scalev_webhook_orders.sql` | L746-L889 | 8x | `(p_search text DEFAULT NULL::text, p_date_from date DEFAULT NULL::date, p_date_to date ...)` |
| `export_presensi_page` | `20261112150000_presensi_realtime_dan_total_kehadiran.sql` | L250-L465 | 8x | `(p_search text default null, p_date_from date default null, p_date_to date default null...)` |
| `export_refund_page` | `0063_reschedule_and_refund.sql` | L1531-L1658 | 1x | `(p_search text DEFAULT NULL::text, p_date_from date DEFAULT NULL::date, p_date_to date ...)` |
| `finish_ad_spend_card` | `20261121170000_ad_spend_resumes.sql` | L198-L224 | 1x | `(p_actor uuid, p_card_id uuid)` |
| `guard_connection_slug_unique` | `20261215140000_integrations_hub_scalev_fonnte.sql` | L60-L85 | 1x | `()` |
| `guard_product_fonnte_device_cs` | `20261215140000_integrations_hub_scalev_fonnte.sql` | L187-L215 | 1x | `()` |
| `has_permission` | `0027_permission_enforcement.sql` | L20-L22 | 1x | `(p_key text)` |
| `is_app_user` | `0014_functions_domain.sql` | L33-L46 | 1x | `()` |
| `mark_order_follow_up` | `20261114095000_follow_up_templates.sql` | L138-L185 | 1x | `(p_actor uuid, p_order_id text, p_slot integer)` |
| `master_canonical_parts` | `0029_post_audit_fixes.sql` | L19-L26 | 1x | `(p_text text)` |
| `master_detailed_parts` | `20261114090000_dual_product_name_format.sql` | L74-L90 | 1x | `(p_text text)` |
| `master_is_used` | `20261125120000_tail_product_name_format.sql` | L67-L117 | 6x | `(p_resource text, p_code text, p_id uuid)` |
| `master_setting_parts` | `20261125120000_tail_product_name_format.sql` | L45-L61 | 3x | `(p_key text)` |
| `master_tail_parts` | `20261125120000_tail_product_name_format.sql` | L20-L38 | 1x | `(p_text text)` |
| `normalize_batch` | `0044_normalize_batch.sql` | L8-L12 | 1x | `(p_batch text)` |
| `normalize_code` | `0001_extensions.sql` | L25-L32 | 1x | `(p_value text)` |
| `normalize_payment_identifier` | `0001_extensions.sql` | L40-L50 | 1x | `(p_value text)` |
| `normalize_product_name` | `20261114090000_dual_product_name_format.sql` | L30-L38 | 1x | `(p_value text)` |
| `operator_display_name` | `0066_presensi_operator_dan_koreksi_manual.sql` | L22-L35 | 1x | `(p_user_id uuid)` |
| `orders_page` | `20261215150000_scalev_webhook_orders.sql` | L599-L744 | 10x | `(p_search text DEFAULT NULL::text, p_date_from date DEFAULT NULL::date, p_date_to date ...)` |
| `ots_duplicate_candidates` | `20261106062419_ots_source_separation.sql` | L68-L91 | 1x | `(p_actor uuid, p_phone text, p_product_code text, p_batch text, p_session text, p_city ...)` |
| `ots_finance_report` | `20261106090000_advertiser_notes_and_recent_batches.sql` | L499-L626 | 1x | `(p_actor uuid, p_filters jsonb)` |
| `ots_phone_key` | `20261106062419_ots_source_separation.sql` | L61-L65 | 1x | `(p_phone text)` |
| `ots_registrations_page` | `20261106062419_ots_source_separation.sql` | L95-L148 | 1x | `(p_actor uuid, p_filters jsonb)` |
| `performance_freeze` | `20261120100000_performance_kpi_dan_snapshot.sql` | L190-L229 | 1x | `(p_until date default null)` |
| `performance_month_resume` | `20261207100000_ad_spend_kpi_and_permanent_history.sql` | L725-L855 | 2x | `(p_month date)` |
| `platform_fee_percent` | `0031_platform_fee_and_epayment_tax.sql` | L48-L55 | 1x | `()` |
| `presensi_page` | `20261112150000_presensi_realtime_dan_total_kehadiran.sql` | L26-L244 | 10x | `(p_search text default null, p_date_from date default null, p_date_to date default null...)` |
| `presensi_summary` | `20261112150000_presensi_realtime_dan_total_kehadiran.sql` | L471-L613 | 7x | `(p_search text default null, p_date_from date default null, p_date_to date default null...)` |
| `product_status_list` | `0059_status_pages.sql` | L83-L126 | 1x | `()` |
| `purge_ad_spend_drafts` | `20261121170000_ad_spend_resumes.sql` | L712-L742 | 1x | `()` |
| `purge_expired_customer_wa_jobs` | `20261215170000_customer_wa_automation.sql` | L732-L752 | 1x | `(p_retention_days integer default 90)` |
| `purge_expired_sessions` | `0026_master_features_and_stability.sql` | L185-L201 | 1x | `()` |
| `purge_expired_unmapped_orders` | `0026_master_features_and_stability.sql` | L134-L176 | 1x | `(p_retention_days int default 90)` |
| `recent_batches` | `20261106090000_advertiser_notes_and_recent_batches.sql` | L50-L140 | 1x | `(p_product_code text, p_advertiser_code text default null, p_limit integer default 3)` |
| `refresh_ad_spend_resume` | `20261207100000_ad_spend_kpi_and_permanent_history.sql` | L27-L156 | 2x | `(p_card_id uuid)` |
| `refund_order` | `0063_reschedule_and_refund.sql` | L294-L358 | 1x | `(p_actor uuid, p_order_id text, p_reason text)` |
| `refund_page` | `0063_reschedule_and_refund.sql` | L1404-L1529 | 1x | `(p_search text DEFAULT NULL::text, p_date_from date DEFAULT NULL::date, p_date_to date ...)` |
| `reschedule_order` | `0063_reschedule_and_refund.sql` | L172-L291 | 1x | `(p_actor uuid, p_order_id text, p_batch text, p_session text, p_city text, p_reason tex...)` |
| `reset_presensi` | `0066_presensi_operator_dan_koreksi_manual.sql` | L225-L307 | 1x | `(p_actor uuid, p_order_id text, p_tickets integer default null)` |
| `reset_product_configuration` | `20261113120000_session_active_dev_toggle.sql` | L60-L107 | 2x | `(p_actor uuid)` |
| `save_ad_spend_card` | `20261121170000_ad_spend_resumes.sql` | L427-L528 | 2x | `(p_actor uuid, p_card_id uuid, p_name text, p_product_code text, p_batch text, p_event_...)` |
| `save_ad_spend_entry` | `20261121170000_ad_spend_resumes.sql` | L254-L390 | 1x | `(p_actor uuid, p_entry_id uuid, p_card_id uuid, p_date_from date, p_date_to date, p_spe...)` |
| `save_ad_spend_report` | `0067_ad_spend_event_type.sql` | L53-L140 | 2x | `(p_actor uuid, p_id uuid, p_product_code text, p_batch text, p_date_from date, p_date_t...)` |
| `save_follow_up_templates` | `20261114095000_follow_up_templates.sql` | L66-L132 | 1x | `(p_actor uuid, p_product_code text, p_event_type_code text, p_slots jsonb)` |
| `save_ots_registration` | `20261113120000_session_active_dev_toggle.sql` | L113-L267 | 4x | `(p_actor uuid, p_order_id text, p_name text, p_phone text, p_product_code text, p_batch...)` |
| `save_role_permissions` | `0058_team_manage_delegation.sql` | L217-L264 | 5x | `(p_actor uuid, p_role text, p_permissions text[], p_create boolean default false, p_nam...)` |
| `save_seminar_ticket` | `0027_permission_enforcement.sql` | L967-L994 | 2x | `(p_actor uuid, p_scope_key text, p_value_json text)` |
| `save_webinar_destination` | `0027_permission_enforcement.sql` | L948-L966 | 2x | `(p_actor uuid, p_product_raw text, p_destination text)` |
| `scalev_catalog_job_claim` | `20261215160000_scalev_auto_catalog_pipeline.sql` | L514-L574 | 1x | `(p_now timestamptz default now(), p_limit integer default 5)` |
| `scalev_catalog_job_mark` | `20261215160000_scalev_auto_catalog_pipeline.sql` | L577-L658 | 1x | `(p_job_id uuid, p_status text, p_error text default null, p_next_retry_at timestamptz d...)` |
| `schema_version` | `20261215170000_customer_wa_automation.sql` | L13-L14 | 74x | `()` |
| `send_chat_message` | `20261116120000_chat_dan_kalender_event.sql` | L309-L419 | 1x | `(p_actor uuid, p_role_id text, p_recipient_id uuid, p_all boolean, p_body text)` |
| `set_advertiser_products` | `20261121150000_product_assignment_sync.sql` | L428-L468 | 2x | `(p_advertiser_id uuid, p_product_ids uuid[])` |
| `set_advertiser_status` | `0059_status_pages.sql` | L208-L259 | 1x | `(p_advertiser_id uuid, p_status text)` |
| `set_product_advertisers` | `20261121150000_product_assignment_sync.sql` | L377-L423 | 2x | `(p_product_id uuid, p_advertiser_ids uuid[])` |
| `set_product_status` | `0059_status_pages.sql` | L174-L206 | 1x | `(p_product_id uuid, p_status text)` |
| `set_updated_at` | `0001_extensions.sql` | L59-L68 | 1x | `()` |
| `sync_advertiser_product_mapping` | `20261121150000_product_assignment_sync.sql` | L14-L38 | 1x | `(p_advertiser_id uuid, p_actor uuid default null)` |
| `sync_advertiser_user_access` | `20261121150000_product_assignment_sync.sql` | L43-L73 | 1x | `(p_advertiser_id uuid)` |
| `sync_orders_provider_on_insert` | `20261215150000_scalev_webhook_orders.sql` | L51-L64 | 1x | `()` |
| `tax_report` | `0044_normalize_batch.sql` | L707-L807 | 7x | `(p_dimension text, p_search text DEFAULT NULL::text, p_date_from date DEFAULT NULL::dat...)` |
| `upsert_connected_order` | `0025_product_aliases_and_multi_connection.sql` | L46-L90 | 2x | `(p_connection_id uuid, p_payload jsonb)` |
| `upsert_order_webhook` | `0063_reschedule_and_refund.sql` | L426-L713 | 7x | `(p_payload jsonb)` |
| `upsert_scalev_order` | `20261215150000_scalev_webhook_orders.sql` | L105-L592 | 1x | `(p_connection_id uuid, p_payload jsonb)` |
| `user_has_business_data` | `0060_team_delete_policy.sql` | L9-L22 | 1x | `(p_user_id uuid)` |
| `users_revoke_sessions_on_disable` | `0060_team_delete_policy.sql` | L46-L55 | 1x | `()` |
| `validate_master_change` | `0028_master_configuration_rules.sql` | L118-L134 | 1x | `()` |
| `verify_developer_password` | `0026_master_features_and_stability.sql` | L10-L33 | 1x | `(p_user_id uuid, p_password text)` |
| `verify_login` | `0017_write_rpcs.sql` | L367-L411 | 1x | `(p_username text, p_password text)` |
| `wa_reminder_claim` | `20261122130000_wa_reminder_assigned_salutation.sql` | L38-L249 | 5x | `(p_now timestamptz, p_base_url text default '', p_limit integer default 10)` |
| `wa_reminder_mark` | `20261112090000_wa_bot_product_level.sql` | L319-L351 | 2x | `(p_id uuid, p_status text, p_fonnte_message_id text default null, p_error text default ...)` |
| `wa_reminder_preview` | `20261122130000_wa_reminder_assigned_salutation.sql` | L256-L424 | 5x | `(p_now timestamptz, p_product_code text, p_template_id uuid, p_event_type text default ...)` |
| `wa_reminder_purge` | `20261112090000_wa_bot_product_level.sql` | L132-L154 | 1x | `(p_now timestamptz default now(), p_keep_days integer default 3)` |
| `wa_render_reminder` | `20261122140000_wa_advertiser_name_salutation.sql` | L11-L53 | 4x | `(p_template text, p_mention text, p_advertiser_name text, p_advertiser_code text, p_pro...)` |

*Fungsi dihapus:* `advertiser_notes_page` (`20261116120000_chat_dan_kalender_event.sql`), `archive_advertiser_note` (`20261116120000_chat_dan_kalender_event.sql`), `master_code_in_text` (`0029_post_audit_fixes.sql`), `save_advertiser_note` (`20261116120000_chat_dan_kalender_event.sql`)
