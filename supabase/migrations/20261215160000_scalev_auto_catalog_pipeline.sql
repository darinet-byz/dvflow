-- 20261215160000_scalev_auto_catalog_pipeline — Fase 3 Integrasi Native Scalev (A112).
--
-- Menyiapkan pipeline otomatis Citta AI -> Kalender -> Auto-Create Produk/Varian Scalev,
-- dukungan dual-topology (1 Produk x N Varian & 1 Produk x 1 Varian), sinkronisasi on-demand,
-- serta fondasi kolom 6 variabel & status publikasi di `event_calendar` untuk Apps Jadwal nanti.
--
-- Perubahan utama:
--   1. `schema_version()` 100 -> 101;
--   2. Alter `public.event_calendar`: `batch`, `session_code`, `event_type_code`, `price`, `quota`,
--      `publish_status` ('open'|'limited'|'sold_out'|'hidden'), `limited_label`;
--   3. Tabel `public.scalev_variant_mappings` (matching Fase 2 webhook-handler lookup + 6 variabel);
--   4. Tabel `public.scalev_catalog_batches` & `public.scalev_catalog_jobs` (antrean asinkron & idempoten);
--   5. Update RPC `public.ai_confirm_draft` agar menyimpan `batch`, `session_code`, `event_type_code`, `price`;
--   6. RPC `public.scalev_catalog_job_claim` & `public.scalev_catalog_job_mark`.

create or replace function public.schema_version() returns integer
language sql immutable set search_path = pg_catalog as $$ select 101 $$;

-- ---------------------------------------------------------------------------
-- 1. Perluas `event_calendar` (6 variabel produk + fondasi Apps Jadwal)
-- ---------------------------------------------------------------------------
alter table public.event_calendar
  add column if not exists batch text,
  add column if not exists session_code text,
  add column if not exists event_type_code text,
  add column if not exists price numeric(14,2),
  add column if not exists quota integer,
  add column if not exists publish_status text not null default 'open',
  add column if not exists limited_label text;

alter table public.event_calendar
  drop constraint if exists event_calendar_batch_check,
  add constraint event_calendar_batch_check
    check (batch is null or (btrim(batch) <> '' and length(batch) <= 32)),
  drop constraint if exists event_calendar_session_code_check,
  add constraint event_calendar_session_code_check
    check (session_code is null or session_code ~ '^[A-Z0-9]{1,10}$'),
  drop constraint if exists event_calendar_event_type_code_check,
  add constraint event_calendar_event_type_code_check
    check (event_type_code is null or event_type_code ~ '^[A-Z0-9]{1,10}$'),
  drop constraint if exists event_calendar_price_check,
  add constraint event_calendar_price_check
    check (price is null or price >= 0),
  drop constraint if exists event_calendar_quota_check,
  add constraint event_calendar_quota_check
    check (quota is null or quota >= 0),
  drop constraint if exists event_calendar_publish_status_check,
  add constraint event_calendar_publish_status_check
    check (publish_status in ('open', 'limited', 'sold_out', 'hidden')),
  drop constraint if exists event_calendar_limited_label_check,
  add constraint event_calendar_limited_label_check
    check (limited_label is null or length(btrim(limited_label)) <= 60);

create index if not exists event_calendar_catalog_lookup_idx
  on public.event_calendar (product_code, batch, session_code, event_type_code);

create index if not exists event_calendar_publish_status_idx
  on public.event_calendar (publish_status, event_date);

