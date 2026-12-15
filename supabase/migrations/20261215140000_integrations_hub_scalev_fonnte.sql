-- 20261215140000_integrations_hub_scalev_fonnte — Fase 1 Integrasi Native Scalev & Registry Device Fonnte.
--
-- Menyiapkan fondasi Pusat Integrasi (`/integrasi`):
--   1. `scalev_connections` (multi-toko Scalev dengan enkripsi sk_/sfpk_/webhook secret,
--      slug unik lintas OrderOnline & melarang 'OTS', serta platform_fee_percent terpisah);
--   2. `scalev_co_templates` (template CO Page per produk x jenis acara untuk Output 1);
--   3. `fonnte_devices` (registry device token Fonnte dengan peran eksplisit `admin_bot` vs `cs`,
--      scan QR tetap dilakukan langsung di dashboard Fonnte);
--   4. `product_fonnte_devices` (isolasi mutlak 1 produk = 1 device `cs`, fail-closed lintas produk,
--      dan dilarang keras mengikat device `admin_bot` ke produk customer);
--   5. Migrasi zero-downtime token aktif dari `wa_bot_settings` ke 1 baris `fonnte_devices` (`admin_bot`).
--
-- Seluruh tabel di bawah menyimpan rahasia terenkripsi: RLS aktif, tanpa grant ke anon/authenticated
-- (hanya diakses backend melalui service_role).

create or replace function public.schema_version() returns integer
language sql immutable set search_path = pg_catalog as $$ select 99 $$;

-- ---------------------------------------------------------------------------
-- 1. Koneksi Multi-Toko Scalev
-- ---------------------------------------------------------------------------
create table public.scalev_connections (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  active boolean not null default true,
  api_key_encrypted text,
  storefront_key_encrypted text,
  store_id text,
  store_unique_id text,
  store_domain text,
  co_base_domain text,
  allowed_origins text[] not null default '{}',
  webhook_secret_encrypted text not null,
  webhook_secret_hash text not null,
  platform_fee_percent numeric(6,3) not null default 0,
  last_received_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scalev_connections_name_check check (length(btrim(name)) between 1 and 100),
  constraint scalev_connections_slug_format check (slug ~ '^[A-Z0-9]{1,4}$' and slug <> 'OTS'),
  constraint scalev_connections_store_id_check check (store_id is null or (btrim(store_id) <> '' and length(store_id) <= 100)),
  constraint scalev_connections_store_uid_check check (store_unique_id is null or (btrim(store_unique_id) <> '' and length(store_unique_id) <= 100)),
  constraint scalev_connections_store_domain_check check (store_domain is null or (btrim(store_domain) <> '' and length(store_domain) <= 200)),
  constraint scalev_connections_co_domain_check check (co_base_domain is null or (btrim(co_base_domain) <> '' and length(co_base_domain) <= 200)),
  constraint scalev_connections_platform_fee_check check (platform_fee_percent >= 0 and platform_fee_percent <= 100)
);

create trigger scalev_connections_set_updated_at
  before update on public.scalev_connections
  for each row execute function public.set_updated_at();

alter table public.scalev_connections enable row level security;
revoke all on table public.scalev_connections from public, anon, authenticated;
grant all on table public.scalev_connections to service_role;

-- Anti-tabrakan kode toko (slug) lintas OrderOnline & Scalev agar URL `/access/{SLUG}/{order_id}`
-- dan prefix Order ID selalu unik di seluruh provider.
create or replace function public.guard_connection_slug_unique()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
begin
  if new.slug is null then
    return new;
  end if;

  if tg_table_name = 'scalev_connections' then
    if exists (select 1 from public.orderonline_connections where slug = new.slug) then
      raise exception using errcode = '23505', message = 'Kode toko sudah dipakai oleh koneksi OrderOnline.';
    end if;
  elsif tg_table_name = 'orderonline_connections' then
    if exists (select 1 from public.scalev_connections where slug = new.slug) then
      raise exception using errcode = '23505', message = 'Kode toko sudah dipakai oleh koneksi Scalev.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_connection_slug_unique() from public, anon, authenticated;

create trigger scalev_connections_slug_cross_unique
  before insert or update of slug on public.scalev_connections
  for each row execute function public.guard_connection_slug_unique();

create trigger orderonline_connections_slug_cross_unique
  before insert or update of slug on public.orderonline_connections
  for each row execute function public.guard_connection_slug_unique();

-- ---------------------------------------------------------------------------
-- 2. Template CO Page Scalev (per Produk x Jenis Acara untuk Output 1)
-- ---------------------------------------------------------------------------
create table public.scalev_co_templates (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  event_type_code text not null,
  scalev_connection_id uuid not null references public.scalev_connections (id) on delete cascade,
  name text not null,
  default_price numeric(14,2) not null default 0,
  html_template text not null default '',
  active boolean not null default true,
  updated_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scalev_co_templates_event_type_check check (event_type_code ~ '^[A-Z0-9]{1,10}$'),
  constraint scalev_co_templates_name_check check (length(btrim(name)) between 1 and 120),
  constraint scalev_co_templates_price_check check (default_price >= 0),
  constraint scalev_co_templates_product_event_unique unique (product_id, event_type_code)
);

