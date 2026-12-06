-- A108: Optimasi performa Dashboard skala 50.000+ order.
--
-- Murni additive & metadata-only (ZERO DELETE/UPDATE/TRUNCATE/DROP pada data).
-- 1) 4 indeks komposit pada `orders` & `attendance_events` untuk Index / Index-Only Scan.
-- 2) `dashboard_summary` ditulis ulang menjadi single-pass `SECURITY DEFINER`:
--    - cek izin `operasional.dashboard` & scope produk aktor 1x di awal (bukan RLS per baris);
--    - dynamic WHERE hanya menyertakan filter aktif (tanpa catch-all OR/ILIKE);
--    - 1x LEFT JOIN agregasi `attendance_events` khusus order `Paid` (memakai covering index);
--    - mengembalikan KPI utama sekaligus `by_source` (`orderonline` & `ots`) dalam 1 scan
--      sehingga Dashboard hanya butuh 1 RPC tunggal (turun dari 3 RPC / 2 ronde).

create or replace function public.schema_version() returns integer
language sql immutable set search_path = pg_catalog as $$ select 97 $$;

-- 1. Indeks komposit untuk pola query Dashboard, Order, Presensi, Report Tax, & Data per Sesi.
create index if not exists orders_product_order_date_idx
  on public.orders (product_code, (coalesce(source_created_at, created_at)) desc);

create index if not exists orders_source_order_date_idx
  on public.orders (source, (coalesce(source_created_at, created_at)) desc);

create index if not exists orders_product_effective_batch_paid_idx
  on public.orders (product_code, public.normalize_batch(effective_batch))
  where app_status = 'Paid' and product_parse_status = 'valid';

create index if not exists attendance_events_order_id_type_idx
  on public.attendance_events (order_id, attendance_type);

