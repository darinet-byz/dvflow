-- pgTAP: Fase 2 Integrasi Scalev Two-Stage Webhook → Master Order (A111)
-- Menguji: schema_version=100, provider column + OTS trigger, idempotensi scalev_webhook_events,
-- two-stage order.created → payment.received → order.status_changed, out-of-order protection,
-- preservasi product_raw & A58 reschedule/refund, historical Tax & Scalev Platform Fee snapshot,
-- dan keamanan hak akses anon/authenticated.
begin;
select plan(18);

-- 1. schema_version & keamanan privilege
select cmp_ok(public.schema_version(), '>=', 100, 'schema_version minimal 100');
select has_table('public', 'scalev_webhook_events', 'tabel scalev_webhook_events tersedia');
select is(has_table_privilege('anon', 'public.scalev_webhook_events', 'SELECT'), false, 'anon tidak boleh membaca scalev_webhook_events');
select is(has_function_privilege('anon', 'public.upsert_scalev_order(uuid, jsonb)', 'EXECUTE'), false, 'anon tidak boleh mengeksekusi upsert_scalev_order');
select is(has_function_privilege('authenticated', 'public.upsert_scalev_order(uuid, jsonb)', 'EXECUTE'), false, 'authenticated tidak boleh mengeksekusi upsert_scalev_order');

-- Setup koneksi Scalev & rule pajak VA BCA
insert into public.scalev_connections (id, name, slug, active, webhook_secret_encrypted, webhook_secret_hash, platform_fee_percent)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
  'Toko Scalev Utama',
  'SCV1',
  true,
  'enc.secret',
  'hash-scv1',
  1.500
);

delete from public.payment_fee_rules where identifier_normalized = 'va_bca';
insert into public.payment_fee_rules (name, identifier, fee_type, fee_value, fee_flat_value, platform_fee_applies, active)
values ('VA BCA Scalev', 'va_bca', 'flat', 4000, 0, true, true);

-- 2. Tahap 1: order.created → Pending + namespace SCV1- + source='orderonline' + provider='scalev'
select is(
  (public.upsert_scalev_order(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
    jsonb_build_object(
      'eventName', 'order.created',
      'eventUniqueId', 'evt-scv-001',
      'scalevOrderUuid', '01948092-9b80-7f91-b23d-1a8686278331',
      'rawOrderId', '250130JQHFZG',
      'secretSlug', 'slug_abc',
      'variantUniqueId', 'variant_Wifko5',
      'customerName', 'Budi Santoso',
      'phone', '628112345678',
      'email', 'budi@example.com',
      'productRaw', 'MTIX01SO60 - S1 - Tegal',
      'parse', jsonb_build_object(
        'status', 'valid',
        'productCode', 'MTIX',
        'productName', 'Master Tiktok',
        'advertiserCode', '01',
        'advertiserName', 'Zul',
        'eventType', 'Seminar Offline',
        'batch', '60',
        'session', 'S1',
        'city', 'Tegal'
      ),
      'rawStatus', 'pending',
      'appStatus', 'Pending',
      'paymentMethod', 'bank_transfer',
      'paymentIdentifier', 'bank_transfer',
      'grossAmount', 200000,
      'productPrice', 200000,
      'quantity', 2,
      'paymentLinkUrl', 'https://pay.scalev.id/inv/123'
    )
  ) ->> 'order_id'),
  'SCV1-250130JQHFZG',
  'order.created menerapkan namespace kode toko SCV1-'
);

select is(
  (select source || ':' || provider || ':' || app_status || ':' || product_parse_status
     from public.orders where order_id = 'SCV1-250130JQHFZG'),
  'orderonline:scalev:Pending:valid',
  'order Scalev menyatu ke source=orderonline (Via Iklan) dengan provider=scalev'
);

-- 3. Idempotensi ketat: retry eventUniqueId yang sama tidak memproses ulang
select is(
  (public.upsert_scalev_order(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
    jsonb_build_object(
      'eventName', 'order.created',
      'eventUniqueId', 'evt-scv-001',
      'scalevOrderUuid', '01948092-9b80-7f91-b23d-1a8686278331',
      'rawOrderId', '250130JQHFZG',
      'rawStatus', 'pending',
      'appStatus', 'Pending',
      'grossAmount', 999999
    )
  ) ->> 'duplicate'),
  'true',
  'duplicate eventUniqueId langsung ditandai duplicate tanpa menimpa nominal'
);

select is(
  (select gross_amount from public.orders where order_id = 'SCV1-250130JQHFZG'),
  200000.00::numeric,
  'nominal order tidak berubah akibat duplicate event'
);