create index scalev_co_templates_connection_idx on public.scalev_co_templates (scalev_connection_id);

create trigger scalev_co_templates_set_updated_at
  before update on public.scalev_co_templates
  for each row execute function public.set_updated_at();

alter table public.scalev_co_templates enable row level security;
revoke all on table public.scalev_co_templates from public, anon, authenticated;
grant all on table public.scalev_co_templates to service_role;

-- ---------------------------------------------------------------------------
-- 3. Registry Device Fonnte (Scan QR tetap di Dashboard Fonnte)
-- ---------------------------------------------------------------------------
create table public.fonnte_devices (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  purpose text not null,
  phone_number text,
  token_encrypted text,
  webhook_secret_encrypted text,
  webhook_secret_hash text,
  is_active boolean not null default true,
  last_status text not null default 'unknown',
  last_device_name text,
  last_checked_at timestamptz,
  updated_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fonnte_devices_name_check check (length(btrim(name)) between 1 and 100),
  constraint fonnte_devices_purpose_check check (purpose in ('admin_bot', 'cs')),
  constraint fonnte_devices_phone_check check (phone_number is null or phone_number ~ '^62[0-9]{7,15}$'),
  constraint fonnte_devices_status_check check (last_status in ('connect', 'disconnect', 'unknown'))
);

-- Maksimal 1 device `admin_bot` aktif untuk WA Admin Bot & Citta AI grup internal.
create unique index fonnte_devices_single_active_admin_bot_idx
  on public.fonnte_devices (purpose)
  where purpose = 'admin_bot' and is_active = true;

create trigger fonnte_devices_set_updated_at
  before update on public.fonnte_devices
  for each row execute function public.set_updated_at();

alter table public.fonnte_devices enable row level security;
revoke all on table public.fonnte_devices from public, anon, authenticated;
grant all on table public.fonnte_devices to service_role;

-- ---------------------------------------------------------------------------
-- 4. Pemetaan 1 Produk = 1 Nomor WA CS (Isolasi Mutlak / Fail-Closed)
-- ---------------------------------------------------------------------------
create table public.product_fonnte_devices (
  product_id uuid primary key references public.products (id) on delete cascade,
  fonnte_device_id uuid not null references public.fonnte_devices (id) on delete cascade,
  updated_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index product_fonnte_devices_device_idx on public.product_fonnte_devices (fonnte_device_id);

create trigger product_fonnte_devices_set_updated_at
  before update on public.product_fonnte_devices
  for each row execute function public.set_updated_at();

alter table public.product_fonnte_devices enable row level security;
revoke all on table public.product_fonnte_devices from public, anon, authenticated;
grant all on table public.product_fonnte_devices to service_role;

-- Guard level DB: produk customer HANYA boleh diikat ke device `purpose = 'cs'`
-- (dilarang keras memakai device `admin_bot`), dan device yang sedang dipakai produk
-- tidak boleh diubah perannya menjadi `admin_bot`.
create or replace function public.guard_product_fonnte_device_cs()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_purpose text;
begin
  if tg_table_name = 'product_fonnte_devices' then
    select purpose into v_purpose
      from public.fonnte_devices
     where id = new.fonnte_device_id;
    if v_purpose is distinct from 'cs' then
      raise exception using errcode = 'DF011', message = 'Hanya device dengan peran CS Customer yang dapat ditugaskan ke produk.';
    end if;
  elsif tg_table_name = 'fonnte_devices' then
    if new.purpose <> 'cs' and exists (
      select 1 from public.product_fonnte_devices where fonnte_device_id = new.id
    ) then
      raise exception using errcode = 'DF015', message = 'Lepaskan penugasan produk terlebih dahulu sebelum mengubah peran device.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_product_fonnte_device_cs() from public, anon, authenticated;

create trigger product_fonnte_devices_require_cs
  before insert or update of fonnte_device_id on public.product_fonnte_devices
  for each row execute function public.guard_product_fonnte_device_cs();

create trigger fonnte_devices_protect_assigned_cs
  before update of purpose on public.fonnte_devices
  for each row execute function public.guard_product_fonnte_device_cs();

-- ---------------------------------------------------------------------------
-- 5. Migrasi zero-downtime token Fonnte lama (`wa_bot_settings` -> `fonnte_devices`)
-- ---------------------------------------------------------------------------
insert into public.fonnte_devices (name, purpose, token_encrypted, is_active, updated_by)
select
  'WA Admin Bot (Utama)',
  'admin_bot',
  s.fonnte_token_encrypted,
  true,
  s.updated_by
from public.wa_bot_settings s
where s.id = 1
  and s.fonnte_token_encrypted is not null
  and btrim(s.fonnte_token_encrypted) <> ''
  and not exists (
    select 1 from public.fonnte_devices d where d.purpose = 'admin_bot'
  );
