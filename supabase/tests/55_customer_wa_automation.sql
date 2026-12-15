-- 55_customer_wa_automation — pgTAP Fase 4 Fonnte Customer WA Automation (A113).
--
-- Menguji:
--   1. `schema_version() >= 102`, tabel `customer_wa_rules` & `customer_wa_jobs` beserta RLS/grant service_role only;
--   2. Constraint HTTPS `media_url`, `trigger_type`, `allowed_providers`, `attendance_filter`;
--   3. `customer_wa_enqueue_for_order`: Pending -> enqueue `order_created_pending` + `unpaid_daily_followup`,
--      anti-spam idempotency (double call tidak duplikat), transisi `payment_confirmed` auto-cancel job unpaid;
--   4. `customer_wa_plan_event_jobs`: H-1 reminder & H+1 post-event menghormati jadwal efektif A58 (hasil reschedule)
--      dan `attendance_filter` (`attended`/`absent`);
--   5. `customer_wa_claim`: quiet hours WIB (08:00-20:00), live status re-check auto-cancel, dan `customer_wa_mark` retry/sent;
--   6. `order_refunded` & `order_cancelled` auto-cancel semua antrean queued.

begin;
select plan(21);

-- 1. Schema version & tabel + RLS
select cmp_ok(public.schema_version(), '>=', 102, 'schema_version minimal 102');
select has_table('public', 'customer_wa_rules', 'tabel customer_wa_rules ada');
select has_table('public', 'customer_wa_jobs', 'tabel customer_wa_jobs ada');

select ok(
  not has_table_privilege('authenticated', 'public.customer_wa_rules', 'SELECT')
  and not has_table_privilege('anon', 'public.customer_wa_jobs', 'SELECT')
  and not has_function_privilege('authenticated', 'public.customer_wa_claim(timestamptz, integer)', 'EXECUTE'),
  'tabel dan RPC customer_wa terkunci hanya untuk service_role'
);

-- Seed master data terisolasi
insert into public.products (code, name, active)
values ('WAUT', 'Produk WA Auto', true)
on conflict do nothing;

insert into public.event_types (code, name, kind, active)
select 'SO', 'Seminar Offline', 'seminar', true
where not exists (select 1 from public.event_types where public.normalize_code(code) = 'SO');

-- 2. Validasi constraint media_url harus HTTPS
select throws_ok(
  $$
    insert into public.customer_wa_rules (
      product_id, event_type_code, name, trigger_type, message_template, media_url
    )
    select id, 'SO', 'Bad Media', 'order_created_pending', 'Halo {nama}', 'http://insecure.example.com/a.jpg'
      from public.products where code = 'WAUT'
  $$,
  '23514',
  null,
  'media_url non-HTTPS ditolak oleh check constraint'
);

-- 3. Buat 5 rule lengkap untuk WAUT x SO
do $$
declare
  v_prod_id uuid;
begin
  select id into v_prod_id from public.products where code = 'WAUT';

  insert into public.customer_wa_rules (
    product_id, event_type_code, name, priority, trigger_type,
    offset_minutes, offset_days, send_time_wib, respect_quiet_hours,
    allowed_providers, attendance_filter, message_template, media_url
  ) values
    (v_prod_id, 'SO', 'Tagihan Instan', 10, 'order_created_pending',
     0, 0, null, false, array['scalev', 'orderonline'], 'all',
     'Halo {nama}, selesaikan pembayaran: {link_bayar}', null),
    (v_prod_id, 'SO', 'FU Unpaid H+1', 20, 'unpaid_daily_followup',
     0, 1, time '09:00', true, array['scalev', 'orderonline'], 'all',
     'Halo {nama}, tagihan {order_id} masih menunggu pembayaran.', null),
    (v_prod_id, 'SO', 'Konfirmasi Bayar & Tiket', 10, 'payment_confirmed',
     0, 0, null, false, array['scalev', 'orderonline'], 'all',
     'Terima kasih {nama}! Tiket Anda: {link_tiket}', 'https://cdn.example.com/tiket.png'),
    (v_prod_id, 'SO', 'Pengingat H-1', 30, 'event_reminder',
     0, -1, time '09:00', true, array['scalev', 'orderonline'], 'all',
     'Besok acara {produk} di {kota} jam {jam_acara}.', null),
    (v_prod_id, 'SO', 'Post Event Hadir', 40, 'post_event_followup',
     0, 1, time '10:00', true, array['scalev', 'orderonline'], 'attended',
     'Terima kasih sudah hadir di {produk}, {nama}!', null),
    (v_prod_id, 'SO', 'Konfirmasi Reschedule', 15, 'order_rescheduled',
     0, 0, null, false, array['scalev', 'orderonline'], 'all',
     'Jadwal baru Anda: Batch {batch} Sesi {sesi} ({kota}).', null);
