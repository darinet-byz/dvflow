-- 20261215170000_customer_wa_automation — Fase 4 Integrasi Native Fonnte Customer WA Automation (A113).
--
-- Membangun mesin otomasi Follow Up & Notifikasi WhatsApp Customer memakai Fonnte sebagai
-- pure WA gateway dengan aturan keras:
--   1. `schema_version()` 101 -> 102;
--   2. Tabel `public.customer_wa_rules` (aturan trigger per Produk x Jenis Acara);
--   3. Tabel `public.customer_wa_jobs` (outbox antrean + log status pengiriman & anti-spam unique key);
--   4. RPC `public.customer_wa_enqueue_for_order` (event-driven enqueue + auto-cancel saat Paid/Cancelled/Refund/Reschedule);
--   5. RPC `public.customer_wa_plan_event_jobs` (planner H-x reminder & H+x post-event memakai jadwal efektif A58 + filter presensi);
--   6. RPC `public.customer_wa_claim` (SKIP LOCKED + live re-check status order + quiet hours 08:00-20:00 WIB);
--   7. RPC `public.customer_wa_mark` & `public.purge_expired_customer_wa_jobs` (retensi 90 hari).

create or replace function public.schema_version() returns integer
language sql immutable set search_path = pg_catalog as $$ select 102 $$;

-- ---------------------------------------------------------------------------
-- 1. Tabel Aturan Otomasi WA Customer (`customer_wa_rules`)
-- ---------------------------------------------------------------------------
create table public.customer_wa_rules (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  event_type_code text not null,
  name text not null,
  is_active boolean not null default true,
  priority integer not null default 100,
  trigger_type text not null,
  offset_minutes integer not null default 0,
  offset_days integer not null default 0,
  send_time_wib time,
  respect_quiet_hours boolean not null default true,
  allowed_providers text[] not null default array['scalev', 'orderonline']::text[],
  attendance_filter text not null default 'all',
  message_template text not null,
  media_url text,
  updated_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_wa_rules_event_type_code_check
    check (event_type_code ~ '^[A-Z0-9]{1,10}$'),
  constraint customer_wa_rules_name_check
    check (btrim(name) <> '' and length(btrim(name)) <= 120),
  constraint customer_wa_rules_priority_check
    check (priority >= 0 and priority <= 10000),
  constraint customer_wa_rules_trigger_type_check
    check (trigger_type in (
      'order_created_pending',
      'unpaid_daily_followup',
      'payment_confirmed',
      'event_reminder',
      'post_event_followup',
      'order_rescheduled'
    )),
  constraint customer_wa_rules_offset_minutes_check
    check (offset_minutes >= 0 and offset_minutes <= 10080),
  constraint customer_wa_rules_offset_days_check
    check (offset_days >= -30 and offset_days <= 30),
  constraint customer_wa_rules_allowed_providers_check
    check (
      cardinality(allowed_providers) > 0
      and allowed_providers <@ array['scalev', 'orderonline', 'ots']::text[]
    ),
  constraint customer_wa_rules_attendance_filter_check
    check (attendance_filter in ('all', 'attended', 'absent')),
  constraint customer_wa_rules_template_check
    check (btrim(message_template) <> '' and length(message_template) <= 4000),
  constraint customer_wa_rules_media_url_check
    check (
      media_url is null
      or (media_url ~ '^https://[^[:space:]]+$' and length(media_url) <= 2048)
    )
);

create index customer_wa_rules_lookup_idx
  on public.customer_wa_rules (product_id, event_type_code, trigger_type, priority)
  where is_active;

create trigger customer_wa_rules_set_updated_at
  before update on public.customer_wa_rules
  for each row execute function public.set_updated_at();

alter table public.customer_wa_rules enable row level security;
revoke all on table public.customer_wa_rules from public, anon, authenticated;
grant all on table public.customer_wa_rules to service_role;