-- ---------------------------------------------------------------------------
-- 2. Tabel Pemetaan Varian Scalev (Dual-Topology + Sync On-Demand + 6 Variabel)
-- ---------------------------------------------------------------------------
create table public.scalev_variant_mappings (
  id uuid primary key default gen_random_uuid(),
  scalev_connection_id uuid not null references public.scalev_connections (id) on delete cascade,
  event_calendar_id uuid references public.event_calendar (id) on delete set null,
  product_code text not null,
  advertiser_code text not null,
  event_type_code text not null,
  batch text not null,
  session_code text not null,
  city text not null,
  variant_code text not null,
  scalev_product_id text,
  scalev_product_name text not null,
  scalev_variant_id text,
  variant_unique_id text not null,
  price numeric(14,2) not null default 0,
  scalev_page_id text,
  co_page_url text,
  source_origin text not null default 'dvflow_multi_variant',
  active boolean not null default true,
  last_synced_at timestamptz,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scalev_variant_mappings_conn_uid_unique unique (scalev_connection_id, variant_unique_id),
  constraint scalev_variant_mappings_product_code_check check (btrim(product_code) <> '' and length(product_code) <= 32),
  constraint scalev_variant_mappings_adv_code_check check (btrim(advertiser_code) <> '' and length(advertiser_code) <= 32),
  constraint scalev_variant_mappings_event_type_check check (btrim(event_type_code) <> '' and length(event_type_code) <= 16),
  constraint scalev_variant_mappings_batch_check check (btrim(batch) <> '' and length(batch) <= 32),
  constraint scalev_variant_mappings_session_check check (btrim(session_code) <> '' and length(session_code) <= 16),
  constraint scalev_variant_mappings_city_check check (btrim(city) <> '' and length(city) <= 100),
  constraint scalev_variant_mappings_variant_code_check check (btrim(variant_code) <> '' and length(variant_code) <= 250),
  constraint scalev_variant_mappings_product_name_check check (btrim(scalev_product_name) <> '' and length(scalev_product_name) <= 250),
  constraint scalev_variant_mappings_variant_uid_check check (btrim(variant_unique_id) <> '' and length(variant_unique_id) <= 120),
  constraint scalev_variant_mappings_price_check check (price >= 0),
  constraint scalev_variant_mappings_co_url_check check (co_page_url is null or co_page_url ~* '^https://'),
  constraint scalev_variant_mappings_origin_check check (
    source_origin in ('dvflow_multi_variant', 'dvflow_single_variant', 'scalev_manual_sync')
  )
);

-- Indeks komposit 6 variabel kode produk (filter cepat & siap query Apps Jadwal).
create index scalev_variant_mappings_6var_idx
  on public.scalev_variant_mappings (product_code, batch, session_code, event_type_code, advertiser_code, city);

create index scalev_variant_mappings_event_idx
  on public.scalev_variant_mappings (event_calendar_id)
  where event_calendar_id is not null;

create index scalev_variant_mappings_active_conn_idx
  on public.scalev_variant_mappings (scalev_connection_id, active);

create trigger scalev_variant_mappings_set_updated_at
  before update on public.scalev_variant_mappings
  for each row execute function public.set_updated_at();

-- Akses dikontrol penuh di Worker (RBAC + product scope + advertiser scope + join connection/sfpk).
alter table public.scalev_variant_mappings enable row level security;
revoke all on table public.scalev_variant_mappings from public, anon, authenticated;
grant all on table public.scalev_variant_mappings to service_role;

-- ---------------------------------------------------------------------------
-- 3. Antrean Asinkron Auto-Create Produk Scalev (Batch + Job Idempoten)
-- ---------------------------------------------------------------------------
create table public.scalev_catalog_batches (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'manual',
  ai_draft_id uuid references public.ai_drafts (id) on delete set null,
  wa_group_id text,
  scalev_connection_id uuid not null references public.scalev_connections (id) on delete cascade,
  product_code text not null,
  topology text not null default 'multi_variant',
  total_jobs integer not null default 0,
  completed_jobs integer not null default 0,
  failed_jobs integer not null default 0,
  status text not null default 'queued',
  notified_at timestamptz,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scalev_catalog_batches_source_check check (source in ('citta_ai', 'manual')),
  constraint scalev_catalog_batches_topology_check check (topology in ('multi_variant', 'single_variant')),
  constraint scalev_catalog_batches_status_check check (
    status in ('queued', 'processing', 'done', 'partial_failed', 'failed')
  ),
  constraint scalev_catalog_batches_counts_check check (
    total_jobs >= 0 and completed_jobs >= 0 and failed_jobs >= 0
  )
);

create index scalev_catalog_batches_status_idx
  on public.scalev_catalog_batches (status, created_at desc);

create trigger scalev_catalog_batches_set_updated_at
  before update on public.scalev_catalog_batches
  for each row execute function public.set_updated_at();