end $$;

-- Seed 2 order Scalev Pending
insert into public.orders (
  order_id, source, provider, app_status, raw_status,
  name, phone, product_raw, product_parse_status,
  product_code, product_name, advertiser_code, advertiser_name,
  event_type, batch, session, city, payment_link_url,
  gross_amount, tax_amount, quantity
) values
  (
    'SCV-WA001', 'orderonline', 'scalev', 'Pending', 'pending',
    'Rina Peserta', '081234567890', 'WAUT01SO10 - S1 - Jakarta', 'valid',
    'WAUT', 'Produk WA Auto', '01', 'Adv 01',
    'Seminar Offline', '10', 'S1', 'Jakarta', 'https://pay.scalev.id/inv/wa001',
    150000, 0, 1
  ),
  (
    'SCV-WA002', 'orderonline', 'scalev', 'Pending', 'pending',
    'Budi Peserta', '081299998888', 'WAUT01SO10 - S1 - Jakarta', 'valid',
    'WAUT', 'Produk WA Auto', '01', 'Adv 01',
    'Seminar Offline', '10', 'S1', 'Jakarta', 'https://pay.scalev.id/inv/wa002',
    150000, 0, 1
  );

-- 4. Enqueue saat order Pending dibuat (harus masuk 2 job: order_created_pending + unpaid_daily_followup)
select is(
  (public.customer_wa_enqueue_for_order('SCV-WA001', 'order_created', '2026-12-15 03:00:00+00'::timestamptz, '0', 'SO')->>'enqueued')::int,
  2,
  'order_created Pending menjadwalkan 2 job (tagihan instan + FU H+1)'
);

-- 5. Anti-spam: enqueue ulang order + event sama tidak membuat duplikat
select is(
  (public.customer_wa_enqueue_for_order('SCV-WA001', 'order_created', '2026-12-15 03:05:00+00'::timestamptz, '0', 'SO')->>'enqueued')::int,
  0,
  'anti-spam mencegah enqueue duplikat untuk order + rule + sequence_key sama'
);

-- 6. Quiet hours check: pukul 22:00 WIB (15:00 UTC) -> hanya job respect_quiet_hours=false yg ter-claim
select is(
  (public.customer_wa_claim('2026-12-15 15:00:00+00'::timestamptz, 10)->>'in_quiet_hours')::boolean,
  true,
  'pukul 22:00 WIB terdeteksi sebagai quiet hours'
);

select is(
  (select count(*)::int from public.customer_wa_jobs where order_id = 'SCV-WA001' and status = 'sending'),
  1,
  'saat quiet hours hanya tagihan instan (respect_quiet_hours=false) yang di-claim'
);

-- Mark job sending -> sent
do $$
declare
  v_job_id uuid;
begin
  select id into v_job_id from public.customer_wa_jobs where order_id = 'SCV-WA001' and status = 'sending' limit 1;
  perform public.customer_wa_mark(v_job_id, 'sent', 'fonnte-msg-001', null, null, null, 'Halo Rina...', null);
end $$;

select is(
  (select fonnte_message_id from public.customer_wa_jobs where order_id = 'SCV-WA001' and trigger_type = 'order_created_pending'),
  'fonnte-msg-001',
  'customer_wa_mark sent menyimpan fonnte_message_id dan status sent'
);

-- 7. Order berubah Paid -> unpaid_daily_followup yang masih queued otomatis cancelled & payment_confirmed di-enqueue
update public.orders set app_status = 'Paid', paid_at = '2026-12-15 04:00:00+00'::timestamptz where order_id = 'SCV-WA001';

select is(
  public.customer_wa_enqueue_for_order('SCV-WA001', 'payment_confirmed', '2026-12-15 04:00:00+00'::timestamptz, '0', 'SO')->>'cancelled',
  '1',
  'payment_confirmed membatalkan 1 job unpaid_daily_followup yang masih queued'
);

select is(
  (select cancel_reason from public.customer_wa_jobs where order_id = 'SCV-WA001' and trigger_type = 'unpaid_daily_followup'),
  'ORDER_PAID',
  'alasan pembatalan job unpaid tercatat sebagai ORDER_PAID'
);

