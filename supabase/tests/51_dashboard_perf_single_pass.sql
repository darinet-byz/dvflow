-- A108: Verifikasi dashboard_summary single-pass SECURITY DEFINER, by_source, retensi, & RBAC.
begin;
set local search_path = public, extensions, pg_catalog;
select no_plan();

insert into public.products(id, name, code) values
  ('fd000000-0000-0000-0000-000000000001', 'Perf Produk A', 'PRFA'),
  ('fd000000-0000-0000-0000-000000000002', 'Perf Produk B', 'PRFB');

insert into public.app_roles(id, name) values
  ('dash_scoped_108', 'Dashboard Scoped 108'),
  ('no_dash_108', 'No Dashboard 108');

insert into public.app_role_permissions(role_id, permission_key) values
  ('dash_scoped_108', 'operasional.dashboard');

insert into public.users(id, username, display_name, password_hash, role, has_all_product_access, active) values
  ('fd000000-0000-0000-0000-000000000011', 'dev108', 'Dev 108', 'test', 'developer', true, true),
  ('fd000000-0000-0000-0000-000000000012', 'scoped108', 'Scoped 108', 'test', 'dash_scoped_108', false, true),
  ('fd000000-0000-0000-0000-000000000013', 'nodash108', 'No Dash 108', 'test', 'no_dash_108', true, true),
  ('fd000000-0000-0000-0000-000000000014', 'inactive108', 'Inactive 108', 'test', 'developer', true, false);

insert into public.user_product_access(user_id, product_code) values
  ('fd000000-0000-0000-0000-000000000012', 'PRFA');

-- Orders: PRFA (online Paid 2 tiket, online Pending, online Paid >30 hari tanpa presensi, OTS Paid 3 tiket),
--         PRFB (online Paid 5 tiket), dan 1 order unmapped (product_code NULL).
insert into public.orders
  (order_id, name, phone, product_code, product_name, product_parse_status, advertiser_code,
   event_type, batch, session, city, app_status, quantity, gross_amount, tax_amount, net_amount, source, created_at)
values
  ('p108-a-on-1', 'Peserta 1', '08111', 'PRFA', 'Perf Produk A', 'valid', '01', 'Seminar Offline', '10', 'S1', 'Solo', 'Paid', 2, 200000, 2000, 198000, 'orderonline', now()),
  ('p108-a-on-2', 'Peserta 2', '08112', 'PRFA', 'Perf Produk A', 'valid', '01', 'Seminar Offline', '10', 'S1', 'Solo', 'Pending', 1, 100000, 0, 100000, 'orderonline', now()),
  ('p108-a-old',  'Peserta Old', '08113', 'PRFA', 'Perf Produk A', 'valid', '01', 'Webinar Online', '10', 'S1', 'Solo', 'Paid', 4, 400000, 0, 400000, 'orderonline', now() - interval '45 days'),
  ('p108-a-ots',  'Peserta OTS', '08114', 'PRFA', 'Perf Produk A', 'valid', null, 'Seminar Offline', '10', 'S1', 'Solo', 'Paid', 3, 450000, 0, 450000, 'ots', now()),
  ('p108-b-on-1', 'Peserta B', '08115', 'PRFB', 'Perf Produk B', 'valid', '01', 'Webinar Online', '10', 'S1', 'Solo', 'Paid', 5, 500000, 0, 500000, 'orderonline', now()),
  ('p108-unmap',  'Peserta Unmap', '08116', null, null, 'invalid', null, null, null, null, null, 'Paid', 1, 99000, 0, 99000, 'orderonline', now());

-- Presensi: 1 tiket seminar hadir untuk p108-a-on-1 (dari 2 tiket), 3 tiket OTS hadir, webinar hadir untuk PRFB.
insert into public.attendance_events(order_id, attendance_type, source, ticket_no) values
  ('p108-a-on-1', 'seminar', 'seminar_qr', 1),
  ('p108-a-ots',  'seminar', 'seminar_ots', 1),
  ('p108-a-ots',  'seminar', 'seminar_ots', 2),
  ('p108-a-ots',  'seminar', 'seminar_ots', 3),
  ('p108-b-on-1', 'webinar', 'webinar_redirect', null);