alter table public.scalev_catalog_batches enable row level security;
revoke all on table public.scalev_catalog_batches from public, anon, authenticated;
grant all on table public.scalev_catalog_batches to service_role;

create table public.scalev_catalog_jobs (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.scalev_catalog_batches (id) on delete cascade,
  scalev_connection_id uuid not null references public.scalev_connections (id) on delete cascade,
  event_calendar_id uuid references public.event_calendar (id) on delete set null,
  topology text not null default 'multi_variant',
  idempotency_key text not null unique,
  payload jsonb not null,
  status text not null default 'queued',
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  next_retry_at timestamptz not null default now(),
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scalev_catalog_jobs_topology_check check (topology in ('multi_variant', 'single_variant')),
  constraint scalev_catalog_jobs_status_check check (status in ('queued', 'processing', 'done', 'failed')),
  constraint scalev_catalog_jobs_attempts_check check (attempts >= 0 and max_attempts >= 1)
);

create index scalev_catalog_jobs_claim_idx
  on public.scalev_catalog_jobs (status, next_retry_at, created_at)
  where status = 'queued';

create index scalev_catalog_jobs_batch_idx
  on public.scalev_catalog_jobs (batch_id, status);

create trigger scalev_catalog_jobs_set_updated_at
  before update on public.scalev_catalog_jobs
  for each row execute function public.set_updated_at();

alter table public.scalev_catalog_jobs enable row level security;
revoke all on table public.scalev_catalog_jobs from public, anon, authenticated;
grant all on table public.scalev_catalog_jobs to service_role;

