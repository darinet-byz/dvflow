-- 20261215150000_scalev_webhook_orders — Fase 2 Integrasi Scalev (Two-Stage Webhook → Master Order).
--
-- Menambahkan dukungan ingestion order & pembayaran Scalev ke `public.orders` secara idempoten
-- tanpa memecah laporan eksisting:
--   1. `orders.source` TETAP `'orderonline'` untuk order Scalev agar menyatu otomatis di grup
--      "Via Iklan" pada seluruh 15+ RPC laporan (Dashboard A108, Report Spend A109, Performa,
--      Presensi, Tax Report); identitas platform dipisahkan di kolom baru `orders.provider`
--      (`'orderonline' | 'scalev' | 'ots'`).
--   2. Kolom metadata & transparansi biaya Scalev pada `public.orders`:
--      `scalev_connection_id`, `scalev_order_uuid`, `scalev_variant_unique_id`, `scalev_secret_slug`,
--      `payment_link_url`, `scalev_service_fee`, `scalev_payment_fee`, `scalev_other_income`.
--   3. Tabel `public.scalev_webhook_events` (`unique_id text primary key`) untuk idempotensi ketat.
--   4. RPC `public.upsert_scalev_order(p_connection_id, p_payload)` yang menangani:
--      - Tahap 1 (`order.created`), Tahap 2 (`payment.received`), Tahap 3 (`order.status_changed`);
--      - Out-of-order (`payment.received` tiba lebih dulu sebelum `order.created`) tanpa downgrade Paid;
--      - Preservasi `product_raw` & hasil parse saat `payment.received` tidak membawa `orderlines`;
--      - Kepatuhan penuh Reschedule & Manual Refund (`A58`) dan historical Tax/Platform Fee snapshot (`K10`).
--   5. Memperbarui `orders_page` dan `export_orders_page` agar menyertakan `provider` & `payment_link_url`.

create or replace function public.schema_version() returns integer
language sql immutable set search_path = pg_catalog as $$ select 100 $$;

-- ---------------------------------------------------------------------------
-- 1. Kolom platform & metadata Scalev pada public.orders
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists provider text not null default 'orderonline',
  add column if not exists scalev_connection_id uuid references public.scalev_connections(id) on delete set null,
  add column if not exists scalev_order_uuid text,
  add column if not exists scalev_variant_unique_id text,
  add column if not exists scalev_secret_slug text,
  add column if not exists payment_link_url text,
  add column if not exists scalev_service_fee numeric(18, 2),
  add column if not exists scalev_payment_fee numeric(18, 2),
  add column if not exists scalev_other_income numeric(18, 2);

-- Backfill order OTS eksisting agar provider konsisten `'ots'`.
update public.orders
   set provider = 'ots'
 where source = 'ots'
   and provider <> 'ots';

alter table public.orders
  drop constraint if exists orders_provider_check;

alter table public.orders
  add constraint orders_provider_check check (provider in ('orderonline', 'scalev', 'ots'));

-- Trigger ringan agar INSERT OTS di masa depan otomatis mengisi provider = 'ots'
-- tanpa perlu menyentuh definisi RPC save_ots_registration.
create or replace function public.sync_orders_provider_on_insert()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if new.source = 'ots' then
    new.provider := 'ots';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_orders_sync_provider on public.orders;
create trigger trg_orders_sync_provider
  before insert on public.orders
  for each row execute function public.sync_orders_provider_on_insert();

create unique index if not exists idx_orders_scalev_order_uuid_unique
  on public.orders (scalev_connection_id, scalev_order_uuid)
  where scalev_order_uuid is not null;

create index if not exists idx_orders_scalev_connection_id
  on public.orders (scalev_connection_id)
  where scalev_connection_id is not null;

create index if not exists idx_orders_provider
  on public.orders (provider);

-- ---------------------------------------------------------------------------
-- 2. Tabel idempotensi event webhook Scalev (`unique_id`)
-- ---------------------------------------------------------------------------
create table if not exists public.scalev_webhook_events (
  unique_id text primary key,
  scalev_connection_id uuid not null references public.scalev_connections(id) on delete cascade,
  event_name text not null,
  scalev_order_uuid text,
  order_id text,
  outcome text not null default 'accepted',
  received_at timestamptz not null default now(),
  constraint scalev_webhook_events_uid_check check (length(btrim(unique_id)) between 1 and 200),
  constraint scalev_webhook_events_event_check check (length(btrim(event_name)) between 1 and 100)
);

create index if not exists idx_scalev_webhook_events_conn_time
  on public.scalev_webhook_events (scalev_connection_id, received_at desc);

alter table public.scalev_webhook_events enable row level security;
revoke all on table public.scalev_webhook_events from public, anon, authenticated;
grant all on table public.scalev_webhook_events to service_role;