-- ---------------------------------------------------------------------------
-- 2. Tabel Antrean Outbox & Log Pengiriman WA Customer (`customer_wa_jobs`)
-- ---------------------------------------------------------------------------
create table public.customer_wa_jobs (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders (order_id) on delete cascade,
  rule_id uuid references public.customer_wa_rules (id) on delete set null,
  product_id uuid not null references public.products (id) on delete cascade,
  trigger_type text not null,
  sequence_key text not null default '0',
  target_phone text not null,
  fonnte_device_id uuid references public.fonnte_devices (id) on delete set null,
  event_calendar_id uuid references public.event_calendar (id) on delete set null,
  scheduled_at timestamptz not null default now(),
  status text not null default 'queued',
  cancel_reason text,
  fonnte_message_id text,
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  last_error text,
  rendered_preview text,
  claimed_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_wa_jobs_trigger_type_check
    check (trigger_type in (
      'order_created_pending',
      'unpaid_daily_followup',
      'payment_confirmed',
      'event_reminder',
      'post_event_followup',
      'order_rescheduled',
      'manual_gateway'
    )),
  constraint customer_wa_jobs_sequence_key_check
    check (btrim(sequence_key) <> '' and length(sequence_key) <= 64),
  constraint customer_wa_jobs_target_phone_check
    check (btrim(target_phone) <> '' and length(target_phone) <= 32),
  constraint customer_wa_jobs_status_check
    check (status in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled')),
  constraint customer_wa_jobs_cancel_reason_check
    check (cancel_reason is null or length(cancel_reason) <= 120),
  constraint customer_wa_jobs_attempts_check
    check (attempts >= 0 and attempts <= 20),
  constraint customer_wa_jobs_max_attempts_check
    check (max_attempts >= 1 and max_attempts <= 10)
);

-- Anti-spam keras: 1 order + 1 rule + 1 sequence_key tidak pernah dijadwalkan dua kali.
create unique index customer_wa_jobs_antispam_uidx
  on public.customer_wa_jobs (order_id, rule_id, sequence_key)
  where rule_id is not null;

create index customer_wa_jobs_queue_idx
  on public.customer_wa_jobs (scheduled_at, created_at)
  where status = 'queued';

create index customer_wa_jobs_order_idx
  on public.customer_wa_jobs (order_id, created_at desc);

create index customer_wa_jobs_product_status_idx
  on public.customer_wa_jobs (product_id, status, created_at desc);

create index customer_wa_jobs_fonnte_msg_idx
  on public.customer_wa_jobs (fonnte_message_id)
  where fonnte_message_id is not null;

create trigger customer_wa_jobs_set_updated_at
  before update on public.customer_wa_jobs
  for each row execute function public.set_updated_at();

alter table public.customer_wa_jobs enable row level security;
revoke all on table public.customer_wa_jobs from public, anon, authenticated;
grant all on table public.customer_wa_jobs to service_role;

-- ---------------------------------------------------------------------------
-- 3. RPC Enqueue Event-Driven per Order (`customer_wa_enqueue_for_order`)
-- ---------------------------------------------------------------------------
create or replace function public.customer_wa_enqueue_for_order(
  p_order_id text,
  p_event text,
  p_now timestamptz default now(),
  p_sequence_key text default '0',
  p_event_type_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_order public.orders;
  v_product_id uuid;
  v_event_type_codes text[];
  v_target_triggers text[];
  v_cancelled integer := 0;
  v_enqueued integer := 0;
  v_seq text := coalesce(nullif(btrim(p_sequence_key), ''), '0');
  v_rule record;
  v_sched timestamptz;
  v_wib_date date;
  v_inserted integer := 0;
begin
  if p_event not in ('order_created', 'payment_confirmed', 'order_rescheduled', 'order_cancelled', 'order_refunded') then
    raise exception using errcode = 'DF011', message = 'INVALID_ARGUMENT';
  end if;

  if p_order_id is null or btrim(p_order_id) = '' then
    return jsonb_build_object('order_id', p_order_id, 'enqueued', 0, 'cancelled', 0, 'skipped', 'EMPTY_ORDER_ID');
  end if;

  select * into v_order
    from public.orders
   where order_id = btrim(p_order_id)
   for share;

  if not found then
    return jsonb_build_object('order_id', p_order_id, 'enqueued', 0, 'cancelled', 0, 'skipped', 'ORDER_NOT_FOUND');
  end if;

  -- Pembatalan otomatis antrean lama sesuai transisi status order.
  if p_event = 'payment_confirmed' then
    update public.customer_wa_jobs
       set status = 'cancelled',
           cancel_reason = 'ORDER_PAID'
     where order_id = v_order.order_id
       and status = 'queued'
       and trigger_type in ('order_created_pending', 'unpaid_daily_followup');
    get diagnostics v_cancelled = row_count;
  elsif p_event in ('order_cancelled', 'order_refunded') then
    update public.customer_wa_jobs
       set status = 'cancelled',
           cancel_reason = case when p_event = 'order_refunded' then 'ORDER_REFUNDED' else 'ORDER_CANCELLED' end
     where order_id = v_order.order_id
       and status = 'queued';
    get diagnostics v_cancelled = row_count;
    return jsonb_build_object('order_id', v_order.order_id, 'enqueued', 0, 'cancelled', v_cancelled);
  elsif p_event = 'order_rescheduled' then
    -- Jadwal lama tidak berlaku lagi; planner akan menjadwalkan ulang untuk event baru.
    update public.customer_wa_jobs
       set status = 'cancelled',
           cancel_reason = 'ORDER_RESCHEDULED'
     where order_id = v_order.order_id
       and status = 'queued'
       and trigger_type in ('event_reminder', 'post_event_followup');
    get diagnostics v_cancelled = row_count;
  end if;

  if v_order.phone is null or btrim(v_order.phone) = '' then
    return jsonb_build_object('order_id', v_order.order_id, 'enqueued', 0, 'cancelled', v_cancelled, 'skipped', 'NO_PHONE');
  end if;

  if v_order.product_code is null or btrim(v_order.product_code) = '' then
    return jsonb_build_object('order_id', v_order.order_id, 'enqueued', 0, 'cancelled', v_cancelled, 'skipped', 'UNMAPPED_PRODUCT');
  end if;

  select p.id into v_product_id
    from public.products p
   where public.normalize_code(p.code) = public.normalize_code(v_order.product_code)
   limit 1;

  if v_product_id is null then
    return jsonb_build_object('order_id', v_order.order_id, 'enqueued', 0, 'cancelled', v_cancelled, 'skipped', 'PRODUCT_NOT_FOUND');
  end if;

  -- Verifikasi kesesuaian status order dengan event pemicu.
  if p_event = 'order_created' then
    if v_order.app_status <> 'Pending' then
      return jsonb_build_object('order_id', v_order.order_id, 'enqueued', 0, 'cancelled', v_cancelled, 'skipped', 'STATUS_NOT_PENDING');
    end if;
    v_target_triggers := array['order_created_pending', 'unpaid_daily_followup']::text[];
  elsif p_event = 'payment_confirmed' then
    if v_order.app_status <> 'Paid' then
      return jsonb_build_object('order_id', v_order.order_id, 'enqueued', 0, 'cancelled', v_cancelled, 'skipped', 'STATUS_NOT_PAID');
    end if;
    v_target_triggers := array['payment_confirmed']::text[];
  elsif p_event = 'order_rescheduled' then
    if v_order.app_status <> 'Paid' then
      return jsonb_build_object('order_id', v_order.order_id, 'enqueued', 0, 'cancelled', v_cancelled, 'skipped', 'STATUS_NOT_PAID');
    end if;
    v_target_triggers := array['order_rescheduled']::text[];
  end if;

  -- Tentukan kode event_type (SO/WO/WS): prioritas parameter eksplisit -> mapping Scalev -> event_types via kind.
  if p_event_type_code is not null and btrim(p_event_type_code) <> '' then
    v_event_type_codes := array[upper(btrim(p_event_type_code))]::text[];
  else
    select array_agg(distinct upper(btrim(m.event_type_code)))
      into v_event_type_codes
      from public.scalev_variant_mappings m
     where v_order.scalev_variant_unique_id is not null
       and m.variant_unique_id = v_order.scalev_variant_unique_id;

    if v_event_type_codes is null or cardinality(v_event_type_codes) = 0 then
      select array_agg(distinct upper(btrim(et.code)))
        into v_event_type_codes
        from public.event_types et
       where (v_order.event_type = 'Seminar Offline' and et.kind = 'seminar')
          or (v_order.event_type = 'Webinar Online' and et.kind = 'webinar')
          or (v_order.event_type = 'Hybrid' and et.kind = 'hybrid');
    end if;
  end if;

  if v_event_type_codes is null or cardinality(v_event_type_codes) = 0 then
    return jsonb_build_object('order_id', v_order.order_id, 'enqueued', 0, 'cancelled', v_cancelled, 'skipped', 'NO_EVENT_TYPE');
  end if;

  v_wib_date := (p_now at time zone 'Asia/Jakarta')::date;

  for v_rule in
    select r.*
      from public.customer_wa_rules r
     where r.product_id = v_product_id
       and r.is_active = true
       and r.event_type_code = any(v_event_type_codes)
       and r.trigger_type = any(v_target_triggers)
       and v_order.provider = any(r.allowed_providers)
     order by r.priority asc, r.created_at asc
  loop
    if v_rule.trigger_type = 'unpaid_daily_followup' then
      v_sched := ((v_wib_date + greatest(v_rule.offset_days, 1)) + coalesce(v_rule.send_time_wib, time '09:00'))
                 at time zone 'Asia/Jakarta';
    else
      v_sched := p_now + make_interval(mins => greatest(v_rule.offset_minutes, 0));
    end if;

    insert into public.customer_wa_jobs (
      order_id,
      rule_id,
      product_id,
      trigger_type,
      sequence_key,
      target_phone,
      scheduled_at,
      status
    )
    values (
      v_order.order_id,
      v_rule.id,
      v_product_id,
      v_rule.trigger_type,
      v_seq,
      btrim(v_order.phone),
      v_sched,
      'queued'
    )
    on conflict (order_id, rule_id, sequence_key) where rule_id is not null do nothing;

    get diagnostics v_inserted = row_count;
    v_enqueued := v_enqueued + v_inserted;
  end loop;

  return jsonb_build_object(
    'order_id', v_order.order_id,
    'enqueued', v_enqueued,
    'cancelled', v_cancelled
  );
end;
$$;

revoke all on function public.customer_wa_enqueue_for_order(text, text, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.customer_wa_enqueue_for_order(text, text, timestamptz, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. RPC Planner Pengingat Acara & Post-Event (`customer_wa_plan_event_jobs`)
-- ---------------------------------------------------------------------------
create or replace function public.customer_wa_plan_event_jobs(
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_wib_today date := (p_now at time zone 'Asia/Jakarta')::date;
  v_planned integer := 0;
  v_inserted integer := 0;
  v_rec record;
begin
  for v_rec in
    with active_rules as (
      select
        r.id as rule_id,
        r.product_id,
        p.code as product_code,
        r.event_type_code,
        r.trigger_type,
        r.offset_days,
        coalesce(
          r.send_time_wib,
          case when r.trigger_type = 'event_reminder' then time '09:00' else time '10:00' end
        ) as effective_time_wib,
        r.allowed_providers,
        r.attendance_filter,
        et.kind as event_kind
      from public.customer_wa_rules r
      join public.products p on p.id = r.product_id
      left join public.event_types et on upper(btrim(et.code)) = r.event_type_code
      where r.is_active = true
        and r.trigger_type in ('event_reminder', 'post_event_followup')
    ),
    candidate_events as (
      select
        ar.*,
        ec.id as event_calendar_id,
        ec.event_date,
        ec.start_time,
        ec.location,
        ec.batch as event_batch,
        ec.session_code as event_session_code,
        ec.category as event_category,
        ((ec.event_date + ar.offset_days) + ar.effective_time_wib) at time zone 'Asia/Jakarta' as target_scheduled_at
      from active_rules ar
      join public.event_calendar ec
        on public.normalize_code(ec.product_code) = public.normalize_code(ar.product_code)
       and ec.event_date between (v_wib_today - 31) and (v_wib_today + 31)
       and ec.batch is not null
       and (
         (ec.event_type_code is not null and upper(btrim(ec.event_type_code)) = ar.event_type_code)
         or (
           ec.event_type_code is null
           and (
             (ar.event_kind = 'seminar' and ec.category = 'Seminar')
             or (ar.event_kind = 'webinar' and ec.category = 'Webinar')
             or (ar.event_kind = 'hybrid' and ec.category = 'Workshop')
           )
         )
       )
    )
    select
      ce.rule_id,
      ce.product_id,
      ce.trigger_type,
      ce.event_calendar_id,
      ce.target_scheduled_at,
      o.order_id,
      btrim(o.phone) as target_phone
    from candidate_events ce
    join public.orders o
      on o.app_status = 'Paid'
     and o.phone is not null
     and btrim(o.phone) <> ''
     and public.normalize_code(o.product_code) = public.normalize_code(ce.product_code)
     and o.provider = any(ce.allowed_providers)
     and public.normalize_batch(o.effective_batch) = public.normalize_batch(ce.event_batch)
     and (
       ce.event_session_code is null
       or upper(btrim(coalesce(o.effective_session, ''))) = upper(btrim(ce.event_session_code))
     )
     and (
       lower(btrim(coalesce(o.effective_city, ''))) = lower(btrim(ce.location))
       or (
         ce.event_category = 'Webinar'
         and lower(btrim(ce.location)) like '%zoom%'
         and lower(btrim(coalesce(o.effective_city, ''))) like '%zoom%'
       )
     )
     and (
       (ce.event_kind is null)
       or (ce.event_kind = 'seminar' and o.event_type = 'Seminar Offline')
       or (ce.event_kind = 'webinar' and o.event_type = 'Webinar Online')
       or (ce.event_kind = 'hybrid' and o.event_type = 'Hybrid')
     )
    where ce.target_scheduled_at between (p_now - interval '24 hours') and (p_now + interval '24 hours')
      and (
        ce.attendance_filter = 'all'
        or (
          ce.attendance_filter = 'attended'
          and exists (select 1 from public.attendance_events ae where ae.order_id = o.order_id)
        )
        or (
          ce.attendance_filter = 'absent'
          and not exists (select 1 from public.attendance_events ae where ae.order_id = o.order_id)
        )
      )
  loop
    insert into public.customer_wa_jobs (
      order_id,
      rule_id,
      product_id,
      trigger_type,
      sequence_key,
      target_phone,
      event_calendar_id,
      scheduled_at,
      status
    )
    values (
      v_rec.order_id,
      v_rec.rule_id,
      v_rec.product_id,
      v_rec.trigger_type,
      'ev:' || v_rec.event_calendar_id::text,
      v_rec.target_phone,
      v_rec.event_calendar_id,
      v_rec.target_scheduled_at,
      'queued'
    )
    on conflict (order_id, rule_id, sequence_key) where rule_id is not null do nothing;

    get diagnostics v_inserted = row_count;
    v_planned := v_planned + v_inserted;
  end loop;

  return jsonb_build_object('planned', v_planned);
end;
$$;

revoke all on function public.customer_wa_plan_event_jobs(timestamptz) from public, anon, authenticated;
grant execute on function public.customer_wa_plan_event_jobs(timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 5. RPC Claim Batch Pengiriman (`customer_wa_claim`)
-- ---------------------------------------------------------------------------
create or replace function public.customer_wa_claim(
  p_now timestamptz default now(),
  p_limit integer default 12
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 50);
  v_wib_hour integer := extract(hour from (p_now at time zone 'Asia/Jakarta'))::integer;
  v_in_quiet_hours boolean := (v_wib_hour < 8 or v_wib_hour >= 20);
  v_jobs jsonb := '[]'::jsonb;
  v_auto_cancelled integer := 0;
  v_row record;
begin
  -- Pulihkan job yang macet di status `sending` lebih dari 5 menit.
  update public.customer_wa_jobs
     set status = case when attempts < max_attempts then 'queued' else 'failed' end,
         last_error = coalesce(last_error, 'CLAIM_TIMEOUT')
   where status = 'sending'
     and claimed_at is not null
     and claimed_at < p_now - interval '5 minutes';

  for v_row in
    select
      j.id as job_id,
      j.order_id,
      j.rule_id,
      j.product_id,
      j.trigger_type,
      j.target_phone,
      j.event_calendar_id,
      j.attempts,
      j.max_attempts,
      j.rendered_preview as preset_message,
      r.name as rule_name,
      r.message_template,
      r.media_url,
      o.app_status as order_app_status,
      o.name as customer_name,
      o.phone as order_phone,
      o.product_code,
      o.product_name,
      o.event_type,
      o.effective_batch,
      o.effective_session,
      o.effective_city,
      o.payment_link_url,
      o.source as order_source,
      p.code as master_product_code,
      p.name as master_product_name,
      ec.event_date,
      ec.start_time,
      ec.location as event_location
    from public.customer_wa_jobs j
    left join public.customer_wa_rules r on r.id = j.rule_id
    join public.orders o on o.order_id = j.order_id
    join public.products p on p.id = j.product_id
    left join public.event_calendar ec on ec.id = j.event_calendar_id
    where j.status = 'queued'
      and j.scheduled_at <= p_now
      and (
        not v_in_quiet_hours
        or j.trigger_type = 'manual_gateway'
        or coalesce(r.respect_quiet_hours, false) = false
      )
    order by coalesce(r.priority, 50) asc, j.scheduled_at asc, j.created_at asc
    limit v_limit
    for update of j skip locked
  loop
    -- Re-check status order live sebelum mengirim (anti-spam keras).
    if v_row.trigger_type in ('order_created_pending', 'unpaid_daily_followup')
       and v_row.order_app_status <> 'Pending' then
      update public.customer_wa_jobs
         set status = 'cancelled',
             cancel_reason = 'ORDER_NO_LONGER_PENDING'
       where id = v_row.job_id;
      v_auto_cancelled := v_auto_cancelled + 1;
      continue;
    end if;

    if v_row.trigger_type in ('payment_confirmed', 'event_reminder', 'post_event_followup', 'order_rescheduled')
       and v_row.order_app_status <> 'Paid' then
      update public.customer_wa_jobs
         set status = 'cancelled',
             cancel_reason = 'ORDER_NOT_PAID'
       where id = v_row.job_id;
      v_auto_cancelled := v_auto_cancelled + 1;
      continue;
    end if;

    -- Bila aturan sudah dinonaktifkan/dihapus sebelum sempat terkirim (kecuali kirim manual).
    if v_row.trigger_type <> 'manual_gateway' and v_row.message_template is null then
      update public.customer_wa_jobs
         set status = 'cancelled',
             cancel_reason = 'RULE_DELETED'
       where id = v_row.job_id;
      v_auto_cancelled := v_auto_cancelled + 1;
      continue;
    end if;

    update public.customer_wa_jobs
       set status = 'sending',
           attempts = attempts + 1,
           claimed_at = p_now
     where id = v_row.job_id;

    v_jobs := v_jobs || jsonb_build_array(jsonb_build_object(
      'job_id', v_row.job_id,
      'order_id', v_row.order_id,
      'rule_id', v_row.rule_id,
      'rule_name', v_row.rule_name,
      'product_id', v_row.product_id,
      'product_code', coalesce(v_row.product_code, v_row.master_product_code),
      'product_name', coalesce(v_row.product_name, v_row.master_product_name),
      'trigger_type', v_row.trigger_type,
      'target_phone', v_row.target_phone,
      'attempts', v_row.attempts + 1,
      'max_attempts', v_row.max_attempts,
      'message_template', v_row.message_template,
      'preset_message', v_row.preset_message,
      'media_url', v_row.media_url,
      'customer_name', v_row.customer_name,
      'event_type', v_row.event_type,
      'effective_batch', v_row.effective_batch,
      'effective_session', v_row.effective_session,
      'effective_city', v_row.effective_city,
      'payment_link_url', v_row.payment_link_url,
      'order_source', v_row.order_source,
      'event_date', v_row.event_date,
      'start_time', v_row.start_time,
      'event_location', v_row.event_location
    ));
  end loop;

  return jsonb_build_object(
    'jobs', v_jobs,
    'auto_cancelled', v_auto_cancelled,
    'in_quiet_hours', v_in_quiet_hours
  );
end;
$$;

revoke all on function public.customer_wa_claim(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.customer_wa_claim(timestamptz, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 6. RPC Mark Hasil Pengiriman (`customer_wa_mark`) & Retensi 90 Hari
-- ---------------------------------------------------------------------------
create or replace function public.customer_wa_mark(
  p_job_id uuid,
  p_status text,
  p_fonnte_message_id text default null,
  p_fonnte_device_id uuid default null,
  p_error text default null,
  p_cancel_reason text default null,
  p_rendered_preview text default null,
  p_next_retry_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_job public.customer_wa_jobs;
  v_final_status text;
begin
  if p_status not in ('sent', 'failed', 'cancelled') then
    raise exception using errcode = 'DF011', message = 'INVALID_ARGUMENT';
  end if;

  select * into v_job from public.customer_wa_jobs where id = p_job_id for update;
  if not found then
    raise exception using errcode = 'DF014', message = 'RESOURCE_NOT_FOUND';
  end if;

  if p_status = 'sent' then
    v_final_status := 'sent';
    update public.customer_wa_jobs
       set status = 'sent',
           fonnte_message_id = coalesce(nullif(btrim(p_fonnte_message_id), ''), fonnte_message_id),
           fonnte_device_id = coalesce(p_fonnte_device_id, fonnte_device_id),
           rendered_preview = coalesce(p_rendered_preview, rendered_preview),
           sent_at = coalesce(sent_at, now()),
           last_error = null
     where id = p_job_id;
  elsif p_status = 'failed' then
    if p_next_retry_at is not null and v_job.attempts < v_job.max_attempts then
      v_final_status := 'queued';
      update public.customer_wa_jobs
         set status = 'queued',
             scheduled_at = p_next_retry_at,
             fonnte_device_id = coalesce(p_fonnte_device_id, fonnte_device_id),
             rendered_preview = coalesce(p_rendered_preview, rendered_preview),
             last_error = left(coalesce(p_error, 'SEND_FAILED'), 500)
       where id = p_job_id;
    else
      v_final_status := 'failed';
      update public.customer_wa_jobs
         set status = 'failed',
             fonnte_device_id = coalesce(p_fonnte_device_id, fonnte_device_id),
             rendered_preview = coalesce(p_rendered_preview, rendered_preview),
             last_error = left(coalesce(p_error, 'SEND_FAILED'), 500)
       where id = p_job_id;
    end if;
  else
    v_final_status := 'cancelled';
    update public.customer_wa_jobs
       set status = 'cancelled',
           cancel_reason = left(coalesce(nullif(btrim(p_cancel_reason), ''), 'CANCELLED'), 120),
           last_error = left(p_error, 500)
     where id = p_job_id;
  end if;

  return jsonb_build_object(
    'id', p_job_id,
    'status', v_final_status,
    'attempts', v_job.attempts
  );
end;
$$;

revoke all on function public.customer_wa_mark(uuid, text, text, uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.customer_wa_mark(uuid, text, text, uuid, text, text, text, timestamptz) to service_role;

create or replace function public.purge_expired_customer_wa_jobs(
  p_retention_days integer default 90
)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_days integer := greatest(coalesce(p_retention_days, 90), 7);
  v_deleted integer := 0;
begin
  delete from public.customer_wa_jobs
   where status in ('sent', 'delivered', 'read', 'failed', 'cancelled')
     and created_at < now() - make_interval(days => v_days);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.purge_expired_customer_wa_jobs(integer) from public, anon, authenticated;
grant execute on function public.purge_expired_customer_wa_jobs(integer) to service_role;

notify pgrst, 'reload schema';