-- 1. Developer melihat PRFA dengan p_source='orderonline': root = online, by_source = online & ots sekaligus.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"fd000000-0000-0000-0000-000000000011","role":"authenticated"}', true);

select is((public.dashboard_summary(p_product_code => 'PRFA', p_source => 'orderonline') ->> 'leads')::int, 3,
  'A108 root leads hanya orderonline');
select is((public.dashboard_summary(p_product_code => 'PRFA', p_source => 'orderonline') ->> 'paid_tickets')::int, 6,
  'A108 root paid_tickets menghitung order baru + lama (>30 hari)');
select is((public.dashboard_summary(p_product_code => 'PRFA', p_source => 'orderonline') ->> 'sudah_hadir')::int, 1,
  'A108 root sudah_hadir = 1 tiket seminar');
select is((public.dashboard_summary(p_product_code => 'PRFA', p_source => 'orderonline') ->> 'belum_hadir')::int, 1,
  'A108 root belum_hadir mengabaikan tiket retensi >30 hari tanpa presensi');
select is((public.dashboard_summary(p_product_code => 'PRFA', p_source => 'orderonline') -> 'by_source' -> 'orderonline' ->> 'paid_tickets')::int, 6,
  'A108 by_source.orderonline.paid_tickets akurat');
select is((public.dashboard_summary(p_product_code => 'PRFA', p_source => 'orderonline') -> 'by_source' -> 'ots' ->> 'paid_tickets')::int, 3,
  'A108 by_source.ots tetap terisi walau p_source=orderonline');
select is((public.dashboard_summary(p_product_code => 'PRFA', p_source => 'orderonline') -> 'by_source' -> 'ots' ->> 'sudah_hadir')::int, 3,
  'A108 by_source.ots.sudah_hadir akurat');
select is((public.dashboard_summary(p_product_code => 'PRFA', p_source => '') ->> 'paid_tickets')::int, 9,
  'A108 p_source string kosong tetap digabung (orderonline + ots)');

-- 2. Scoped user (hanya PRFA): tidak bisa melihat PRFB maupun unmapped.
select set_config('request.jwt.claims', '{"sub":"fd000000-0000-0000-0000-000000000012","role":"authenticated"}', true);

select is((public.dashboard_summary(p_product_code => 'PRFB') ->> 'leads')::int, 0,
  'A108 scoped user meminta PRFB -> fast-path nol');
select is((public.dashboard_summary(p_product_code => 'PRFB') -> 'by_source' -> 'orderonline' ->> 'paid')::int, 0,
  'A108 scoped user by_source PRFB tetap nol');
select is((public.dashboard_summary() ->> 'leads')::int, 4,
  'A108 scoped user Semua Produk hanya melihat PRFA (bukan PRFB atau unmapped)');
select is((public.dashboard_summary() -> 'by_source' -> 'ots' ->> 'paid_tickets')::int, 3,
  'A108 scoped user Semua Produk by_source.ots tetap terisolasi di PRFA');

-- 3. User tanpa izin & user nonaktif ditolak DF006; source tak dikenal ditolak DF011.
select set_config('request.jwt.claims', '{"sub":"fd000000-0000-0000-0000-000000000013","role":"authenticated"}', true);
select throws_ok($$select public.dashboard_summary()$$, 'DF006', 'FORBIDDEN', 'User tanpa operasional.dashboard ditolak');

select set_config('request.jwt.claims', '{"sub":"fd000000-0000-0000-0000-000000000014","role":"authenticated"}', true);
select throws_ok($$select public.dashboard_summary()$$, 'DF006', 'FORBIDDEN', 'User nonaktif ditolak');

select set_config('request.jwt.claims', '{"sub":"fd000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
select throws_ok($$select public.dashboard_summary(p_source => 'bogus')$$, 'DF011', 'INVALID_SOURCE', 'Source tak dikenal ditolak');

-- 4. Privilege boundary: anon tetap tidak boleh execute dashboard_summary (K61: cek via has_function_privilege).
reset role;
select is(
  has_function_privilege('anon', 'public.dashboard_summary(text,date,date,text,text,text,text,text,text,text)', 'execute'),
  false,
  'anon tidak memiliki hak EXECUTE pada dashboard_summary'
);
select is(public.schema_version(), 97, 'schema_version naik ke 97');

select * from finish();
rollback;