-- ---------------------------------------------------------------------------
-- 4. Update RPC `ai_confirm_draft` — simpan batch, session_code, event_type_code, price
-- ---------------------------------------------------------------------------
create or replace function public.ai_confirm_draft(
  p_actor uuid,
  p_draft_id uuid,
  p_group_id text,
  p_selection integer[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_draft public.ai_drafts;
  v_item jsonb;
  v_idx integer;
  v_saved integer := 0;
  v_skipped integer := 0;
  v_created uuid[] := '{}';
  v_deleted uuid[] := '{}';
  v_id uuid;
  v_event public.event_calendar;
  v_first_date date;
  v_first_time time;
  v_event_id uuid;
  v_advertiser_ids uuid[];
  v_advertiser_id uuid;
  v_batch text;
  v_item_batch text;
  v_session_code text;
  v_event_type_code text;
  v_price numeric(14,2);
  v_deadline date;
  v_ad_rule text;
  v_ad_saved integer := 0;
  v_ad_skipped integer := 0;
  v_ad_incomplete boolean := false;
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
begin
  if not exists (select 1 from public.users where id = p_actor and is_system) then
    raise exception using errcode = 'DF006', message = 'FORBIDDEN';
  end if;

  select * into v_draft
    from public.ai_drafts
   where id = p_draft_id
     for update;

  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;
  if v_draft.wa_group_id is distinct from p_group_id then
    return jsonb_build_object('status', 'WRONG_GROUP');
  end if;
  if v_draft.status <> 'pending' then
    return jsonb_build_object('status', 'NOT_PENDING');
  end if;
  if v_draft.expires_at <= now() then
    update public.ai_drafts set status = 'expired' where id = v_draft.id;
    return jsonb_build_object('status', 'EXPIRED');
  end if;

  if v_draft.command = 'add' then
    if not exists (
      select 1 from public.products where code = v_draft.product_code and active
    ) then
      update public.ai_drafts
         set status = 'failed', error = 'PRODUCT_INACTIVE'
       where id = v_draft.id;
      return jsonb_build_object('status', 'FAILED', 'reason', 'PRODUCT_INACTIVE');
    end if;

    v_batch := nullif(btrim(coalesce(v_draft.payload ->> 'batch', '')), '');
    if v_batch = '?' or (v_batch is not null and length(v_batch) > 32) then
      v_batch := null;
    end if;

    for v_idx in 1..jsonb_array_length(coalesce(v_draft.payload -> 'items', '[]'::jsonb)) loop
      if p_selection is not null and array_length(p_selection, 1) is not null
         and not (v_idx = any (p_selection)) then
        continue;
      end if;

      v_item := v_draft.payload -> 'items' -> (v_idx - 1);
      if coalesce((v_item ->> 'valid')::boolean, false) is false then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      -- Revalidasi saat konfirmasi: katalog bisa berubah sejak preview.
      if coalesce(v_item ->> 'category', '') not in ('Seminar', 'Webinar', 'Workshop')
         or coalesce(btrim(v_item ->> 'location'), '') = ''
         or length(coalesce(v_item ->> 'location', '')) > 200
         or coalesce(v_item ->> 'event_date', '') !~ '^\d{4}-\d{2}-\d{2}$'
         or (v_item ->> 'event_date')::date < v_today
         or coalesce(v_item ->> 'start_time', '') !~ '^([01]\d|2[0-3]):[0-5]\d$'
         or length(coalesce(v_item ->> 'city', '')) > 80 then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      if exists (
        select 1 from public.event_calendar e
         where e.product_code = v_draft.product_code
           and e.event_date = (v_item ->> 'event_date')::date
           and e.start_time = ((v_item ->> 'start_time') || ':00')::time
           and lower(e.location) = lower(v_item ->> 'location')
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      v_item_batch := nullif(btrim(coalesce(v_item ->> 'batch', v_batch, '')), '');
      if v_item_batch = '?' or (v_item_batch is not null and length(v_item_batch) > 32) then
        v_item_batch := null;
      end if;

      v_session_code := upper(nullif(btrim(coalesce(v_item ->> 'session_code', '')), ''));
      if v_session_code is not null and v_session_code !~ '^[A-Z0-9]{1,10}$' then
        v_session_code := null;
      end if;

      v_event_type_code := upper(nullif(btrim(coalesce(v_item ->> 'event_type_code', '')), ''));
      if v_event_type_code is null or v_event_type_code !~ '^[A-Z0-9]{1,10}$' then
        v_event_type_code := case v_item ->> 'category'
          when 'Seminar' then 'SO'
          when 'Webinar' then 'WO'
          when 'Workshop' then 'WS'
          else null
        end;
      end if;

      v_price := null;
      if coalesce(v_item ->> 'price', '') ~ '^\d+(\.\d{1,2})?$' then
        v_price := (v_item ->> 'price')::numeric(14,2);
      end if;

      insert into public.event_calendar (
        product_code, category, event_date, start_time, location, city,
        batch, session_code, event_type_code, price,
        source, ai_draft_id, created_by, updated_by
      ) values (
        v_draft.product_code,
        v_item ->> 'category',
        (v_item ->> 'event_date')::date,
        ((v_item ->> 'start_time') || ':00')::time,
        btrim(v_item ->> 'location'),
        nullif(btrim(v_item ->> 'city'), ''),
        v_item_batch,
        v_session_code,
        v_event_type_code,
        v_price,
        'ai',
        v_draft.id,
        p_actor,
        p_actor
      )
      returning id into v_id;

      v_created := array_append(v_created, v_id);
      v_saved := v_saved + 1;

      if v_first_date is null
         or (v_item ->> 'event_date')::date < v_first_date
         or ((v_item ->> 'event_date')::date = v_first_date
             and ((v_item ->> 'start_time') || ':00')::time < v_first_time) then
        v_first_date := (v_item ->> 'event_date')::date;
        v_first_time := ((v_item ->> 'start_time') || ':00')::time;
        v_event_id := v_id;
      end if;
    end loop;

    -- Deadline iklan otomatis dari event paling awal yang benar-benar tersimpan.
    if v_saved > 0 and v_first_date is not null and v_event_id is not null then
      if v_batch is null then
        v_batch := '?';
      end if;

      v_deadline := v_first_date - 21;
      v_ad_rule := 'H-21';
      if v_deadline < v_today then
        v_deadline := v_first_date - 14;
        v_ad_rule := 'H-14';
      end if;

      if jsonb_array_length(coalesce(v_draft.payload -> 'advertiser_codes', '[]'::jsonb)) > 0 then
        select array_agg(distinct a.id)
          into v_advertiser_ids
          from jsonb_array_elements_text(v_draft.payload -> 'advertiser_codes') c
          join public.advertisers a on a.code_normalized = public.normalize_code(c)
          join public.product_advertisers pa on pa.advertiser_id = a.id and pa.product_id = v_draft.product_id
         where a.active;
      end if;

      if v_advertiser_ids is null or array_length(v_advertiser_ids, 1) is null then
        v_ad_incomplete := true;
        insert into public.ad_calendar (
          event_id, advertiser_id, product_code, batch, deadline_date,
          source, ai_draft_id, created_by, updated_by
        ) values (
          v_event_id, null, v_draft.product_code, v_batch, v_deadline,
          'ai', v_draft.id, p_actor, p_actor
        );

        v_ad_saved := v_ad_saved + 1;
      else
        if v_batch = '?' then
          v_ad_incomplete := true;
        end if;

        foreach v_advertiser_id in array v_advertiser_ids loop
          if exists (
            select 1 from public.ad_calendar ac
             where ac.advertiser_id = v_advertiser_id
               and ac.product_code = v_draft.product_code
               and ac.batch = v_batch
               and ac.source = 'manual'
          ) then
            v_ad_skipped := v_ad_skipped + 1;
          else
            insert into public.ad_calendar (
              event_id, advertiser_id, product_code, batch, deadline_date,
              source, ai_draft_id, created_by, updated_by
            ) values (
              v_event_id, v_advertiser_id, v_draft.product_code, v_batch, v_deadline,
              'ai', v_draft.id, p_actor, p_actor
            )
            on conflict (advertiser_id, product_code, batch)
            do update set
              event_id = excluded.event_id,
              deadline_date = excluded.deadline_date,
              updated_by = excluded.updated_by,
              updated_at = now(),
              ai_draft_id = excluded.ai_draft_id
            where public.ad_calendar.source = 'ai';

            v_ad_saved := v_ad_saved + 1;
          end if;
        end loop;
      end if;
    end if;
  elsif v_draft.command = 'delete' then
    for v_idx in 1..jsonb_array_length(coalesce(v_draft.payload -> 'candidates', '[]'::jsonb)) loop
      if p_selection is not null and array_length(p_selection, 1) is not null
         and not (v_idx = any (p_selection)) then
        continue;
      end if;

      v_item := v_draft.payload -> 'candidates' -> (v_idx - 1);

      select * into v_event
        from public.event_calendar
       where id = (v_item ->> 'id')::uuid
         and product_code = v_draft.product_code
         for update;

      if not found then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      if exists (
        select 1 from public.ad_calendar ac
         where ac.event_id = v_event.id and ac.source = 'manual'
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      update public.ai_drafts
         set deleted_snapshot = coalesce(deleted_snapshot, '[]'::jsonb)
             || jsonb_build_array(to_jsonb(v_event))
       where id = v_draft.id;

      delete from public.ad_calendar
       where event_id = v_event.id and source = 'ai';

      delete from public.event_calendar where id = v_event.id;
      v_deleted := array_append(v_deleted, v_event.id);
      v_saved := v_saved + 1;
    end loop;
  end if;

  update public.ai_drafts
     set status = case when v_saved > 0 then 'confirmed' else 'failed' end,
         created_ids = v_created,
         deleted_ids = v_deleted,
         confirmed_at = now(),
         error = case when v_saved = 0 then 'NO_ROW_SAVED' else null end
   where id = v_draft.id;

  return jsonb_build_object(
    'status', case when v_saved > 0 then 'CONFIRMED' else 'FAILED' end,
    'saved', v_saved,
    'skipped', v_skipped,
    'created_ids', to_jsonb(v_created),
    'deleted_ids', to_jsonb(v_deleted),
    'ad_calendar_saved', v_ad_saved,
    'ad_calendar_skipped', v_ad_skipped,
    'ad_calendar_incomplete', v_ad_incomplete,
    'ad_batch', v_batch,
    'ad_deadline_date', v_deadline,
    'ad_deadline_rule', v_ad_rule
  );
end $$;

revoke all on function public.ai_confirm_draft(uuid, uuid, text, integer[]) from public, anon, authenticated;
grant execute on function public.ai_confirm_draft(uuid, uuid, text, integer[]) to service_role;

-- ---------------------------------------------------------------------------
-- 5. RPC Antrean Katalog Scalev: Claim & Mark
-- ---------------------------------------------------------------------------
create or replace function public.scalev_catalog_job_claim(
  p_now timestamptz default now(),
  p_limit integer default 5
)
returns setof public.scalev_catalog_jobs
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 5), 20));
  v_claimed_ids uuid[];
begin
  -- Pulihkan job processing yang menggantung > 10 menit (mis. worker timeout)
  update public.scalev_catalog_jobs
     set status = case when attempts < max_attempts then 'queued' else 'failed' end,
         last_error = coalesce(last_error, 'PROCESSING_TIMEOUT'),
         updated_at = p_now
   where status = 'processing'
     and updated_at <= p_now - interval '10 minutes';

  with picked as (
    select j.id
      from public.scalev_catalog_jobs j
     where j.status = 'queued'
       and j.next_retry_at <= p_now
     order by j.next_retry_at asc, j.created_at asc
     limit v_limit
     for update skip locked
  ),
  updated as (
    update public.scalev_catalog_jobs j
       set status = 'processing',
           attempts = j.attempts + 1,
           updated_at = p_now
      from picked
     where j.id = picked.id
    returning j.id, j.batch_id
  )
  select array_agg(u.id) into v_claimed_ids from updated u;

  if v_claimed_ids is not null and array_length(v_claimed_ids, 1) > 0 then
    update public.scalev_catalog_batches b
       set status = 'processing',
           updated_at = p_now
     where b.status = 'queued'
       and b.id in (
         select distinct j.batch_id
           from public.scalev_catalog_jobs j
          where j.id = any (v_claimed_ids)
       );

    return query
      select j.*
        from public.scalev_catalog_jobs j
       where j.id = any (v_claimed_ids)
       order by j.created_at asc;
  end if;
end $$;

revoke all on function public.scalev_catalog_job_claim(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.scalev_catalog_job_claim(timestamptz, integer) to service_role;

create or replace function public.scalev_catalog_job_mark(
  p_job_id uuid,
  p_status text,
  p_error text default null,
  p_next_retry_at timestamptz default null,
  p_result jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_job public.scalev_catalog_jobs;
  v_total integer;
  v_done integer;
  v_failed integer;
  v_pending integer;
  v_batch_status text;
  v_batch public.scalev_catalog_batches;
begin
  if p_status not in ('queued', 'done', 'failed') then
    raise exception using errcode = '22023', message = 'Status job tidak valid.';
  end if;

  update public.scalev_catalog_jobs
     set status = p_status,
         last_error = case when p_status = 'done' then null else left(coalesce(p_error, last_error), 500) end,
         next_retry_at = coalesce(p_next_retry_at, next_retry_at),
         result = coalesce(p_result, result),
         updated_at = now()
   where id = p_job_id
  returning * into v_job;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  select
    count(*)::integer,
    count(*) filter (where status = 'done')::integer,
    count(*) filter (where status = 'failed')::integer,
    count(*) filter (where status in ('queued', 'processing'))::integer
    into v_total, v_done, v_failed, v_pending
    from public.scalev_catalog_jobs
   where batch_id = v_job.batch_id;

  if v_pending > 0 then
    v_batch_status := 'processing';
  elsif v_failed = 0 then
    v_batch_status := 'done';
  elsif v_done = 0 then
    v_batch_status := 'failed';
  else
    v_batch_status := 'partial_failed';
  end if;

  update public.scalev_catalog_batches
     set total_jobs = v_total,
         completed_jobs = v_done,
         failed_jobs = v_failed,
         status = v_batch_status,
         updated_at = now()
   where id = v_job.batch_id
  returning * into v_batch;

  return jsonb_build_object(
    'found', true,
    'job_id', v_job.id,
    'job_status', v_job.status,
    'batch_id', v_batch.id,
    'batch_status', v_batch.status,
    'batch_finished', (v_pending = 0),
    'total_jobs', v_total,
    'completed_jobs', v_done,
    'failed_jobs', v_failed,
    'wa_group_id', v_batch.wa_group_id,
    'notified_at', v_batch.notified_at
  );
end $$;

revoke all on function public.scalev_catalog_job_mark(uuid, text, text, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.scalev_catalog_job_mark(uuid, text, text, timestamptz, jsonb) to service_role;

notify pgrst, 'reload schema';