select is(
  (select count(*)::int from public.customer_wa_jobs where order_id = 'SCV-WA001' and trigger_type = 'payment_confirmed' and status = 'queued'),
  1,
  'payment_confirmed menjadwalkan pesan konfirmasi bayar & tiket'
);

-- 8. Live status re-check di customer_wa_claim: enqueue SCV-WA002 saat Pending, ubah status langsung ke Cancelled tanpa hook, lalu claim -> auto-cancel!
select is(
  (public.customer_wa_enqueue_for_order('SCV-WA002', 'order_created', '2026-12-15 03:00:00+00'::timestamptz, '0', 'SO')->>'enqueued')::int,
  2,
  'SCV-WA002 Pending menjadwalkan 2 job'
);

update public.orders set app_status = 'Cancelled' where order_id = 'SCV-WA002';

select cmp_ok(
  (public.customer_wa_claim('2026-12-16 03:00:00+00'::timestamptz, 20)->>'auto_cancelled')::int,
  '>=',
  2,
  'customer_wa_claim re-check status order live dan auto-cancel job unpaid untuk order Cancelled'
);

-- 9. Reschedule A58 + Planner H-1 Reminder memakai jadwal efektif (event_batch/event_session/event_city)
update public.orders
   set event_batch = '11',
       event_session = 'S2',
       event_city = 'Bandung'
 where order_id = 'SCV-WA001';

insert into public.event_calendar (
  product_code, category, event_date, start_time, location,
  batch, session_code, event_type_code
) values (
  'WAUT', 'Seminar', date '2026-12-20', time '09:00', 'Bandung',
  '11', 'S2', 'SO'
);

-- Trigger order_rescheduled dengan sequence_key unik
select is(
  (public.customer_wa_enqueue_for_order('SCV-WA001', 'order_rescheduled', '2026-12-15 05:00:00+00'::timestamptz, 'rs-1', 'SO')->>'enqueued')::int,
  1,
  'order_rescheduled menjadwalkan notifikasi jadwal baru'
);

-- Jalankan planner H-1 (pada 2026-12-19 02:00 UTC = 09:00 WIB untuk event 2026-12-20)
select is(
  (public.customer_wa_plan_event_jobs('2026-12-19 02:00:00+00'::timestamptz)->>'planned')::int,
  1,
  'customer_wa_plan_event_jobs merencanakan H-1 reminder memakai effective_batch/session/city (A58)'
);

-- 10. Post-event follow up dengan filter `attended`: belum hadir -> 0 planned; setelah ada attendance_events -> 1 planned
select is(
  (public.customer_wa_plan_event_jobs('2026-12-21 03:00:00+00'::timestamptz)->>'planned')::int,
  0,
  'post_event_followup filter attended tidak menjadwalkan peserta yang belum hadir'
);

insert into public.attendance_events (order_id, attendance_type, source)
values ('SCV-WA001', 'seminar', 'seminar_qr');

select is(
  (public.customer_wa_plan_event_jobs('2026-12-21 03:00:00+00'::timestamptz)->>'planned')::int,
  1,
  'post_event_followup filter attended menjadwalkan peserta setelah hadir di attendance_events'
);

-- 11. Refund membatalkan semua job yang masih queued
select cmp_ok(
  (public.customer_wa_enqueue_for_order('SCV-WA001', 'order_refunded', '2026-12-21 03:05:00+00'::timestamptz, '0', 'SO')->>'cancelled')::int,
  '>=',
  2,
  'order_refunded membatalkan seluruh job queued tersisa milik order'
);

-- 12. customer_wa_mark failed dengan retry menjadwalkan ulang sebagai queued
do $$
declare
  v_prod_id uuid;
  v_job_id uuid;
begin
  select id into v_prod_id from public.products where code = 'WAUT';
  insert into public.customer_wa_jobs (
    order_id, product_id, trigger_type, target_phone, status, attempts, max_attempts, rendered_preview
  ) values (
    'SCV-WA001', v_prod_id, 'manual_gateway', '081234567890', 'sending', 1, 3, 'Halo manual'
  ) returning id into v_job_id;

  perform public.customer_wa_mark(
    v_job_id,
    'failed',
    null,
    null,
    'NETWORK_TIMEOUT',
    null,
    null,
    '2026-12-21 04:00:00+00'::timestamptz
  );
end $$;

select is(
  (select status from public.customer_wa_jobs where order_id = 'SCV-WA001' and trigger_type = 'manual_gateway'),
  'queued',
  'customer_wa_mark failed dengan next_retry_at dan attempts < max_attempts mengembalikan status ke queued'
);

select * from finish();
rollback;