-- ---------------------------------------------------------------------------
-- 3. RPC upsert_scalev_order (Two-Stage + Out-of-Order + A58 + K10)
-- ---------------------------------------------------------------------------
create or replace function public.upsert_scalev_order(p_connection_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $function$
declare
  v_conn record;
  v_event_name text;
  v_event_unique_id text;
  v_existing_event record;

  v_scalev_order_uuid text;
  v_raw_order_id text;
  v_effective_order_id text;
  v_secret_slug text;
  v_variant_unique_id text;
  v_payment_link_url text;

  v_name text;
  v_phone text;
  v_email text;
  v_product_raw text;
  v_raw_status text;
  v_app_status text;
  v_provider_status text;
  v_payment_method text;
  v_payment_provider text;
  v_payment_identifier text;

  v_gross numeric(18, 2);
  v_product_price numeric(18, 2);
  v_service_fee numeric(18, 2);
  v_payment_fee numeric(18, 2);
  v_other_income numeric(18, 2);
  v_quantity integer;
  v_source_created_at timestamptz;
  v_source_updated_at timestamptz;
  v_payload_paid_at timestamptz;
  v_parse jsonb;

  v_existing public.orders;
  v_found_existing boolean := false;
  v_inserted boolean := false;
  v_action text;
  v_previous_app_status text := null;
  v_mapping_kept boolean := false;
  v_status_preserved boolean := false;

  v_effective_gross numeric(18, 2);
  v_fee_base numeric(18, 2);
  v_identifier_normalized text;
  v_effective_identifier text;
  v_rule_id uuid;
  v_rule_name text;
  v_rule_type text;
  v_rule_value numeric(18, 4);
  v_rule_flat numeric(18, 4);
  v_rule_platform boolean;
  v_rule_etax_type text;
  v_rule_etax_value numeric(18, 4);
  v_has_rule boolean;

  v_recalculate boolean;
  v_tax numeric(18, 2);
  v_etax numeric(18, 2);
  v_pf numeric(18, 2);
  v_pf_pct numeric(9, 4);
  v_net numeric(18, 2);
  v_tax_status text;
  v_snap_id uuid;
  v_snap_name text;
  v_snap_type text;
  v_snap_value numeric(18, 4);
  v_snap_flat numeric(18, 4);
  v_snap_etax_type text;
  v_snap_etax_value numeric(18, 4);
  v_paid_at timestamptz;
begin
  if p_connection_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;

  select id, name, slug, platform_fee_percent
    into v_conn
    from public.scalev_connections
   where id = p_connection_id and active
   for share;
  if not found then
    raise exception using errcode = 'DF006', message = 'FORBIDDEN';
  end if;

  v_event_name := nullif(btrim(p_payload ->> 'eventName'), '');
  v_event_unique_id := nullif(btrim(p_payload ->> 'eventUniqueId'), '');
  if v_event_name is null or length(v_event_name) > 100 then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;
  if v_event_unique_id is not null and length(v_event_unique_id) > 200 then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;

  -- Idempotensi ketat berdasarkan event.unique_id dari Scalev.
  if v_event_unique_id is not null then
    select order_id, outcome into v_existing_event
      from public.scalev_webhook_events
     where unique_id = v_event_unique_id;
    if found then
      update public.scalev_connections set last_received_at = now() where id = p_connection_id;
      return jsonb_build_object(
        'order_id', v_existing_event.order_id,
        'action', 'duplicate',
        'duplicate', true,
        'mapping_kept', false
      );
    end if;
  end if;

  v_scalev_order_uuid := nullif(btrim(p_payload ->> 'scalevOrderUuid'), '');
  v_raw_order_id := nullif(btrim(p_payload ->> 'rawOrderId'), '');
  v_raw_status := nullif(btrim(p_payload ->> 'rawStatus'), '');
  v_app_status := nullif(btrim(p_payload ->> 'appStatus'), '');

  if (v_scalev_order_uuid is null and v_raw_order_id is null)
     or v_raw_status is null
     or v_app_status is null then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;
  if length(coalesce(v_scalev_order_uuid, '')) > 100
     or length(coalesce(v_raw_order_id, '')) > 58
     or length(v_raw_status) > 32 then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;
  if v_app_status not in ('Pending', 'Paid', 'Cancelled') then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;
  v_provider_status := v_app_status;

  if p_payload ->> 'grossAmount' is not null then
    begin
      v_gross := round((p_payload ->> 'grossAmount')::numeric, 2);
    exception when others then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end;
    if v_gross < 0 or v_gross > 9999999999999999.99 then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end if;
  end if;

  if p_payload ->> 'productPrice' is not null then
    begin
      v_product_price := round((p_payload ->> 'productPrice')::numeric, 2);
    exception when others then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end;
    if v_product_price < 0 then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end if;
  end if;

  if p_payload ->> 'serviceFee' is not null then
    begin
      v_service_fee := round((p_payload ->> 'serviceFee')::numeric, 2);
    exception when others then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end;
  end if;
  if p_payload ->> 'paymentFee' is not null then
    begin
      v_payment_fee := round((p_payload ->> 'paymentFee')::numeric, 2);
    exception when others then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end;
  end if;
  if p_payload ->> 'otherIncome' is not null then
    begin
      v_other_income := round((p_payload ->> 'otherIncome')::numeric, 2);
    exception when others then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end;
  end if;

  if jsonb_typeof(p_payload -> 'quantity') = 'number' then
    begin
      v_quantity := (p_payload ->> 'quantity')::integer;
    exception when others then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end;
    if (p_payload ->> 'quantity')::numeric <> v_quantity or v_quantity < 1 or v_quantity > 10000 then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end if;
  elsif coalesce(jsonb_typeof(p_payload -> 'quantity'), 'null') <> 'null' then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;

  v_name := nullif(btrim(p_payload ->> 'customerName'), '');
  v_phone := nullif(btrim(p_payload ->> 'phone'), '');
  v_email := nullif(btrim(p_payload ->> 'email'), '');
  v_product_raw := nullif(btrim(p_payload ->> 'productRaw'), '');
  v_payment_method := nullif(btrim(p_payload ->> 'paymentMethod'), '');
  v_payment_provider := nullif(btrim(p_payload ->> 'paymentProvider'), '');
  v_payment_identifier := nullif(btrim(p_payload ->> 'paymentIdentifier'), '');
  v_secret_slug := nullif(btrim(p_payload ->> 'secretSlug'), '');
  v_variant_unique_id := nullif(btrim(p_payload ->> 'variantUniqueId'), '');
  v_payment_link_url := nullif(btrim(p_payload ->> 'paymentLinkUrl'), '');

  if length(coalesce(v_name, '')) > 200
     or length(coalesce(v_phone, '')) > 32
     or length(coalesce(v_email, '')) > 200
     or length(coalesce(v_product_raw, '')) > 200
     or length(coalesce(v_payment_method, '')) > 100
     or length(coalesce(v_payment_provider, '')) > 100
     or length(coalesce(v_payment_identifier, '')) > 200
     or length(coalesce(v_secret_slug, '')) > 200
     or length(coalesce(v_variant_unique_id, '')) > 120
     or length(coalesce(v_payment_link_url, '')) > 500 then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;

  begin
    v_source_created_at := nullif(btrim(p_payload ->> 'sourceCreatedAt'), '')::timestamptz;
    v_source_updated_at := nullif(btrim(p_payload ->> 'sourceUpdatedAt'), '')::timestamptz;
    v_payload_paid_at := nullif(btrim(p_payload ->> 'paidAt'), '')::timestamptz;
  exception when others then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end;

  v_parse := case when jsonb_typeof(p_payload -> 'parse') = 'object' then p_payload -> 'parse' else null end;
  if v_product_raw is not null and v_parse is null then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;

  -- Namespace kode toko untuk anti-tabrakan antar toko OrderOnline & Scalev.
  if v_raw_order_id is not null then
    if v_raw_order_id like (v_conn.slug || '-%') then
      v_effective_order_id := v_raw_order_id;
    else
      v_effective_order_id := v_conn.slug || '-' || v_raw_order_id;
    end if;
    if length(v_effective_order_id) > 64 then
      raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
    end if;
  end if;

  -- Cari order eksisting: prioritaskan (scalev_connection_id, scalev_order_uuid),
  -- fallback ke effective order_id.
  if v_scalev_order_uuid is not null then
    select * into v_existing
      from public.orders
     where scalev_connection_id = p_connection_id
       and scalev_order_uuid = v_scalev_order_uuid
     for update;
    v_found_existing := found;
  end if;

  if not v_found_existing and v_effective_order_id is not null then
    select * into v_existing
      from public.orders
     where order_id = v_effective_order_id
     for update;
    v_found_existing := found;
  end if;

  if not v_found_existing then
    -- Out-of-order: payment.received / order.status_changed bisa tiba lebih dulu.
    -- Bila raw_order_id kosong namun scalev_order_uuid ada, pakai potongan UUID yang deterministik.
    if v_effective_order_id is null then
      v_effective_order_id := v_conn.slug || '-' || left(replace(v_scalev_order_uuid, '-', ''), 32);
    end if;

    insert into public.orders (
      order_id, source, provider, scalev_connection_id, scalev_order_uuid, raw_order_id,
      app_status, gross_amount, product_parse_status
    )
    values (
      v_effective_order_id, 'orderonline', 'scalev', p_connection_id, v_scalev_order_uuid,
      coalesce(v_raw_order_id, v_scalev_order_uuid),
      v_app_status, coalesce(v_gross, 0), 'invalid'
    )
    on conflict (order_id) do nothing
    returning true into v_inserted;
    v_inserted := coalesce(v_inserted, false);

    select * into v_existing from public.orders where order_id = v_effective_order_id for update;
  end if;

  -- Guard keras: tidak boleh menimpa order OTS atau order milik provider OrderOnline.
  if v_existing.source = 'ots' or v_existing.provider <> 'scalev' then
    raise exception using errcode = 'DF014', message = 'INVALID_PAYLOAD';
  end if;

  v_effective_order_id := v_existing.order_id;
  v_previous_app_status := case when v_inserted then null else v_existing.app_status end;

  -- Out-of-order guard: bila `payment.received` (Paid) atau `Cancelled` tiba lebih dulu,
  -- `order.created` yang menyusul (Pending) TIDAK BOLEH menurunkan status menjadi Pending.
  if not v_inserted and v_event_name = 'order.created'
     and v_app_status = 'Pending'
     and v_existing.app_status in ('Paid', 'Cancelled', 'Refund') then
    v_app_status := v_existing.app_status;
    v_provider_status := case when v_existing.app_status = 'Refund' then 'Paid' else v_existing.app_status end;
    v_raw_status := coalesce(v_existing.raw_status, v_raw_status);
    v_status_preserved := true;
  end if;

  -- A58: Refund adalah keputusan manual. Webhook berikutnya tidak boleh membatalkan Refund.
  if v_existing.app_status = 'Refund' then
    v_app_status := 'Refund';
    if not v_status_preserved then
      update public.order_refunds
         set previous_status = v_provider_status
       where order_id = v_effective_order_id and reverted_at is null;
    end if;
  end if;

  -- A17: pertahankan mapping valid bila parse ulang gagal untuk product_raw yang sama.
  if not v_inserted and v_parse is not null and coalesce(v_parse ->> 'status', '') <> 'valid'
     and v_existing.product_parse_status = 'valid'
     and lower(btrim(coalesce(v_product_raw, ''))) = lower(btrim(coalesce(v_existing.product_raw, ''))) then
    v_parse := null;
    v_mapping_kept := true;
  end if;

  v_action := case when v_inserted then 'inserted' else 'updated' end;

  -- Kalkulasi Tax & Scalev Platform Fee (historical snapshot K10).
  v_effective_gross := coalesce(v_gross, v_existing.gross_amount, 0);
  v_fee_base := coalesce(v_product_price, v_effective_gross);
  v_identifier_normalized := public.normalize_payment_identifier(v_payment_identifier);
  v_effective_identifier := coalesce(v_identifier_normalized, v_existing.payment_identifier_normalized);

  select r.id, r.name, r.fee_type, r.fee_value, r.platform_fee_applies,
         r.epayment_tax_type, r.epayment_tax_value, r.fee_flat_value
    into v_rule_id, v_rule_name, v_rule_type, v_rule_value, v_rule_platform,
         v_rule_etax_type, v_rule_etax_value, v_rule_flat
    from public.payment_fee_rules r
   where r.active
     and r.identifier_normalized = v_effective_identifier
   limit 1;
  v_has_rule := found;

  v_recalculate :=
    v_inserted
    or (v_identifier_normalized is not null
        and v_identifier_normalized is distinct from v_existing.payment_identifier_normalized)
    or (v_gross is not null and v_gross is distinct from v_existing.gross_amount)
    or (v_existing.tax_mapping_status = 'unmapped' and v_has_rule)
    or (v_app_status = 'Paid' and v_existing.app_status is distinct from 'Paid')
    or (v_conn.platform_fee_percent > 0 and v_provider_status = 'Paid' and coalesce(v_existing.platform_fee_amount, 0) = 0);

  if v_recalculate then
    if v_has_rule then
      v_tax := public.calc_epayment_fee(v_effective_gross, v_rule_type, v_rule_value, v_rule_flat);
      v_etax := public.calc_epayment_tax_amount(v_tax, v_rule_etax_type, v_rule_etax_value);
      v_pf_pct := case when v_rule_platform then v_conn.platform_fee_percent else null end;
      v_pf := case
        when v_rule_platform and v_provider_status = 'Paid' and coalesce(v_pf_pct, 0) > 0
          then round(v_fee_base * v_pf_pct / 100, 2)
        else 0
      end;
      v_net := round(v_effective_gross - v_tax - v_etax - v_pf, 2);
      v_snap_etax_type := v_rule_etax_type;
      v_snap_etax_value := v_rule_etax_value;
      v_tax_status := 'mapped';
      v_snap_id := v_rule_id;
      v_snap_name := v_rule_name;
      v_snap_type := v_rule_type;
      v_snap_value := v_rule_value;
      v_snap_flat := v_rule_flat;
    else
      v_tax := 0;
      v_etax := 0;
      v_pf_pct := case when v_conn.platform_fee_percent > 0 then v_conn.platform_fee_percent else null end;
      v_pf := case
        when v_provider_status = 'Paid' and v_conn.platform_fee_percent > 0
          then round(v_fee_base * v_conn.platform_fee_percent / 100, 2)
        else 0
      end;
      v_net := round(v_effective_gross - v_pf, 2);
      v_snap_etax_type := null;
      v_snap_etax_value := null;
      v_tax_status := 'unmapped';
      v_snap_id := null;
      v_snap_name := null;
      v_snap_type := null;
      v_snap_value := null;
      v_snap_flat := null;
    end if;
  else
    v_tax := v_existing.tax_amount;
    v_etax := v_existing.epayment_tax_amount;
    v_pf := v_existing.platform_fee_amount;
    v_pf_pct := v_existing.platform_fee_percent_snapshot;
    v_snap_etax_type := v_existing.epayment_tax_type_snapshot;
    v_snap_etax_value := v_existing.epayment_tax_value_snapshot;
    v_net := v_existing.net_amount;
    v_tax_status := v_existing.tax_mapping_status;
    v_snap_id := v_existing.fee_rule_id;
    v_snap_name := v_existing.fee_rule_name_snapshot;
    v_snap_type := v_existing.fee_type_snapshot;
    v_snap_value := v_existing.fee_value_snapshot;
    v_snap_flat := v_existing.fee_flat_value_snapshot;
  end if;

  v_paid_at := v_existing.paid_at;
  if v_provider_status = 'Paid' and v_paid_at is null then
    v_paid_at := coalesce(v_payload_paid_at, now());
  end if;

  -- `event_batch/event_session/event_city` SENGAJA tidak disentuh agar Reschedule A58 tetap utuh.
  -- `product_raw` & dimensi produk hanya ditulis bila `v_parse is not null` agar `payment.received`
  -- yang tidak membawa `orderlines` TIDAK menghapus hasil parsing Tahap 1.
  update public.orders set
    name = coalesce(v_name, name),
    phone = coalesce(v_phone, phone),
    email = coalesce(v_email, email),
    raw_order_id = coalesce(v_raw_order_id, raw_order_id),
    scalev_connection_id = p_connection_id,
    scalev_order_uuid = coalesce(v_scalev_order_uuid, scalev_order_uuid),
    scalev_variant_unique_id = coalesce(v_variant_unique_id, scalev_variant_unique_id),
    scalev_secret_slug = coalesce(v_secret_slug, scalev_secret_slug),
    payment_link_url = coalesce(v_payment_link_url, payment_link_url),
    scalev_service_fee = coalesce(v_service_fee, scalev_service_fee),
    scalev_payment_fee = coalesce(v_payment_fee, scalev_payment_fee),
    scalev_other_income = coalesce(v_other_income, scalev_other_income),
    product_raw = case when v_parse is not null then v_product_raw else product_raw end,
    product_parse_status = case
      when v_parse is null then product_parse_status
      when v_parse ->> 'status' = 'valid' then 'valid'
      else 'invalid'
    end,
    product_code = case when v_parse is null then product_code else nullif(btrim(v_parse ->> 'productCode'), '') end,
    product_name = case when v_parse is null then product_name else nullif(btrim(v_parse ->> 'productName'), '') end,
    advertiser_code = case when v_parse is null then advertiser_code else nullif(btrim(v_parse ->> 'advertiserCode'), '') end,
    advertiser_name = case when v_parse is null then advertiser_name else nullif(btrim(v_parse ->> 'advertiserName'), '') end,
    event_type = case when v_parse is null then event_type else nullif(btrim(v_parse ->> 'eventType'), '') end,
    batch = case when v_parse is null then batch else nullif(btrim(v_parse ->> 'batch'), '') end,
    session = case when v_parse is null then session else nullif(btrim(v_parse ->> 'session'), '') end,
    city = case when v_parse is null then city else nullif(btrim(v_parse ->> 'city'), '') end,
    raw_status = v_raw_status,
    app_status = v_app_status,
    payment_method = coalesce(v_payment_method, payment_method),
    payment_provider = coalesce(v_payment_provider, payment_provider),
    payment_identifier = coalesce(v_payment_identifier, payment_identifier),
    payment_identifier_normalized = coalesce(v_identifier_normalized, payment_identifier_normalized),
    gross_amount = v_effective_gross,
    quantity = coalesce(v_quantity, quantity),
    tax_amount = v_tax,
    net_amount = v_net,
    tax_mapping_status = v_tax_status,
    fee_rule_id = v_snap_id,
    fee_rule_name_snapshot = v_snap_name,
    fee_type_snapshot = v_snap_type,
    fee_value_snapshot = v_snap_value,
    fee_flat_value_snapshot = v_snap_flat,
    epayment_tax_amount = v_etax,
    epayment_tax_type_snapshot = v_snap_etax_type,
    epayment_tax_value_snapshot = v_snap_etax_value,
    platform_fee_amount = v_pf,
    platform_fee_percent_snapshot = v_pf_pct,
    source_created_at = coalesce(v_source_created_at, source_created_at),
    source_updated_at = coalesce(v_source_updated_at, source_updated_at),
    paid_at = v_paid_at
  where order_id = v_effective_order_id;

  if v_event_unique_id is not null then
    insert into public.scalev_webhook_events (
      unique_id, scalev_connection_id, event_name, scalev_order_uuid, order_id, outcome
    )
    values (
      v_event_unique_id, p_connection_id, v_event_name, v_scalev_order_uuid, v_effective_order_id, 'accepted'
    )
    on conflict (unique_id) do nothing;
  end if;

  update public.scalev_connections set last_received_at = now() where id = p_connection_id;

  return jsonb_build_object(
    'order_id', v_effective_order_id,
    'action', v_action,
    'duplicate', false,
    'mapping_kept', v_mapping_kept,
    'app_status', v_app_status,
    'previous_app_status', v_previous_app_status
  );
end;
$function$;

revoke all on function public.upsert_scalev_order(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.upsert_scalev_order(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Perbarui orders_page & export_orders_page agar menyertakan provider & payment_link_url
--    (signature identik 16 parameter — tanpa overload baru).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.orders_page(
  p_search text DEFAULT NULL::text,
  p_date_from date DEFAULT NULL::date,
  p_date_to date DEFAULT NULL::date,
  p_product_code text DEFAULT NULL::text,
  p_advertiser_code text DEFAULT NULL::text,
  p_event_type text DEFAULT NULL::text,
  p_batch text DEFAULT NULL::text,
  p_session text DEFAULT NULL::text,
  p_city text DEFAULT NULL::text,
  p_app_status text DEFAULT NULL::text,
  p_payment_method text DEFAULT NULL::text,
  p_sort text DEFAULT 'created_at'::text,
  p_sort_dir text DEFAULT 'desc'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 50,
  p_source text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_filter text := $q$
      ($1::text is null or (
             o.order_id ilike $1::text
          or o.name      ilike $1::text
          or o.phone     ilike $1::text
          or o.product_raw ilike $1::text
          or o.product_name ilike $1::text
          or o.advertiser_name ilike $1::text
          or o.batch     ilike $1::text
          or o.session   ilike $1::text
          or o.city      ilike $1::text
      ))
      and ($2::date is null or coalesce(o.source_created_at, o.created_at) >= ($2::date::timestamp at time zone 'Asia/Jakarta'))
      and ($3::date is null or coalesce(o.source_created_at, o.created_at) < (($3::date + 1)::timestamp at time zone 'Asia/Jakarta'))
      and ($4::text is null or o.product_code = $4::text)
      and ($5::text is null or o.advertiser_code = $5::text)
      and ($6::text is null or o.event_type = $6::text)
      and ($7::text is null or public.normalize_batch(o.batch) = public.normalize_batch($7::text))
      and ($8::text is null or o.session = $8::text)
      and ($9::text is null or lower(btrim(o.city)) = lower(btrim($9::text)))
      and ($10::text is null or o.app_status = $10::text)
      and ($11::text is null or lower(btrim(o.payment_method)) = lower(btrim($11::text)))
  $q$;
  v_columns text :=
    'o.source, o.provider, o.payment_link_url, o.id, o.order_id, o.name, o.phone, o.email,
     o.product_raw, o.product_parse_status, o.product_code, o.product_name,
     o.advertiser_code, o.advertiser_name, o.event_type, o.batch, o.session, o.city,
     o.event_batch, o.event_session, o.event_city,
     o.effective_batch, o.effective_session, o.effective_city,
     (o.event_batch is not null or o.event_session is not null or o.event_city is not null) as rescheduled,
     o.raw_status, o.app_status,
     o.payment_method, o.payment_provider, o.payment_identifier,
     o.gross_amount, o.tax_amount, o.net_amount, o.tax_mapping_status,
     o.epayment_tax_amount, o.platform_fee_amount,
     o.epayment_tax_type_snapshot, o.epayment_tax_value_snapshot, o.platform_fee_percent_snapshot,
     o.fee_rule_name_snapshot, o.fee_type_snapshot, o.fee_value_snapshot,
     o.source_created_at, o.source_updated_at,
     o.created_at, o.paid_at, o.updated_at';
  v_sort_expr text;
  v_search text;
  v_base text;
  v_limit integer;
  v_offset integer;
  v_result jsonb;
begin
  if nullif(btrim(p_source), '') is not null and p_source not in ('orderonline', 'ots') then
    raise exception using errcode = 'DF011', message = 'INVALID_SOURCE';
  end if;

  if nullif(btrim(p_source), '') is not null then
    v_filter := '(' || v_filter || ') and o.source = ' || quote_literal(p_source);
  end if;
  if not public.has_permission('operasional.order') then raise exception using errcode = 'DF006', message = 'FORBIDDEN'; end if;
  if p_page_size is null or p_page_size not in (50, 100) then
    raise exception using errcode = 'DF011', message = 'INVALID_PAGE_SIZE';
  end if;
  if p_page is null or p_page < 1 then
    raise exception using errcode = 'DF011', message = 'INVALID_PAGE';
  end if;
  if (p_page - 1) * p_page_size >= 500 then
    raise exception using errcode = 'DF011', message = 'PAGE_LIMIT';
  end if;
  if p_app_status is not null and p_app_status not in ('Pending', 'Paid', 'Cancelled', 'Refund') then
    raise exception using errcode = 'DF011', message = 'INVALID_APP_STATUS';
  end if;

  v_sort_expr := case p_sort
    when 'order_id' then 'order_id'
    when 'name' then 'name'
    when 'app_status' then 'app_status'
    when 'gross_amount' then 'gross_amount'
    when 'tax_amount' then 'tax_amount'
    when 'net_amount' then 'net_amount'
    when 'created_at' then 'created_at'
    when 'paid_at' then 'paid_at'
    when 'updated_at' then 'updated_at'
    else null
  end;
  if v_sort_expr is null then
    raise exception using errcode = 'DF011', message = 'INVALID_SORT';
  end if;
  if p_sort_dir is null or p_sort_dir not in ('asc', 'desc') then
    raise exception using errcode = 'DF011', message = 'INVALID_SORT_DIRECTION';
  end if;

  v_search := case
    when p_search is null or btrim(p_search) = '' then null
    else '%' || replace(replace(replace(p_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  v_base := format('select %s from public.orders o where %s', v_columns, v_filter);
  v_limit := p_page_size;
  v_offset := (p_page - 1) * p_page_size;

  execute format($q$
    with filtered as (%s),
    counted as (
      select count(*)::int as total,
             count(*) filter (where app_status = 'Paid')::int as paid,
             count(*) filter (where app_status = 'Pending')::int as pending
        from filtered
    ),
    paged as (
      select f.*,
             exists (select 1 from public.attendance_events e where e.order_id = f.order_id) as has_attendance
        from filtered f
       order by %s %s nulls last, f.order_id asc
       limit %s offset %s
    )
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(to_jsonb(p)) from paged p), '[]'::jsonb),
      'total', (select total from counted),
      'summary', (select jsonb_build_object('total', total, 'paid', paid, 'pending', pending) from counted)
    )
  $q$, v_base, v_sort_expr, p_sort_dir, v_limit, v_offset)
  into v_result
  using v_search, p_date_from, p_date_to, p_product_code, p_advertiser_code,
        p_event_type, p_batch, p_session, p_city, p_app_status, p_payment_method;

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.export_orders_page(
  p_search text DEFAULT NULL::text,
  p_date_from date DEFAULT NULL::date,
  p_date_to date DEFAULT NULL::date,
  p_product_code text DEFAULT NULL::text,
  p_advertiser_code text DEFAULT NULL::text,
  p_event_type text DEFAULT NULL::text,
  p_batch text DEFAULT NULL::text,
  p_session text DEFAULT NULL::text,
  p_city text DEFAULT NULL::text,
  p_app_status text DEFAULT NULL::text,
  p_payment_method text DEFAULT NULL::text,
  p_sort text DEFAULT 'created_at'::text,
  p_sort_dir text DEFAULT 'desc'::text,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 50,
  p_source text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_filter text := $q$
      ($1::text is null or (
             o.order_id ilike $1::text
          or o.name      ilike $1::text
          or o.phone     ilike $1::text
          or o.product_raw ilike $1::text
          or o.product_name ilike $1::text
          or o.advertiser_name ilike $1::text
          or o.batch     ilike $1::text
          or o.session   ilike $1::text
          or o.city      ilike $1::text
      ))
      and ($2::date is null or coalesce(o.source_created_at, o.created_at) >= ($2::date::timestamp at time zone 'Asia/Jakarta'))
      and ($3::date is null or coalesce(o.source_created_at, o.created_at) < (($3::date + 1)::timestamp at time zone 'Asia/Jakarta'))
      and ($4::text is null or o.product_code = $4::text)
      and ($5::text is null or o.advertiser_code = $5::text)
      and ($6::text is null or o.event_type = $6::text)
      and ($7::text is null or public.normalize_batch(o.batch) = public.normalize_batch($7::text))
      and ($8::text is null or o.session = $8::text)
      and ($9::text is null or lower(btrim(o.city)) = lower(btrim($9::text)))
      and ($10::text is null or o.app_status = $10::text)
      and ($11::text is null or lower(btrim(o.payment_method)) = lower(btrim($11::text)))
  $q$;
  v_columns text :=
    'o.source, o.provider, o.payment_link_url, o.id, o.order_id, o.name, o.phone, o.email,
     o.product_raw, o.product_parse_status, o.product_code, o.product_name,
     o.advertiser_code, o.advertiser_name, o.event_type, o.batch, o.session, o.city,
     o.event_batch, o.event_session, o.event_city,
     o.effective_batch, o.effective_session, o.effective_city,
     (o.event_batch is not null or o.event_session is not null or o.event_city is not null) as rescheduled,
     o.raw_status, o.app_status,
     o.payment_method, o.payment_provider, o.payment_identifier,
     o.gross_amount, o.tax_amount, o.net_amount, o.tax_mapping_status,
     o.epayment_tax_amount, o.platform_fee_amount,
     o.epayment_tax_type_snapshot, o.epayment_tax_value_snapshot, o.platform_fee_percent_snapshot,
     o.fee_rule_name_snapshot, o.fee_type_snapshot, o.fee_value_snapshot,
     o.source_created_at, o.source_updated_at,
     o.created_at, o.paid_at, o.updated_at';
  v_sort_expr text;
  v_search text;
  v_base text;
  v_limit integer;
  v_offset integer;
  v_result jsonb;
begin
  if nullif(btrim(p_source), '') is not null and p_source not in ('orderonline', 'ots') then
    raise exception using errcode = 'DF011', message = 'INVALID_SOURCE';
  end if;

  if nullif(btrim(p_source), '') is not null then
    v_filter := '(' || v_filter || ') and o.source = ' || quote_literal(p_source);
  end if;
  if not public.has_permission('action.export_data') then raise exception using errcode = 'DF006', message = 'FORBIDDEN'; end if;
  if not public.has_permission('operasional.order') then raise exception using errcode = 'DF006', message = 'FORBIDDEN'; end if;
  if p_page_size is null or p_page_size not in (50, 100) then
    raise exception using errcode = 'DF011', message = 'INVALID_PAGE_SIZE';
  end if;
  if p_page is null or p_page < 1 then
    raise exception using errcode = 'DF011', message = 'INVALID_PAGE';
  end if;
  if p_app_status is not null and p_app_status not in ('Pending', 'Paid', 'Cancelled', 'Refund') then
    raise exception using errcode = 'DF011', message = 'INVALID_APP_STATUS';
  end if;

  v_sort_expr := case p_sort
    when 'order_id' then 'order_id'
    when 'name' then 'name'
    when 'app_status' then 'app_status'
    when 'gross_amount' then 'gross_amount'
    when 'tax_amount' then 'tax_amount'
    when 'net_amount' then 'net_amount'
    when 'created_at' then 'created_at'
    when 'paid_at' then 'paid_at'
    when 'updated_at' then 'updated_at'
    else null
  end;
  if v_sort_expr is null then
    raise exception using errcode = 'DF011', message = 'INVALID_SORT';
  end if;
  if p_sort_dir is null or p_sort_dir not in ('asc', 'desc') then
    raise exception using errcode = 'DF011', message = 'INVALID_SORT_DIRECTION';
  end if;

  v_search := case
    when p_search is null or btrim(p_search) = '' then null
    else '%' || replace(replace(replace(p_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  v_base := format('select %s from public.orders o where %s', v_columns, v_filter);
  v_limit := p_page_size;
  v_offset := (p_page - 1) * p_page_size;

  execute format($q$
    with filtered as (%s),
    counted as (
      select count(*)::int as total,
             count(*) filter (where app_status = 'Paid')::int as paid,
             count(*) filter (where app_status = 'Pending')::int as pending
        from filtered
    ),
    paged as (
      select f.*,
             exists (select 1 from public.attendance_events e where e.order_id = f.order_id) as has_attendance
        from filtered f
       order by %s %s nulls last, f.order_id asc
       limit %s offset %s
    )
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(to_jsonb(p)) from paged p), '[]'::jsonb),
      'total', (select total from counted),
      'summary', (select jsonb_build_object('total', total, 'paid', paid, 'pending', pending) from counted)
    )
  $q$, v_base, v_sort_expr, p_sort_dir, v_limit, v_offset)
  into v_result
  using v_search, p_date_from, p_date_to, p_product_code, p_advertiser_code,
        p_event_type, p_batch, p_session, p_city, p_app_status, p_payment_method;

  return v_result;
end;
$function$;