-- 2. Single-pass dashboard_summary (100% backward-compatible + field tambahan `by_source`).
create or replace function public.dashboard_summary(
  p_search text default null::text,
  p_date_from date default null::date,
  p_date_to date default null::date,
  p_product_code text default null::text,
  p_advertiser_code text default null::text,
  p_event_type text default null::text,
  p_batch text default null::text,
  p_session text default null::text,
  p_city text default null::text,
  p_source text default null::text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog, pg_temp
as $function$
declare
  v_actor uuid := auth.uid();
  v_source text := nullif(btrim(coalesce(p_source, '')), '');
  v_all_products boolean := false;
  v_allowed_products text[] := '{}'::text[];
  v_search text;
  v_from_ts timestamptz;
  v_to_ts timestamptz;
  v_batch text;
  v_city text;
  v_cutoff timestamptz := now() - interval '30 days';
  v_clauses text[] := array[]::text[];
  v_where text;
  v_result jsonb;
begin
  if v_source is not null and v_source not in ('orderonline', 'ots') then
    raise exception using errcode = 'DF011', message = 'INVALID_SOURCE';
  end if;

  if not public.has_permission('operasional.dashboard') then
    raise exception using errcode = 'DF006', message = 'FORBIDDEN';
  end if;

  -- Evaluasi product scope 1x per request (semantik identik dengan actor_can_product / A44).
  select (u.role in ('developer', 'owner') or u.has_all_product_access)
    into v_all_products
    from public.users u
   where u.id = v_actor and u.active;
  v_all_products := coalesce(v_all_products, false);

  if not v_all_products then
    select coalesce(array_agg(distinct a.product_code), '{}'::text[])
      into v_allowed_products
      from public.user_product_access a
     where a.user_id = v_actor;

    if cardinality(v_allowed_products) = 0
       or (p_product_code is not null and not exists (
         select 1
           from unnest(v_allowed_products) ap
          where public.normalize_code(ap) = public.normalize_code(p_product_code)
       )) then
      return jsonb_build_object(
        'leads', 0,
        'paid', 0,
        'paid_tickets', 0,
        'pending', 0,
        'cancelled', 0,
        'conversion_rate', null,
        'gross_amount', 0::numeric(18,2),
        'tax_amount', 0::numeric(18,2),
        'epayment_tax_amount', 0::numeric(18,2),
        'platform_fee_amount', 0::numeric(18,2),
        'net_amount', 0::numeric(18,2),
        'sudah_hadir', 0,
        'belum_hadir', 0,
        'attendance_rate', null,
        'by_source', jsonb_build_object(
          'orderonline', jsonb_build_object('paid', 0, 'paid_tickets', 0, 'gross_amount', 0::numeric(18,2), 'sudah_hadir', 0),
          'ots', jsonb_build_object('paid', 0, 'paid_tickets', 0, 'gross_amount', 0::numeric(18,2), 'sudah_hadir', 0)
        )
      );
    end if;
  end if;

  v_search := case
    when p_search is null or btrim(p_search) = '' then null
    else '%' || replace(replace(replace(p_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  -- Dynamic predicate pruning: hanya pasang filter aktif agar planner memilih composite index.
  if v_search is not null then
    v_clauses := array_append(v_clauses, $q$(
         o.order_id ilike $1::text
      or o.name ilike $1::text
      or o.phone ilike $1::text
      or o.product_raw ilike $1::text
      or o.product_name ilike $1::text
      or o.advertiser_name ilike $1::text
      or o.batch ilike $1::text
      or o.session ilike $1::text
      or o.city ilike $1::text
    )$q$);
  end if;

  if p_date_from is not null then
    v_from_ts := (p_date_from::timestamp at time zone 'Asia/Jakarta');
    v_clauses := array_append(v_clauses, 'coalesce(o.source_created_at, o.created_at) >= $2');
  end if;

  if p_date_to is not null then
    v_to_ts := ((p_date_to + 1)::timestamp at time zone 'Asia/Jakarta');
    v_clauses := array_append(v_clauses, 'coalesce(o.source_created_at, o.created_at) < $3');
  end if;

  if p_product_code is not null then
    v_clauses := array_append(v_clauses, 'o.product_code = $4::text');
  elsif not v_all_products then
    v_clauses := array_append(v_clauses, 'o.product_code = any($10::text[])');
  end if;

  if p_advertiser_code is not null then
    v_clauses := array_append(v_clauses, 'o.advertiser_code = $5::text');
  end if;

  if p_event_type is not null then
    v_clauses := array_append(v_clauses, 'o.event_type = $6::text');
  end if;

  if p_batch is not null then
    v_batch := public.normalize_batch(p_batch);
    v_clauses := array_append(v_clauses, 'public.normalize_batch(o.batch) = $7::text');
  end if;

  if p_session is not null then
    v_clauses := array_append(v_clauses, 'o.session = $8::text');
  end if;

  if p_city is not null then
    v_city := lower(btrim(p_city));
    v_clauses := array_append(v_clauses, 'lower(btrim(o.city)) = $9::text');
  end if;

  v_where := case
    when cardinality(v_clauses) = 0 then 'true'
    else array_to_string(v_clauses, ' and ')
  end;

  execute format($q$
    with filtered as (
      select o.order_id,
             o.source,
             o.app_status,
             o.quantity,
             o.gross_amount,
             o.tax_amount,
             o.net_amount,
             o.epayment_tax_amount,
             o.platform_fee_amount,
             (coalesce(o.source_created_at, o.created_at) < $12) as retention_old
        from public.orders o
       where %s
    ),
    att as (
      select e.order_id,
             count(*) filter (where e.attendance_type = 'seminar')::int as seminar_present,
             bool_or(e.attendance_type = 'webinar') as has_webinar
        from public.attendance_events e
       where e.order_id in (select order_id from filtered where app_status = 'Paid')
       group by e.order_id
    ),
    enriched as (
      select f.source,
             f.app_status,
             f.quantity,
             f.gross_amount,
             f.tax_amount,
             f.net_amount,
             f.epayment_tax_amount,
             f.platform_fee_amount,
             f.retention_old,
             (a.order_id is not null) as has_attendance,
             coalesce(a.seminar_present, 0) as seminar_present,
             coalesce(a.has_webinar, false) as has_webinar
        from filtered f
        left join att a on f.app_status = 'Paid' and a.order_id = f.order_id
    ),
    agg as (
      select
        count(*) filter (where $11::text is null or source = $11::text)::int as leads,
        count(*) filter (where ($11::text is null or source = $11::text) and app_status = 'Paid')::int as paid,
        coalesce(sum(quantity) filter (where ($11::text is null or source = $11::text) and app_status = 'Paid'), 0)::int as paid_tickets,
        coalesce(sum(quantity) filter (
          where ($11::text is null or source = $11::text)
            and app_status = 'Paid'
            and not (retention_old and not has_attendance)
        ), 0)::int as attendance_paid_tickets,
        count(*) filter (where ($11::text is null or source = $11::text) and app_status = 'Pending')::int as pending,
        count(*) filter (where ($11::text is null or source = $11::text) and app_status = 'Cancelled')::int as cancelled,
        coalesce(sum(gross_amount) filter (where ($11::text is null or source = $11::text) and app_status = 'Paid'), 0)::numeric(18,2) as gross_amount,
        coalesce(sum(tax_amount) filter (where ($11::text is null or source = $11::text) and app_status = 'Paid'), 0)::numeric(18,2) as tax_amount,
        coalesce(sum(epayment_tax_amount) filter (where ($11::text is null or source = $11::text) and app_status = 'Paid'), 0)::numeric(18,2) as epayment_tax_amount,
        coalesce(sum(platform_fee_amount) filter (where ($11::text is null or source = $11::text) and app_status = 'Paid'), 0)::numeric(18,2) as platform_fee_amount,
        coalesce(sum(net_amount) filter (where ($11::text is null or source = $11::text) and app_status = 'Paid'), 0)::numeric(18,2) as net_amount,
        coalesce(sum(
          least(quantity, case
            when seminar_present > 0 then seminar_present
            when has_webinar then quantity
            else 0
          end)
        ) filter (
          where ($11::text is null or source = $11::text)
            and app_status = 'Paid'
            and not (retention_old and not has_attendance)
        ), 0)::int as sudah_hadir,
        -- A108: Ringkasan per Sumber dalam 1 pass yang sama (tanpa scan ulang).
        count(*) filter (where source = 'orderonline' and app_status = 'Paid')::int as online_paid,
        coalesce(sum(quantity) filter (where source = 'orderonline' and app_status = 'Paid'), 0)::int as online_paid_tickets,
        coalesce(sum(gross_amount) filter (where source = 'orderonline' and app_status = 'Paid'), 0)::numeric(18,2) as online_gross_amount,
        coalesce(sum(
          least(quantity, case
            when seminar_present > 0 then seminar_present
            when has_webinar then quantity
            else 0
          end)
        ) filter (
          where source = 'orderonline'
            and app_status = 'Paid'
            and not (retention_old and not has_attendance)
        ), 0)::int as online_sudah_hadir,
        count(*) filter (where source = 'ots' and app_status = 'Paid')::int as ots_paid,
        coalesce(sum(quantity) filter (where source = 'ots' and app_status = 'Paid'), 0)::int as ots_paid_tickets,
        coalesce(sum(gross_amount) filter (where source = 'ots' and app_status = 'Paid'), 0)::numeric(18,2) as ots_gross_amount,
        coalesce(sum(
          least(quantity, case
            when seminar_present > 0 then seminar_present
            when has_webinar then quantity
            else 0
          end)
        ) filter (
          where source = 'ots'
            and app_status = 'Paid'
            and not (retention_old and not has_attendance)
        ), 0)::int as ots_sudah_hadir
      from enriched
    )
    select jsonb_build_object(
      'leads', a.leads,
      'paid', a.paid,
      'paid_tickets', a.paid_tickets,
      'pending', a.pending,
      'cancelled', a.cancelled,
      'conversion_rate', case when a.leads > 0 then round(a.paid::numeric / a.leads, 4) else null end,
      'gross_amount', a.gross_amount,
      'tax_amount', a.tax_amount,
      'epayment_tax_amount', a.epayment_tax_amount,
      'platform_fee_amount', a.platform_fee_amount,
      'net_amount', a.net_amount,
      'sudah_hadir', a.sudah_hadir,
      'belum_hadir', greatest(a.attendance_paid_tickets - a.sudah_hadir, 0),
      'attendance_rate', case when a.attendance_paid_tickets > 0 then round(a.sudah_hadir::numeric / a.attendance_paid_tickets, 4) else null end,
      'by_source', jsonb_build_object(
        'orderonline', jsonb_build_object(
          'paid', a.online_paid,
          'paid_tickets', a.online_paid_tickets,
          'gross_amount', a.online_gross_amount,
          'sudah_hadir', a.online_sudah_hadir
        ),
        'ots', jsonb_build_object(
          'paid', a.ots_paid,
          'paid_tickets', a.ots_paid_tickets,
          'gross_amount', a.ots_gross_amount,
          'sudah_hadir', a.ots_sudah_hadir
        )
      )
    )
    from agg a
  $q$, v_where)
  into v_result
  using v_search, v_from_ts, v_to_ts, p_product_code, p_advertiser_code,
        p_event_type, v_batch, p_session, v_city, v_allowed_products, v_source, v_cutoff;

  return v_result;
end;
$function$;

revoke all on function public.dashboard_summary(text, date, date, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.dashboard_summary(text, date, date, text, text, text, text, text, text, text) to authenticated;
