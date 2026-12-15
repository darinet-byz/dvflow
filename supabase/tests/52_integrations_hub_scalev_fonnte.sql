-- pgTAP 52: Fase 1 Pusat Integrasi (Scalev Connections + CO Templates + Fonnte Devices Fail-Closed).
begin;
select plan(16);

-- 1. Schema version minimal 99
select cmp_ok(public.schema_version(), '>=', 99, 'schema_version minimal 99');

-- 2. Seluruh tabel baru ada & RLS aktif
select has_table('public', 'scalev_connections', 'tabel scalev_connections ada');
select has_table('public', 'scalev_co_templates', 'tabel scalev_co_templates ada');
select has_table('public', 'fonnte_devices', 'tabel fonnte_devices ada');
select has_table('public', 'product_fonnte_devices', 'tabel product_fonnte_devices ada');

-- 3. Hak akses anon & authenticated dicabut total pada tabel rahasia & trigger guard
select is(has_table_privilege('anon', 'public.scalev_connections', 'SELECT'), false, 'anon tidak boleh SELECT scalev_connections');
select is(has_table_privilege('authenticated', 'public.scalev_connections', 'SELECT'), false, 'authenticated tidak boleh SELECT scalev_connections');
select is(has_table_privilege('anon', 'public.fonnte_devices', 'SELECT'), false, 'anon tidak boleh SELECT fonnte_devices');
select is(has_table_privilege('authenticated', 'public.fonnte_devices', 'SELECT'), false, 'authenticated tidak boleh SELECT fonnte_devices');
select is(has_function_privilege('anon', 'public.guard_connection_slug_unique()', 'EXECUTE'), false, 'anon tidak boleh EXECUTE guard_connection_slug_unique');
select is(has_function_privilege('anon', 'public.guard_product_fonnte_device_cs()', 'EXECUTE'), false, 'anon tidak boleh EXECUTE guard_product_fonnte_device_cs');

-- 4. Slug OTS ditolak pada scalev_connections
select throws_ok(
  $$ insert into public.scalev_connections (name, slug, webhook_secret_encrypted, webhook_secret_hash)
     values ('Scalev Bad', 'OTS', 'enc', 'hash') $$,
  '23514',
  null,
  'slug OTS ditolak di scalev_connections'
);

-- 5. Anti-tabrakan slug lintas OrderOnline <-> Scalev
insert into public.orderonline_connections (name, slug, webhook_secret_encrypted, webhook_secret_hash)
values ('OO Toko Test', 'OO1', 'enc-oo', 'hash-oo');

select throws_ok(
  $$ insert into public.scalev_connections (name, slug, webhook_secret_encrypted, webhook_secret_hash)
     values ('Scalev Clash', 'OO1', 'enc-sc', 'hash-sc') $$,
  '23505',
  null,
  'scalev_connections menolak slug yang sudah dipakai orderonline_connections'
);

insert into public.scalev_connections (name, slug, webhook_secret_encrypted, webhook_secret_hash, platform_fee_percent)
values ('Scalev Toko 1', 'SC1', 'enc-sc1', 'hash-sc1', 1.5);

select throws_ok(
  $$ insert into public.orderonline_connections (name, slug, webhook_secret_encrypted, webhook_secret_hash)
     values ('OO Clash', 'SC1', 'enc-oo2', 'hash-oo2') $$,
  '23505',
  null,
  'orderonline_connections menolak slug yang sudah dipakai scalev_connections'
);

-- 6. Isolasi Fonnte: product_fonnte_devices hanya boleh menerima purpose='cs', menolak 'admin_bot'
insert into public.products (code, name, active)
values ('TSTP', 'Produk Tes Integrasi', true)
on conflict (code) do nothing;

insert into public.fonnte_devices (name, purpose, phone_number, token_encrypted, is_active)
values ('Bot Internal Test', 'admin_bot', '628111111111', 'enc-bot', true);

insert into public.fonnte_devices (name, purpose, phone_number, token_encrypted, is_active)
values ('CS Produk Test', 'cs', '628222222222', 'enc-cs', true);

select throws_ok(
  $$ insert into public.product_fonnte_devices (product_id, fonnte_device_id)
     values (
       (select id from public.products where code = 'TSTP'),
       (select id from public.fonnte_devices where name = 'Bot Internal Test')
     ) $$,
  'DF011',
  null,
  'product_fonnte_devices menolak device admin_bot'
);

insert into public.product_fonnte_devices (product_id, fonnte_device_id)
values (
  (select id from public.products where code = 'TSTP'),
  (select id from public.fonnte_devices where name = 'CS Produk Test')
);

select throws_ok(
  $$ update public.fonnte_devices set purpose = 'admin_bot' where name = 'CS Produk Test' $$,
  'DF015',
  null,
  'device CS yang sedang ditugaskan ke produk tidak boleh diubah ke admin_bot'
);

select * from finish();
rollback;