-- 4. Tahap 2: payment.received tanpa orderlines → Paid, product_raw & parse terjaga, Tax & Platform Fee dihitung
select is(
  (public.upsert_scalev_order(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
    jsonb_build_object(
      'eventName', 'payment.received',
      'eventUniqueId', 'evt-scv-002',
      'scalevOrderUuid', '01948092-9b80-7f91-b23d-1a8686278331',
      'rawOrderId', '250130JQHFZG',
      'rawStatus', 'paid',
      'appStatus', 'Paid',
      'paymentMethod', 'va_bca',
      'paymentProvider', 'Bank Central Asia',
      'paymentIdentifier', 'va_bca',
      'paidAt', '2025-01-29T20:30:14Z'
    )
  ) ->> 'action'),
  'updated',
  'payment.received memperbarui order eksisting by scalev_order_uuid'
);

select is(
  (select app_status || '|' || product_raw || '|' || product_code || '|' || payment_method || '|' || tax_mapping_status
     from public.orders where order_id = 'SCV1-250130JQHFZG'),
  'Paid|MTIX01SO60 - S1 - Tegal|MTIX|va_bca|mapped',
  'payment.received menjaga product_raw dan memperbarui payment_method & tax_mapping_status'
);

-- Tax flat 4000 + Scalev platform fee 1.5% * 200000 = 3000 → net = 193000
select is(
  (select tax_amount::text || '|' || platform_fee_amount::text || '|' || net_amount::text
     from public.orders where order_id = 'SCV1-250130JQHFZG'),
  '4000.00|3000.00|193000.00',
  'Tax VA BCA (4000) + Scalev Platform Fee koneksi (1.5% = 3000) → Net 193000'
);

-- 5. A58 Reschedule tidak ditimpa webhook order.status_changed berikutnya
update public.orders
   set event_batch = '61', event_session = 'S2', event_city = 'Semarang'
 where order_id = 'SCV1-250130JQHFZG';

select is(
  (public.upsert_scalev_order(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
    jsonb_build_object(
      'eventName', 'order.status_changed',
      'eventUniqueId', 'evt-scv-003',
      'scalevOrderUuid', '01948092-9b80-7f91-b23d-1a8686278331',
      'rawOrderId', '250130JQHFZG',
      'rawStatus', 'canceled',
      'appStatus', 'Cancelled'
    )
  ) ->> 'app_status'),
  'Cancelled',
  'order.status_changed canceled mengubah status menjadi Cancelled'
);

select is(
  (select event_batch || ':' || event_session || ':' || event_city
     from public.orders where order_id = 'SCV1-250130JQHFZG'),
  '61:S2:Semarang',
  'webhook Scalev tidak menimpa data reschedule A58'
);

-- 6. Out-of-order: payment.received tiba duluan, lalu order.created menyusul → status tetap Paid
select is(
  (public.upsert_scalev_order(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
    jsonb_build_object(
      'eventName', 'payment.received',
      'eventUniqueId', 'evt-scv-ooo-1',
      'scalevOrderUuid', '01948092-9b80-7f91-b23d-outoforder0001',
      'rawOrderId', '250130OOO001',
      'rawStatus', 'paid',
      'appStatus', 'Paid',
      'paymentMethod', 'va_bca',
      'paymentIdentifier', 'va_bca'
    )
  ) ->> 'action'),
  'inserted',
  'payment.received out-of-order membuat baris awal Paid'
);

select is(
  (public.upsert_scalev_order(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
    jsonb_build_object(
      'eventName', 'order.created',
      'eventUniqueId', 'evt-scv-ooo-2',
      'scalevOrderUuid', '01948092-9b80-7f91-b23d-outoforder0001',
      'rawOrderId', '250130OOO001',
      'customerName', 'Siti Aminah',
      'productRaw', 'MTIX01SO60 - S1 - Tegal',
      'parse', jsonb_build_object(
        'status', 'valid',
        'productCode', 'MTIX',
        'productName', 'Master Tiktok',
        'advertiserCode', '01',
        'advertiserName', 'Zul',
        'eventType', 'Seminar Offline',
        'batch', '60',
        'session', 'S1',
        'city', 'Tegal'
      ),
      'rawStatus', 'pending',
      'appStatus', 'Pending',
      'grossAmount', 100000,
      'productPrice', 100000
    )
  ) ->> 'app_status'),
  'Paid',
  'order.created yang menyusul TIDAK menurunkan Paid kembali ke Pending'
);

select is(
  (select name || '|' || product_parse_status || '|' || net_amount::text
     from public.orders where order_id = 'SCV1-250130OOO001'),
  'Siti Aminah|valid|94500.00',
  'order.created out-of-order tetap melengkapi nama, parse valid, dan menghitung ulang tax+platform fee (100000 - 4000 - 1500)'
);

-- 7. Trigger OTS otomatis mengisi provider = 'ots'
insert into public.orders (order_id, source, app_status, gross_amount, product_parse_status)
values ('OTS-999999', 'ots', 'Paid', 50000, 'valid');

select is(
  (select provider from public.orders where order_id = 'OTS-999999'),
  'ots',
  'trigger INSERT otomatis menetapkan provider=ots untuk order source=ots'
);

select * from finish();
rollback;
