-- 20261207100000_ad_spend_kpi_and_permanent_history — A109 (7 Des 2026).
--
-- 1. Menandai Card Report sebagai Selesai tidak lagi mengubah angka Card KPI,
--    Tiket Paid per Sesi, maupun Perbandingan Pengiklan pada rentang tanggal mana pun:
--    selama rincian harian (ad_spend_report_entries) masih ada (masa draft 3 bulan),
--    ketiganya menghitung langsung dari rincian harian sesuai filter tanggal.
--    Status 'berjalan' vs 'selesai' hanya memisahkan popup Laporan Iklan / tab Laporan Berjalan
--    dari arsip tab Laporan Selesai.
-- 2. Menyimpan permanen rincian Tiket Paid per Sesi (session_breakdown) di ad_spend_resumes
--    (plus backfill data lama). Setelah >3 bulan diringkas (Final / card_id IS NULL),
--    resume Final mengikuti Opsi A di Report Spend: hanya ikut ke KPI/Tiket/Perbandingan
--    bila tidak ada filter tanggal atau seluruh rentang resume tercakup di dalam filter.
-- 3. Melindungi Performa Analitik (advertiser_performance, performance_month_resume) dan
--    Kalender Iklan (ad_calendar_publish_date) dengan fallback ke ad_spend_resumes saat
--    rincian harian sudah diringkas pasca purge 3 bulan — nol duplikasi tabel, data tiap
--    pengiklan tidak pernah hilang.

create or replace function public.schema_version() returns integer
language sql immutable set search_path = pg_catalog as $$ select 98 $$;

-- ---------------------------------------------------------------------------
-- 1. Kolom permanen session_breakdown pada ad_spend_resumes + refresh_ad_spend_resume
-- ---------------------------------------------------------------------------
alter table public.ad_spend_resumes
  add column if not exists session_breakdown jsonb not null default '[]'::jsonb;

create or replace function public.refresh_ad_spend_resume(p_card_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_card public.ad_spend_cards;
  v_product public.products;
  v_advertiser public.advertisers;
  v_date_from date;
  v_date_to date;
  v_spend numeric(18,2);
  v_tax numeric(18,2);
  v_leads integer;
  v_paid integer;
  v_tickets integer;
  v_omzet numeric(18,2);
  v_sessions jsonb;
begin
  select * into v_card from public.ad_spend_cards where id = p_card_id;
  if not found then return; end if;
  select * into v_product from public.products where id = v_card.product_id;
  select * into v_advertiser from public.advertisers where id = v_card.advertiser_id;
  if v_product.id is null or v_advertiser.id is null then return; end if;

  select min(e.date_from), max(e.date_to)
    into v_date_from, v_date_to
    from public.ad_spend_report_entries e
   where e.card_id = p_card_id;
  if v_date_from is null then return; end if;

  select coalesce(sum(r.spend), 0)::numeric(18,2),
         coalesce(sum(round(r.spend * r.tax_percent / 100, 2)), 0)::numeric(18,2)
    into v_spend, v_tax
    from public.ad_spend_reports r
   where r.card_id = p_card_id;

  with ranges as (
    select e.date_from, e.date_to
      from public.ad_spend_report_entries e
     where e.card_id = p_card_id
    union all
    select r.date_from, r.date_to
      from public.ad_spend_reports r
     where r.card_id = p_card_id and r.entry_id is null
  ),
  matched as (
    select o.order_id, o.app_status, o.quantity, o.gross_amount,
           o.session, o.city, o.event_type
      from ranges r
      join public.orders o
        on public.normalize_code(o.product_code) = public.normalize_code(v_product.code)
       and public.normalize_code(o.advertiser_code) = public.normalize_code(v_advertiser.code)
       and public.normalize_batch(o.batch) = v_card.batch
       and coalesce(o.source_created_at, o.created_at) >= (r.date_from::timestamp at time zone 'Asia/Jakarta')
       and coalesce(o.source_created_at, o.created_at) < ((r.date_to + 1)::timestamp at time zone 'Asia/Jakarta')
       and (v_card.event_type is null or o.event_type = v_card.event_type)
  ),
  distinct_orders as (
    select distinct on (order_id)
           order_id, app_status, quantity, gross_amount,
           session, city, event_type
      from matched
     order by order_id
  ),
  session_agg as (
    select max(session) as session,
           max(city) as city,
           event_type,
           sum(quantity)::int as tickets
      from distinct_orders
     where app_status = 'Paid'
     group by upper(btrim(session)), lower(btrim(city)), event_type
  )
  select count(*)::int,
         count(*) filter (where app_status = 'Paid')::int,
         coalesce(sum(quantity) filter (where app_status = 'Paid'), 0)::int,
         coalesce(sum(gross_amount) filter (where app_status = 'Paid'), 0)::numeric(18,2),
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'session', s.session,
             'city', s.city,
             'event_type', s.event_type,
             'tickets', s.tickets
           ) order by lower(btrim(s.city)) nulls last,
                      nullif(regexp_replace(upper(btrim(s.session)), '\D', '', 'g'), '')::bigint nulls last,
                      upper(btrim(s.session)) nulls last)
             from session_agg s
         ), '[]'::jsonb)
    into v_leads, v_paid, v_tickets, v_omzet, v_sessions
    from distinct_orders;

  insert into public.ad_spend_resumes (
    card_id, advertiser_id, advertiser_code, advertiser_name,
    product_code, product_name, batch, event_type, name,
    date_from, date_to, spend, tax_amount, total_spend,
    leads, paid, tickets, omzet, session_breakdown, finished_at, frozen_at
  )
  values (
    v_card.id, v_card.advertiser_id, v_advertiser.code, v_advertiser.name,
    v_product.code, v_product.name, v_card.batch, v_card.event_type, v_card.name,
    v_date_from, v_date_to, v_spend, v_tax, v_spend + v_tax,
    v_leads, v_paid, v_tickets, v_omzet, coalesce(v_sessions, '[]'::jsonb),
    coalesce(v_card.finished_at, now()), null
  )
  on conflict (card_id) do update
    set advertiser_id = excluded.advertiser_id,
        advertiser_code = excluded.advertiser_code,
        advertiser_name = excluded.advertiser_name,
        product_code = excluded.product_code,
        product_name = excluded.product_name,
        batch = excluded.batch,
        event_type = excluded.event_type,
        name = excluded.name,
        date_from = excluded.date_from,
        date_to = excluded.date_to,
        spend = excluded.spend,
        tax_amount = excluded.tax_amount,
        total_spend = excluded.total_spend,
        leads = excluded.leads,
        paid = excluded.paid,
        tickets = excluded.tickets,
        omzet = excluded.omzet,
        session_breakdown = excluded.session_breakdown,
        finished_at = excluded.finished_at,
        frozen_at = null,
        updated_at = now();
end $$;
revoke all on function public.refresh_ad_spend_resume(uuid) from public, anon, authenticated;
grant execute on function public.refresh_ad_spend_resume(uuid) to service_role;

-- Backfill satu kali session_breakdown untuk semua resume yang sudah ada (draft maupun final).
do $$
declare
  v_rec record;
  v_sessions jsonb;
begin
  for v_rec in select id, card_id, frozen_at, product_code, advertiser_code, batch, event_type, date_from, date_to
                 from public.ad_spend_resumes
  loop
    if v_rec.card_id is not null and v_rec.frozen_at is null then
      perform public.refresh_ad_spend_resume(v_rec.card_id);
    else
      with session_agg as (
        select max(o.session) as session,
               max(o.city) as city,
               o.event_type,
               sum(o.quantity)::int as tickets
          from public.orders o
         where o.app_status = 'Paid'
           and public.normalize_code(o.product_code) = public.normalize_code(v_rec.product_code)
           and public.normalize_code(o.advertiser_code) = public.normalize_code(v_rec.advertiser_code)
           and public.normalize_batch(o.batch) = public.normalize_batch(v_rec.batch)
           and coalesce(o.source_created_at, o.created_at) >= (v_rec.date_from::timestamp at time zone 'Asia/Jakarta')
           and coalesce(o.source_created_at, o.created_at) < ((v_rec.date_to + 1)::timestamp at time zone 'Asia/Jakarta')
           and (v_rec.event_type is null or o.event_type = v_rec.event_type)
         group by upper(btrim(o.session)), lower(btrim(o.city)), o.event_type
      )
      select coalesce((
        select jsonb_agg(jsonb_build_object(
          'session', s.session,
          'city', s.city,
          'event_type', s.event_type,
          'tickets', s.tickets
        ) order by lower(btrim(s.city)) nulls last,
                   nullif(regexp_replace(upper(btrim(s.session)), '\D', '', 'g'), '')::bigint nulls last,
                   upper(btrim(s.session)) nulls last)
          from session_agg s
      ), '[]'::jsonb)
        into v_sessions;

      update public.ad_spend_resumes
         set session_breakdown = coalesce(v_sessions, '[]'::jsonb)
       where id = v_rec.id;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. RPC ad_spend_report: KPI, Tiket per Sesi, & Perbandingan berbasis entry harian
--    untuk semua card (berjalan + selesai draft) + fallback resume Final (Opsi A).
-- ---------------------------------------------------------------------------
create or replace function public.ad_spend_report(
  p_date_from date default null,
  p_date_to date default null,
  p_product_code text default null,
  p_advertiser_code text default null,
  p_batch text default null,
  p_event_type text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_own_advertiser uuid;
  v_can_manage boolean;
  v_result jsonb;
begin
  if not public.has_permission('operasional.report_spend') then
    raise exception using errcode = 'DF006', message = 'FORBIDDEN';
  end if;
  select advertiser_id into v_own_advertiser from public.users where id = v_actor;
  v_can_manage := public.has_permission('action.manage_spend');

  with all_cards as (
    select c.id, c.name, c.status, c.batch, c.event_type,
           c.advertiser_id, c.product_id,
           p.code as product_code, p.name as product_name,
           a.code as advertiser_code, a.name as advertiser_name
      from public.ad_spend_cards c
      join public.products p on p.id = c.product_id
      join public.advertisers a on a.id = c.advertiser_id
     where c.status in ('berjalan', 'selesai')
       and public.actor_can_product(v_actor, p.code)
       and (p_product_code is null or p.code_normalized = public.normalize_code(p_product_code))
       and (p_advertiser_code is null or a.code_normalized = public.normalize_code(p_advertiser_code))
       and (p_batch is null or btrim(p_batch) = '' or c.batch = public.normalize_batch(btrim(p_batch)))
       and (p_event_type is null or btrim(p_event_type) = '' or c.event_type = btrim(p_event_type))
  ),
  -- A89: popup Laporan Iklan hanya menampilkan card Berjalan milik akun Advertiser sendiri
  -- (staff tanpa advertiser_id melihat semua card Berjalan dalam scope produk).
  visible_cards as (
    select cb.*
      from all_cards cb
     where cb.status = 'berjalan'
       and (v_own_advertiser is null or cb.advertiser_id = v_own_advertiser)
  ),
  -- A109: entry_base memuat rincian harian dari card Berjalan MAUPUN card Selesai (masa draft 3 bulan)
  -- yang masuk rentang filter tanggal, sehingga menandai Selesai tidak mengubah angka KPI/Tiket/Perbandingan.
  entry_base as (
    select e.id, e.card_id, e.date_from, e.date_to,
           cb.name as card_name, cb.status as card_status,
           cb.product_code, cb.product_name,
           cb.advertiser_id, cb.advertiser_code, cb.advertiser_name,
           cb.batch, cb.event_type,
           coalesce(sum(l.spend), 0)::numeric(18,2) as spend,
           coalesce(sum(round(l.spend * l.tax_percent / 100, 2)), 0)::numeric(18,2) as tax_amount
      from public.ad_spend_report_entries e
      join all_cards cb on cb.id = e.card_id
      left join public.ad_spend_reports l on l.entry_id = e.id
     where (p_date_from is null or e.date_to >= p_date_from)
       and (p_date_to is null or e.date_from <= p_date_to)
     group by e.id, e.card_id, e.date_from, e.date_to,
              cb.name, cb.status, cb.product_code, cb.product_name,
              cb.advertiser_id, cb.advertiser_code, cb.advertiser_name,
              cb.batch, cb.event_type
  ),
  entry_matched as (
    select eb.id as entry_id, o.order_id, o.app_status, o.quantity, o.gross_amount,
           o.session, o.city, o.event_type,
           eb.product_code, eb.product_name, eb.batch, eb.event_type as report_event_type,
           eb.advertiser_id, eb.advertiser_code, eb.advertiser_name
      from entry_base eb
      join public.orders o
        on public.normalize_code(o.product_code) = public.normalize_code(eb.product_code)
       and public.normalize_code(o.advertiser_code) = public.normalize_code(eb.advertiser_code)
       and public.normalize_batch(o.batch) = eb.batch
       and coalesce(o.source_created_at, o.created_at) >= (eb.date_from::timestamp at time zone 'Asia/Jakarta')
       and coalesce(o.source_created_at, o.created_at) < ((eb.date_to + 1)::timestamp at time zone 'Asia/Jakarta')
       and (eb.event_type is null or o.event_type = eb.event_type)
  ),
  entry_per as (
    select d.entry_id,
           count(*)::int as leads,
           count(*) filter (where d.app_status = 'Paid')::int as paid,
           coalesce(sum(d.quantity) filter (where d.app_status = 'Paid'), 0)::int as tickets,
           coalesce(sum(d.gross_amount) filter (where d.app_status = 'Paid'), 0)::numeric(18,2) as omzet
      from (
        select distinct on (entry_id, order_id)
               entry_id, order_id, app_status, quantity, gross_amount
          from entry_matched
         order by entry_id, order_id
      ) d
     group by d.entry_id
  ),
  entry_rows as (
    select eb.*,
           coalesce(ep.leads, 0) as leads,
           coalesce(ep.paid, 0) as paid,
           coalesce(ep.tickets, 0) as tickets,
           coalesce(ep.omzet, 0)::numeric(18,2) as omzet
      from entry_base eb
      left join entry_per ep on ep.entry_id = eb.id
  ),
  kpi_distinct_orders as (
    select distinct on (order_id)
           order_id, app_status, quantity, gross_amount, session, city, event_type,
           product_code, product_name, batch, report_event_type,
           advertiser_code, advertiser_name
      from entry_matched
     order by order_id
  ),
  kpi_order_totals as (
    select count(*)::int as leads,
           count(*) filter (where app_status = 'Paid')::int as paid,
           coalesce(sum(quantity) filter (where app_status = 'Paid'), 0)::int as tickets,
           coalesce(sum(gross_amount) filter (where app_status = 'Paid'), 0)::numeric(18,2) as omzet
      from kpi_distinct_orders
  ),
  entry_totals as (
    select coalesce(sum(spend), 0)::numeric(18,2) as spend,
           coalesce(sum(tax_amount), 0)::numeric(18,2) as tax_amount
      from entry_rows
  ),
  -- A109 Opsi A: hanya resume Final (rincian hariannya sudah diringkas pasca 3 bulan)
  -- yang dihitung dari ad_spend_resumes, dan hanya bila tidak ada filter tanggal ATAU
  -- seluruh periode resume tercakup di dalam rentang filter.
  frozen_resume_base as (
    select r.*
      from public.ad_spend_resumes r
     where public.actor_can_product(v_actor, r.product_code)
       and (
         r.card_id is null
         or not exists (
           select 1 from public.ad_spend_report_entries e where e.card_id = r.card_id
         )
       )
       and (p_date_from is null or r.date_from >= p_date_from)
       and (p_date_to is null or r.date_to <= p_date_to)
       and (p_product_code is null or public.normalize_code(r.product_code) = public.normalize_code(p_product_code))
       and (p_advertiser_code is null or public.normalize_code(r.advertiser_code) = public.normalize_code(p_advertiser_code))
       and (p_batch is null or btrim(p_batch) = '' or r.batch = public.normalize_batch(btrim(p_batch)))
       and (p_event_type is null or btrim(p_event_type) = '' or r.event_type = btrim(p_event_type))
  ),
  -- A92: daftar Laporan Selesai adalah arsip, tidak memakai filter tanggal.
  resume_list as (
    select r.*,
           (r.frozen_at is null) as is_draft,
           (r.finished_at + interval '3 months')::date as retention_until
      from public.ad_spend_resumes r
     where public.actor_can_product(v_actor, r.product_code)
       and (p_product_code is null or public.normalize_code(r.product_code) = public.normalize_code(p_product_code))
       and (p_advertiser_code is null or public.normalize_code(r.advertiser_code) = public.normalize_code(p_advertiser_code))
       and (p_batch is null or btrim(p_batch) = '' or r.batch = public.normalize_batch(btrim(p_batch)))
       and (p_event_type is null or btrim(p_event_type) = '' or r.event_type = btrim(p_event_type))
  ),
  frozen_resume_totals as (
    select coalesce(sum(spend), 0)::numeric(18,2) as spend,
           coalesce(sum(tax_amount), 0)::numeric(18,2) as tax_amount,
           coalesce(sum(total_spend), 0)::numeric(18,2) as total_spend,
           coalesce(sum(leads), 0)::int as leads,
           coalesce(sum(paid), 0)::int as paid,
           coalesce(sum(tickets), 0)::int as tickets,
           coalesce(sum(omzet), 0)::numeric(18,2) as omzet
      from frozen_resume_base
  ),
  session_cells_raw as (
    select upper(btrim(session)) as session_key,
           lower(btrim(city)) as city_key,
           event_type,
           public.normalize_code(advertiser_code) as advertiser_key,
           session, city, advertiser_code, advertiser_name,
           quantity::int as tickets
      from kpi_distinct_orders
     where app_status = 'Paid'
    union all
    select upper(btrim(elem->>'session')) as session_key,
           lower(btrim(elem->>'city')) as city_key,
           nullif(elem->>'event_type', '') as event_type,
           public.normalize_code(fr.advertiser_code) as advertiser_key,
           elem->>'session' as session,
           elem->>'city' as city,
           fr.advertiser_code,
           fr.advertiser_name,
           coalesce((elem->>'tickets')::int, 0) as tickets
      from frozen_resume_base fr
      cross join lateral jsonb_array_elements(coalesce(fr.session_breakdown, '[]'::jsonb)) elem
     where coalesce((elem->>'tickets')::int, 0) > 0
  ),
  session_cells as (
    select session_key, city_key, event_type, advertiser_key,
           max(session) as session,
           max(city) as city,
           max(advertiser_code) as advertiser_code,
           max(advertiser_name) as advertiser_name,
           sum(tickets)::int as tickets
      from session_cells_raw
     group by session_key, city_key, event_type, advertiser_key
  ),
  session_rows as (
    select session_key, city_key, event_type, max(session) as session, max(city) as city,
           sum(tickets)::int as tickets
      from session_cells
     group by session_key, city_key, event_type
  ),
  session_advertisers as (
    select advertiser_key, max(advertiser_code) as advertiser_code,
           max(advertiser_name) as advertiser_name, sum(tickets)::int as tickets
      from session_cells
     group by advertiser_key
  ),
  comparison_spend as (
    select public.normalize_code(er.product_code) as product_key,
           max(er.product_code) as product_code,
           max(er.product_name) as product_name,
           er.batch,
           er.event_type,
           public.normalize_code(er.advertiser_code) as advertiser_key,
           max(er.advertiser_code) as advertiser_code,
           max(er.advertiser_name) as advertiser_name,
           sum(er.spend)::numeric(18,2) as spend,
           sum(er.tax_amount)::numeric(18,2) as tax_amount
      from entry_rows er
     group by public.normalize_code(er.product_code), er.batch, er.event_type, public.normalize_code(er.advertiser_code)
  ),
  comparison_orders as (
    select public.normalize_code(d.product_code) as product_key,
           d.batch,
           d.report_event_type as event_type,
           public.normalize_code(d.advertiser_code) as advertiser_key,
           count(d.order_id)::int as leads,
           count(d.order_id) filter (where d.app_status = 'Paid')::int as paid,
           coalesce(sum(d.quantity) filter (where d.app_status = 'Paid'), 0)::int as tickets,
           coalesce(sum(d.gross_amount) filter (where d.app_status = 'Paid'), 0)::numeric(18,2) as omzet
      from kpi_distinct_orders d
     group by public.normalize_code(d.product_code), d.batch, d.report_event_type, public.normalize_code(d.advertiser_code)
  ),
  comparison_raw as (
    select s.product_key, s.product_code, s.product_name, s.batch, s.event_type,
           s.advertiser_key, s.advertiser_code, s.advertiser_name,
           s.spend, s.tax_amount, (s.spend + s.tax_amount)::numeric(18,2) as total_spend,
           coalesce(o.leads, 0) as leads,
           coalesce(o.paid, 0) as paid,
           coalesce(o.tickets, 0) as tickets,
           coalesce(o.omzet, 0)::numeric(18,2) as omzet
      from comparison_spend s
      left join comparison_orders o
        on o.product_key = s.product_key
       and o.batch = s.batch
       and o.event_type is not distinct from s.event_type
       and o.advertiser_key = s.advertiser_key
    union all
    select public.normalize_code(fr.product_code) as product_key,
           fr.product_code, fr.product_name, fr.batch, fr.event_type,
           public.normalize_code(fr.advertiser_code) as advertiser_key,
           fr.advertiser_code, fr.advertiser_name,
           fr.spend::numeric(18,2), fr.tax_amount::numeric(18,2), fr.total_spend::numeric(18,2),
           fr.leads, fr.paid, fr.tickets, fr.omzet::numeric(18,2)
      from frozen_resume_base fr
  ),
  comparison as (
    select max(product_code) as product_code,
           max(product_name) as product_name,
           batch, event_type,
           max(advertiser_code) as advertiser_code,
           max(advertiser_name) as advertiser_name,
           sum(spend)::numeric(18,2) as spend,
           sum(tax_amount)::numeric(18,2) as tax_amount,
           sum(total_spend)::numeric(18,2) as total_spend,
           sum(leads)::int as leads,
           sum(paid)::int as paid,
           sum(tickets)::int as tickets,
           sum(omzet)::numeric(18,2) as omzet
      from comparison_raw
     group by product_key, batch, event_type, advertiser_key
  )
  select jsonb_build_object(
    'summary', jsonb_build_object(
      'reports', (select count(*) from entry_rows) + (select count(*) from frozen_resume_base),
      'spend', (select spend from entry_totals) + (select spend from frozen_resume_totals),
      'tax_amount', (select tax_amount from entry_totals) + (select tax_amount from frozen_resume_totals),
      'total_spend', (select spend + tax_amount from entry_totals) + (select total_spend from frozen_resume_totals),
      'leads', (select leads from kpi_order_totals) + (select leads from frozen_resume_totals),
      'paid', (select paid from kpi_order_totals) + (select paid from frozen_resume_totals),
      'tickets', (select tickets from kpi_order_totals) + (select tickets from frozen_resume_totals),
      'omzet', (select omzet from kpi_order_totals) + (select omzet from frozen_resume_totals)
    ),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', cb.id,
        'name', cb.name,
        'status', cb.status,
        'product_code', cb.product_code,
        'product_name', cb.product_name,
        'advertiser_code', cb.advertiser_code,
        'advertiser_name', cb.advertiser_name,
        'batch', cb.batch,
        'event_type', cb.event_type,
        'own', v_own_advertiser is not null and cb.advertiser_id = v_own_advertiser,
        'can_edit', v_can_manage or (v_own_advertiser is not null and cb.advertiser_id = v_own_advertiser)
      ) order by cb.name, cb.product_name, cb.batch)
      from visible_cards cb
    ), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', er.id,
        'card_id', er.card_id,
        'card_name', er.card_name,
        'date_from', er.date_from,
        'date_to', er.date_to,
        'product_code', er.product_code,
        'product_name', er.product_name,
        'advertiser_code', er.advertiser_code,
        'advertiser_name', er.advertiser_name,
        'batch', er.batch,
        'event_type', er.event_type,
        'spend', er.spend,
        'tax_amount', er.tax_amount,
        'tax_percent', case when er.spend > 0 then round(er.tax_amount / er.spend * 100, 2) else 0 end,
        'total_spend', er.spend + er.tax_amount,
        'leads', er.leads,
        'paid', er.paid,
        'tickets', er.tickets,
        'omzet', er.omzet,
        'own', v_own_advertiser is not null and er.advertiser_id = v_own_advertiser,
        'can_edit', v_can_manage or (v_own_advertiser is not null and er.advertiser_id = v_own_advertiser),
        'spends', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', l.id,
            'date_from', l.date_from,
            'date_to', l.date_to,
            'spend', l.spend,
            'tax_percent', l.tax_percent,
            'tax_amount', round(l.spend * l.tax_percent / 100, 2)
          ) order by l.created_at, l.id)
            from public.ad_spend_reports l
           where l.entry_id = er.id
        ), '[]'::jsonb)
      ) order by er.date_to desc, er.date_from desc, er.card_name)
      from entry_rows er
      where er.card_status = 'berjalan'
    ), '[]'::jsonb),
    'resumes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', rb.id,
        'card_id', rb.card_id,
        'name', rb.name,
        'status', case when rb.frozen_at is null then 'draft' else 'final' end,
        'frozen', rb.frozen_at is not null,
        'date_from', rb.date_from,
        'date_to', rb.date_to,
        'finished_at', rb.finished_at,
        'retention_until', rb.retention_until,
        'product_code', rb.product_code,
        'product_name', rb.product_name,
        'advertiser_code', rb.advertiser_code,
        'advertiser_name', rb.advertiser_name,
        'batch', rb.batch,
        'event_type', rb.event_type,
        'spend', rb.spend,
        'tax_amount', rb.tax_amount,
        'tax_percent', case when rb.spend > 0 then round(rb.tax_amount / rb.spend * 100, 2) else 0 end,
        'total_spend', rb.total_spend,
        'leads', rb.leads,
        'paid', rb.paid,
        'tickets', rb.tickets,
        'omzet', rb.omzet,
        'own', v_own_advertiser is not null and rb.advertiser_id = v_own_advertiser,
        'can_edit', rb.frozen_at is null and (
          v_can_manage or (v_own_advertiser is not null and rb.advertiser_id = v_own_advertiser)
        ),
        'can_activate', rb.frozen_at is null and rb.card_id is not null and (
          v_can_manage or (v_own_advertiser is not null and rb.advertiser_id = v_own_advertiser)
        ),
        'entries', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', e.id,
            'date_from', e.date_from,
            'date_to', e.date_to,
            'spend', coalesce((select sum(l.spend) from public.ad_spend_reports l where l.entry_id = e.id), 0),
            'tax_amount', coalesce((
              select sum(round(l.spend * l.tax_percent / 100, 2))
                from public.ad_spend_reports l where l.entry_id = e.id
            ), 0)
          ) order by e.date_from, e.id)
            from public.ad_spend_report_entries e
           where e.card_id = rb.card_id
        ), '[]'::jsonb)
      ) order by rb.finished_at desc, rb.date_to desc, rb.date_from desc, rb.name)
      from resume_list rb
    ), '[]'::jsonb),
    'sessions', jsonb_build_object(
      'tickets', (select coalesce(sum(tickets), 0) from session_rows),
      'advertisers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'advertiser_code', sa.advertiser_code,
          'advertiser_name', sa.advertiser_name,
          'tickets', sa.tickets
        ) order by sa.advertiser_key)
        from session_advertisers sa
      ), '[]'::jsonb),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'session', s.session,
          'city', s.city,
          'event_type', s.event_type,
          'tickets', s.tickets,
          'advertisers', (
            select jsonb_agg(jsonb_build_object('advertiser_code', c.advertiser_code, 'tickets', c.tickets) order by c.advertiser_key)
              from session_cells c
             where c.session_key is not distinct from s.session_key
               and c.city_key is not distinct from s.city_key
               and c.event_type is not distinct from s.event_type
          )
        ) order by s.city_key nulls last, nullif(regexp_replace(s.session_key, '\D', '', 'g'), '')::bigint nulls last, s.session_key nulls last)
        from session_rows s
      ), '[]'::jsonb)
    ),
    'comparison', jsonb_build_object(
      'totals', jsonb_build_object(
        'spend', (select coalesce(sum(spend), 0) from comparison),
        'tax_amount', (select coalesce(sum(tax_amount), 0) from comparison),
        'total_spend', (select coalesce(sum(total_spend), 0) from comparison),
        'leads', (select coalesce(sum(leads), 0) from comparison),
        'paid', (select coalesce(sum(paid), 0) from comparison),
        'tickets', (select coalesce(sum(tickets), 0) from comparison),
        'omzet', (select coalesce(sum(omzet), 0) from comparison)
      ),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'product_code', c.product_code,
          'product_name', c.product_name,
          'batch', c.batch,
          'event_type', c.event_type,
          'advertiser_code', c.advertiser_code,
          'advertiser_name', c.advertiser_name,
          'spend', c.spend,
          'tax_amount', c.tax_amount,
          'total_spend', c.total_spend,
          'leads', c.leads,
          'paid', c.paid,
          'tickets', c.tickets,
          'omzet', c.omzet
        ) order by c.tickets desc, c.omzet desc, c.advertiser_name)
        from comparison c
      ), '[]'::jsonb)
    )
  ) into v_result;

  return v_result;
end $$;

revoke all on function public.ad_spend_report(date, date, text, text, text, text) from public, anon, authenticated;
grant execute on function public.ad_spend_report(date, date, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Kalender Iklan: fallback ad_spend_resumes untuk tanggal tayang batch lama
-- ---------------------------------------------------------------------------
create or replace function public.ad_calendar_publish_date(
  p_advertiser_id uuid,
  p_product_id uuid,
  p_batch text
)
returns table (publish_date date, publish_source text)
language sql
stable
security definer
set search_path = public, pg_catalog, pg_temp
as $$
  with lead_date as (
    select min((coalesce(o.source_created_at, o.created_at) at time zone 'Asia/Jakarta')::date) as published_on
      from public.orders o
      join public.products p on p.id = p_product_id
      join public.advertisers a on a.id = p_advertiser_id
     where public.normalize_code(o.product_code) = p.code_normalized
       and public.normalize_code(o.advertiser_code) = a.code_normalized
       and public.normalize_batch(o.batch) = p_batch
       and o.product_parse_status = 'valid'
       -- OTS bukan iklan: pendaftaran meja tidak membuktikan iklan tayang.
       and coalesce(o.source, 'orderonline') <> 'ots'
  ),
  report_date as (
    select min(published_on) as published_on
      from (
        select min(r.date_from) as published_on
          from public.ad_spend_reports r
         where r.advertiser_id = p_advertiser_id
           and r.product_id = p_product_id
           and r.batch = p_batch
        union all
        select min(rs.date_from) as published_on
          from public.ad_spend_resumes rs
          join public.products p on p.id = p_product_id
          join public.advertisers a on a.id = p_advertiser_id
         where public.normalize_code(rs.advertiser_code) = a.code_normalized
           and public.normalize_code(rs.product_code) = p.code_normalized
           and public.normalize_batch(rs.batch) = public.normalize_batch(p_batch)
      ) src
  )
  select coalesce(l.published_on, r.published_on),
         case
           when l.published_on is not null then 'order'
           when r.published_on is not null then 'report'
           else null
         end
    from lead_date l, report_date r
$$;
revoke all on function public.ad_calendar_publish_date(uuid, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Performa Analitik: fallback ad_spend_resumes pasca purge 3 bulan
--    (tidak ada duplikasi tabel; data pengiklan tidak pernah hilang).
-- ---------------------------------------------------------------------------
create or replace function public.performance_month_resume(p_month date)
returns table (
  advertiser_code text,
  advertiser_name text,
  product_code text,
  product_name text,
  leads integer,
  paid integer,
  tickets integer,
  omzet numeric,
  spend numeric,
  tax_amount numeric,
  total_spend numeric,
  profit numeric,
  closing_rate numeric,
  roas numeric
)
language sql
stable
security definer
set search_path = public, pg_catalog, pg_temp
as $$
  with bounds as (
    select date_trunc('month', p_month)::date as m_start,
           (date_trunc('month', p_month) + interval '1 month')::date as m_end_excl
  ),
  orders_m as (
    select public.normalize_code(o.advertiser_code) as advertiser_key,
           max(o.advertiser_code) as advertiser_code,
           max(o.advertiser_name) as advertiser_name,
           public.normalize_code(o.product_code) as product_key,
           max(o.product_code) as product_code,
           max(o.product_name) as product_name,
           count(*)::int as leads,
           count(*) filter (where o.app_status = 'Paid')::int as paid,
           coalesce(sum(o.quantity) filter (where o.app_status = 'Paid'), 0)::int as tickets,
           coalesce(sum(o.gross_amount) filter (where o.app_status = 'Paid'), 0)::numeric(18,2) as omzet
      from public.orders o
      cross join bounds b
     where o.product_parse_status = 'valid'
       and o.advertiser_code is not null
       and coalesce(o.source_created_at, o.created_at) >= (b.m_start::timestamp at time zone 'Asia/Jakarta')
       and coalesce(o.source_created_at, o.created_at) < (b.m_end_excl::timestamp at time zone 'Asia/Jakarta')
     group by public.normalize_code(o.advertiser_code), public.normalize_code(o.product_code)
  ),
  reports_src as (
    select public.normalize_code(a.code) as advertiser_key,
           a.code as advertiser_code,
           a.name as advertiser_name,
           p.code_normalized as product_key,
           p.code as product_code,
           p.name as product_name,
           r.date_from,
           r.date_to,
           r.spend::numeric(18,2) as spend,
           round(r.spend * r.tax_percent / 100, 2)::numeric(18,2) as tax_amount
      from public.ad_spend_reports r
      join public.products p on p.id = r.product_id
      join public.advertisers a on a.id = r.advertiser_id
      cross join bounds b
     where r.date_from <= (b.m_end_excl - 1)::date
       and r.date_to >= b.m_start
    union all
    select public.normalize_code(r.advertiser_code) as advertiser_key,
           r.advertiser_code,
           r.advertiser_name,
           public.normalize_code(r.product_code) as product_key,
           r.product_code,
           r.product_name,
           r.date_from,
           r.date_to,
           r.spend::numeric(18,2) as spend,
           r.tax_amount::numeric(18,2) as tax_amount
      from public.ad_spend_resumes r
      cross join bounds b
     where (
             r.card_id is null
             or not exists (
               select 1 from public.ad_spend_reports ar where ar.card_id = r.card_id
             )
           )
       and r.date_from <= (b.m_end_excl - 1)::date
       and r.date_to >= b.m_start
  ),
  reports_m as (
    select r.advertiser_key,
           max(r.advertiser_code) as advertiser_code,
           max(r.advertiser_name) as advertiser_name,
           r.product_key,
           max(r.product_code) as product_code,
           max(r.product_name) as product_name,
           sum(
             r.spend * (least(r.date_to, (b.m_end_excl - 1)::date) - greatest(r.date_from, b.m_start) + 1)::numeric
             / (r.date_to - r.date_from + 1)
           )::numeric(18,2) as spend,
           sum(
             r.tax_amount
             * (least(r.date_to, (b.m_end_excl - 1)::date) - greatest(r.date_from, b.m_start) + 1)::numeric
             / (r.date_to - r.date_from + 1)
           )::numeric(18,2) as tax_amount
      from reports_src r
      cross join bounds b
     group by r.advertiser_key, r.product_key
  ),
  keys as (
    select advertiser_key, product_key from orders_m
    union
    select advertiser_key, product_key from reports_m
  )
  select coalesce(o.advertiser_code, r.advertiser_code) as advertiser_code,
         coalesce(o.advertiser_name, r.advertiser_name) as advertiser_name,
         coalesce(o.product_code, r.product_code) as product_code,
         coalesce(o.product_name, r.product_name) as product_name,
         coalesce(o.leads, 0)::int as leads,
         coalesce(o.paid, 0)::int as paid,
         coalesce(o.tickets, 0)::int as tickets,
         coalesce(o.omzet, 0)::numeric(18,2) as omzet,
         coalesce(r.spend, 0)::numeric(18,2) as spend,
         coalesce(r.tax_amount, 0)::numeric(18,2) as tax_amount,
         (coalesce(r.spend, 0) + coalesce(r.tax_amount, 0))::numeric(18,2) as total_spend,
         (coalesce(o.omzet, 0) - (coalesce(r.spend, 0) + coalesce(r.tax_amount, 0)))::numeric(18,2) as profit,
         case when coalesce(o.leads, 0) > 0
           then coalesce(o.tickets, 0)::numeric / o.leads else null end as closing_rate,
         case when coalesce(r.spend, 0) + coalesce(r.tax_amount, 0) > 0
           then coalesce(o.omzet, 0) / (coalesce(r.spend, 0) + coalesce(r.tax_amount, 0)) else null end as roas
    from keys k
    left join orders_m o on o.advertiser_key = k.advertiser_key and o.product_key = k.product_key
    left join reports_m r on r.advertiser_key = k.advertiser_key and r.product_key = k.product_key
$$;

revoke all on function public.performance_month_resume(date) from public, anon, authenticated;
grant execute on function public.performance_month_resume(date) to service_role;

create or replace function public.advertiser_performance(
  p_advertiser_code text default null,
  p_product_code text default null,
  p_batch text default null,
  p_date_from date default null,
  p_date_to date default null,
  p_granularity text default 'month'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_own_advertiser_key text;
  v_date_from date;
  v_date_to date;
  v_granularity text := coalesce(nullif(btrim(p_granularity), ''), 'month');
  v_advertiser_key text;
  v_product_key text;
  v_batch_key text;
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_bucket interval;
  v_series_from date;
  v_series_to date;
  v_first_period date;
  v_last_period date;
  v_result jsonb;
begin
  if not public.has_permission('operasional.analytics') then
    raise exception using errcode = 'DF006', message = 'FORBIDDEN';
  end if;
  if v_granularity not in ('day', 'month', 'year') then
    raise exception using errcode = 'DF011', message = 'INVALID_ARGUMENT';
  end if;

  select a.code_normalized into v_own_advertiser_key
    from public.users u
    join public.advertisers a on a.id = u.advertiser_id
   where u.id = v_actor;

  v_date_from := coalesce(p_date_from, date_trunc('month', v_today)::date);
  v_date_to := coalesce(p_date_to, v_today);
  if v_date_to < v_date_from then
    raise exception using errcode = 'DF011', message = 'INVALID_ARGUMENT';
  end if;

  v_advertiser_key := case when nullif(btrim(coalesce(p_advertiser_code, '')), '') is null
    then null else public.normalize_code(btrim(p_advertiser_code)) end;
  v_product_key := case when nullif(btrim(coalesce(p_product_code, '')), '') is null
    then null else public.normalize_code(btrim(p_product_code)) end;
  v_batch_key := case when nullif(btrim(coalesce(p_batch, '')), '') is null
    then null else public.normalize_batch(btrim(p_batch)) end;

  if v_own_advertiser_key is not null
     and v_advertiser_key is not null
     and v_advertiser_key <> v_own_advertiser_key then
    raise exception using errcode = 'DF006', message = 'FORBIDDEN';
  end if;

  if v_advertiser_key is null then
    with orders_raw as (
      select public.normalize_code(o.advertiser_code) as advertiser_key,
             o.advertiser_code,
             o.advertiser_name,
             public.normalize_code(o.product_code) as product_key,
             o.product_code,
             o.product_name,
             public.normalize_batch(o.batch) as batch_key,
             o.batch,
             o.app_status,
             o.quantity,
             o.gross_amount,
             (coalesce(o.source_created_at, o.created_at) at time zone 'Asia/Jakarta')::date as order_date
        from public.orders o
       where o.product_parse_status = 'valid'
         and o.advertiser_code is not null
         and (v_own_advertiser_key is null or public.normalize_code(o.advertiser_code) = v_own_advertiser_key)
         and (v_product_key is null or public.normalize_code(o.product_code) = v_product_key)
         and (v_batch_key is null or public.normalize_batch(o.batch) = v_batch_key)
         and public.actor_can_product(v_actor, o.product_code)
         and coalesce(o.source_created_at, o.created_at) >= (v_date_from::timestamp at time zone 'Asia/Jakarta')
         and coalesce(o.source_created_at, o.created_at) < ((v_date_to + 1)::timestamp at time zone 'Asia/Jakarta')
    ),
    orders_base as (
      select * from orders_raw
       where order_date between v_date_from and v_date_to
    ),
    -- A109: gabungkan ad_spend_reports dengan resume Final pasca purge 3 bulan.
    reports_base as (
      select r.id, r.batch, public.normalize_batch(r.batch) as batch_key,
             r.date_from, r.date_to, r.spend::numeric(18,2) as spend,
             round(r.spend * r.tax_percent / 100, 2)::numeric(18,2) as tax_amount,
             p.code_normalized as product_key, p.code as product_code, p.name as product_name,
             a.code_normalized as advertiser_key, a.code as advertiser_code, a.name as advertiser_name
        from public.ad_spend_reports r
        join public.products p on p.id = r.product_id
        join public.advertisers a on a.id = r.advertiser_id
       where public.actor_can_product(v_actor, p.code)
         and (v_own_advertiser_key is null or a.code_normalized = v_own_advertiser_key)
         and (v_product_key is null or p.code_normalized = v_product_key)
         and (v_batch_key is null or r.batch = v_batch_key)
         and r.date_from <= v_date_to
         and r.date_to >= v_date_from
      union all
      select r.id, r.batch, public.normalize_batch(r.batch) as batch_key,
             r.date_from, r.date_to, r.spend::numeric(18,2) as spend,
             r.tax_amount::numeric(18,2) as tax_amount,
             public.normalize_code(r.product_code) as product_key, r.product_code, r.product_name,
             public.normalize_code(r.advertiser_code) as advertiser_key, r.advertiser_code, r.advertiser_name
        from public.ad_spend_resumes r
       where (
               r.card_id is null
               or not exists (
                 select 1 from public.ad_spend_reports ar where ar.card_id = r.card_id
               )
             )
         and public.actor_can_product(v_actor, r.product_code)
         and (v_own_advertiser_key is null or public.normalize_code(r.advertiser_code) = v_own_advertiser_key)
         and (v_product_key is null or public.normalize_code(r.product_code) = v_product_key)
         and (v_batch_key is null or public.normalize_batch(r.batch) = v_batch_key)
         and r.date_from <= v_date_to
         and r.date_to >= v_date_from
    ),
    deadline_advertisers as (
      select a.code_normalized as advertiser_key,
             a.code as advertiser_code,
             a.name as advertiser_name
        from public.ad_calendar ac
        join public.products p on p.code = ac.product_code
        join public.advertisers a on a.id = ac.advertiser_id
       where public.actor_can_product(v_actor, p.code)
         and (v_own_advertiser_key is null or a.code_normalized = v_own_advertiser_key)
         and (v_product_key is null or p.code_normalized = v_product_key)
         and (v_batch_key is null or ac.batch = v_batch_key)
         and ac.deadline_date between v_date_from and v_date_to
    ),
    advertiser_dim as (
      select advertiser_key,
             max(advertiser_code) as advertiser_code,
             max(advertiser_name) as advertiser_name
        from (
          select advertiser_key, advertiser_code, advertiser_name from orders_base
          union all
          select advertiser_key, advertiser_code, advertiser_name from reports_base
          union all
          select advertiser_key, advertiser_code, advertiser_name from deadline_advertisers
        ) u
       group by advertiser_key
    ),
    order_totals as (
      select advertiser_key,
             count(*)::int as leads,
             count(*) filter (where app_status = 'Paid')::int as paid,
             coalesce(sum(quantity) filter (where app_status = 'Paid'), 0)::int as tickets,
             coalesce(sum(gross_amount) filter (where app_status = 'Paid'), 0)::numeric(18,2) as omzet
        from orders_base
       group by advertiser_key
    ),
    spend_totals as (
      select advertiser_key,
             sum(spend * (least(date_to, v_date_to) - greatest(date_from, v_date_from) + 1)::numeric
                 / (date_to - date_from + 1))::numeric(18,2) as spend,
             sum(tax_amount * (least(date_to, v_date_to) - greatest(date_from, v_date_from) + 1)::numeric
                 / (date_to - date_from + 1))::numeric(18,2) as tax_amount
        from reports_base
       group by advertiser_key
    ),
    covered_tickets as (
      select o.advertiser_key, coalesce(sum(o.quantity), 0)::int as tickets
        from orders_base o
       where o.app_status = 'Paid'
         and exists (
           select 1 from reports_base r
            where r.advertiser_key = o.advertiser_key
              and r.product_key = o.product_key
              and r.batch_key = o.batch_key
              and o.order_date between r.date_from and r.date_to
         )
       group by o.advertiser_key
    ),
    product_totals as (
      select advertiser_key, product_key,
             max(product_code) as product_code,
             max(product_name) as product_name,
             coalesce(sum(quantity) filter (where app_status = 'Paid'), 0)::int as tickets,
             coalesce(sum(gross_amount) filter (where app_status = 'Paid'), 0)::numeric(18,2) as omzet
        from orders_base
       group by advertiser_key, product_key
      having coalesce(sum(quantity) filter (where app_status = 'Paid'), 0) > 0
    ),
    top_products as (
      select *, row_number() over (
        partition by advertiser_key
        order by tickets desc, omzet desc, product_name
      ) as rn
        from product_totals
    ),
    prev_period as (
      select (date_trunc('month', v_date_to) - interval '1 month')::date as from_date,
             (date_trunc('month', v_date_to) - interval '1 day')::date as to_date
    ),
    prev_orders as (
      select public.normalize_code(o.advertiser_code) as advertiser_key,
             coalesce(sum(o.quantity) filter (where o.app_status = 'Paid'), 0)::int as tickets
        from public.orders o, prev_period pp
       where o.product_parse_status = 'valid'
         and o.advertiser_code is not null
         and (v_own_advertiser_key is null or public.normalize_code(o.advertiser_code) = v_own_advertiser_key)
         and (v_product_key is null or public.normalize_code(o.product_code) = v_product_key)
         and (v_batch_key is null or public.normalize_batch(o.batch) = v_batch_key)
         and public.actor_can_product(v_actor, o.product_code)
         and coalesce(o.source_created_at, o.created_at) >= (pp.from_date::timestamp at time zone 'Asia/Jakarta')
         and coalesce(o.source_created_at, o.created_at) < ((pp.to_date + 1)::timestamp at time zone 'Asia/Jakarta')
       group by public.normalize_code(o.advertiser_code)
    ),
    discipline as (
      select * from public.ad_calendar_scores(v_actor, v_date_from, v_date_to, null, v_product_key, v_batch_key)
    )
    select jsonb_build_object(
      'advertisers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'advertiser_code', d.advertiser_code,
          'advertiser_name', d.advertiser_name,
          'spend', coalesce(s.spend, 0),
          'tax_amount', coalesce(s.tax_amount, 0),
          'total_spend', coalesce(s.spend, 0) + coalesce(s.tax_amount, 0),
          'leads', coalesce(o.leads, 0),
          'paid', coalesce(o.paid, 0),
          'tickets', coalesce(o.tickets, 0),
          'prev_tickets', coalesce(po.tickets, 0),
          'omzet', coalesce(o.omzet, 0),
          'profit', coalesce(o.omzet, 0) - (coalesce(s.spend, 0) + coalesce(s.tax_amount, 0)),
          'closing_rate', case when coalesce(o.leads, 0) > 0
            then coalesce(o.tickets, 0)::numeric / o.leads else null end,
          'roas', case when coalesce(s.spend, 0) + coalesce(s.tax_amount, 0) > 0
            then coalesce(o.omzet, 0) / (coalesce(s.spend, 0) + coalesce(s.tax_amount, 0)) else null end,
          'coverage', case when coalesce(o.tickets, 0) > 0
            then coalesce(c.tickets, 0)::numeric / o.tickets else null end,
          'discipline_rate', case when coalesce(ds.batches, 0) > 0
            then ds.total_score::numeric / (ds.batches * 10) else null end,
          'discipline_score', coalesce(ds.total_score, 0),
          'discipline_batches', coalesce(ds.batches, 0),
          'discipline_on_time', coalesce(ds.on_time, 0),
          'discipline_late', coalesce(ds.late, 0),
          'discipline_unpublished', coalesce(ds.unpublished, 0),
          'discipline_upcoming', coalesce(ds.upcoming, 0),
          'top_products', coalesce((
            select jsonb_agg(jsonb_build_object(
              'product_code', tp.product_code,
              'product_name', tp.product_name,
              'tickets', tp.tickets,
              'omzet', tp.omzet
            ) order by tp.rn)
              from top_products tp
             where tp.advertiser_key = d.advertiser_key and tp.rn <= 2
          ), '[]'::jsonb)
        ) order by coalesce(o.omzet, 0) desc, coalesce(o.tickets, 0) desc, d.advertiser_name)
          from advertiser_dim d
          left join order_totals o on o.advertiser_key = d.advertiser_key
          left join spend_totals s on s.advertiser_key = d.advertiser_key
          left join covered_tickets c on c.advertiser_key = d.advertiser_key
          left join prev_orders po on po.advertiser_key = d.advertiser_key
          left join discipline ds on ds.advertiser_key = d.advertiser_key
      ), '[]'::jsonb)
    ) into v_result;

    return v_result;
  end if;

  v_bucket := case v_granularity when 'day' then interval '1 day'
                                 when 'month' then interval '1 month'
                                 else interval '1 year' end;
  v_series_to := v_date_to;
  v_series_from := (date_trunc(v_granularity, v_date_from) - interval '1 year')::date;
  v_first_period := date_trunc(v_granularity, v_date_from)::date;
  v_last_period := date_trunc(v_granularity, v_date_to)::date;

  with orders_ext as (
    select o.order_id,
           public.normalize_code(o.product_code) as product_key,
           o.product_code, o.product_name,
           public.normalize_batch(o.batch) as batch_key, o.batch,
           o.app_status, o.quantity, o.gross_amount,
           (coalesce(o.source_created_at, o.created_at) at time zone 'Asia/Jakarta')::date as order_date
      from public.orders o
     where o.product_parse_status = 'valid'
       and public.normalize_code(o.advertiser_code) = v_advertiser_key
       and (v_product_key is null or public.normalize_code(o.product_code) = v_product_key)
       and (v_batch_key is null or public.normalize_batch(o.batch) = v_batch_key)
       and public.actor_can_product(v_actor, o.product_code)
       and coalesce(o.source_created_at, o.created_at) >= (v_series_from::timestamp at time zone 'Asia/Jakarta')
       and coalesce(o.source_created_at, o.created_at) < ((v_series_to + 1)::timestamp at time zone 'Asia/Jakarta')
  ),
  orders_base as (
    select * from orders_ext
     where order_date between v_date_from and v_date_to
  ),
  -- A109: gabungkan ad_spend_reports dengan resume Final pasca purge 3 bulan.
  reports_ext as (
    select r.id, r.batch, public.normalize_batch(r.batch) as batch_key,
           r.date_from, r.date_to, r.spend::numeric(18,2) as spend,
           round(r.spend * r.tax_percent / 100, 2)::numeric(18,2) as tax_amount,
           p.code_normalized as product_key, p.code as product_code, p.name as product_name
      from public.ad_spend_reports r
      join public.products p on p.id = r.product_id
      join public.advertisers a on a.id = r.advertiser_id
     where a.code_normalized = v_advertiser_key
       and public.actor_can_product(v_actor, p.code)
       and (v_product_key is null or p.code_normalized = v_product_key)
       and (v_batch_key is null or r.batch = v_batch_key)
       and r.date_from <= v_series_to
       and r.date_to >= v_series_from
    union all
    select r.id, r.batch, public.normalize_batch(r.batch) as batch_key,
           r.date_from, r.date_to, r.spend::numeric(18,2) as spend,
           r.tax_amount::numeric(18,2) as tax_amount,
           public.normalize_code(r.product_code) as product_key, r.product_code, r.product_name
      from public.ad_spend_resumes r
     where (
             r.card_id is null
             or not exists (
               select 1 from public.ad_spend_reports ar where ar.card_id = r.card_id
             )
           )
       and public.normalize_code(r.advertiser_code) = v_advertiser_key
       and public.actor_can_product(v_actor, r.product_code)
       and (v_product_key is null or public.normalize_code(r.product_code) = v_product_key)
       and (v_batch_key is null or public.normalize_batch(r.batch) = v_batch_key)
       and r.date_from <= v_series_to
       and r.date_to >= v_series_from
  ),
  reports_base as (
    select * from reports_ext
     where date_from <= v_date_to and date_to >= v_date_from
  ),
  periods as (
    select gs::date as period_start,
           least((gs + v_bucket - interval '1 day')::date, v_series_to) as period_end
      from generate_series(v_series_from::timestamp, v_series_to::timestamp, v_bucket) gs
  ),
  order_periods_ext as (
    select date_trunc(v_granularity, order_date)::date as period_start,
           count(*)::int as leads,
           count(*) filter (where app_status = 'Paid')::int as paid,
           coalesce(sum(quantity) filter (where app_status = 'Paid'), 0)::int as tickets,
           coalesce(sum(gross_amount) filter (where app_status = 'Paid'), 0)::numeric(18,2) as omzet
      from orders_ext
     group by date_trunc(v_granularity, order_date)::date
  ),
  spend_periods_ext as (
    select p.period_start,
           sum(r.spend * (least(r.date_to, p.period_end) - greatest(r.date_from, p.period_start) + 1)::numeric
               / (r.date_to - r.date_from + 1))::numeric(18,2) as spend,
           sum(r.tax_amount * (least(r.date_to, p.period_end) - greatest(r.date_from, p.period_start) + 1)::numeric
               / (r.date_to - r.date_from + 1))::numeric(18,2) as tax_amount
      from periods p
      join reports_ext r
        on r.date_from <= p.period_end
       and r.date_to >= p.period_start
     group by p.period_start
  ),
  metrics_ext as (
    select p.period_start, p.period_end,
           coalesce(sp.spend, 0)::numeric(18,2) as spend,
           coalesce(sp.tax_amount, 0)::numeric(18,2) as tax_amount,
           (coalesce(sp.spend, 0) + coalesce(sp.tax_amount, 0))::numeric(18,2) as total_spend,
           coalesce(op.leads, 0) as leads,
           coalesce(op.paid, 0) as paid,
           coalesce(op.tickets, 0) as tickets,
           coalesce(op.omzet, 0)::numeric(18,2) as omzet,
           (coalesce(op.omzet, 0) - (coalesce(sp.spend, 0) + coalesce(sp.tax_amount, 0)))::numeric(18,2) as profit,
           case when coalesce(op.leads, 0) > 0
             then coalesce(op.tickets, 0)::numeric / op.leads else null end as closing_rate,
           case when coalesce(sp.spend, 0) + coalesce(sp.tax_amount, 0) > 0
             then coalesce(op.omzet, 0) / (coalesce(sp.spend, 0) + coalesce(sp.tax_amount, 0)) else null end as roas
      from periods p
      left join order_periods_ext op on op.period_start = p.period_start
      left join spend_periods_ext sp on sp.period_start = p.period_start
  ),
  metrics_ext_with_prev as (
    select m.*,
           lag(m.spend) over w as prev_spend,
           lag(m.tax_amount) over w as prev_tax_amount,
           lag(m.leads) over w as prev_leads,
           lag(m.paid) over w as prev_paid,
           lag(m.tickets) over w as prev_tickets,
           lag(m.omzet) over w as prev_omzet,
           lag(m.profit) over w as prev_profit,
           lag(m.closing_rate) over w as prev_closing_rate,
           lag(m.roas) over w as prev_roas,
           y.spend as yoy_spend,
           y.tax_amount as yoy_tax_amount,
           y.leads as yoy_leads,
           y.paid as yoy_paid,
           y.tickets as yoy_tickets,
           y.omzet as yoy_omzet,
           y.profit as yoy_profit,
           y.closing_rate as yoy_closing_rate,
           y.roas as yoy_roas
      from metrics_ext m
      left join metrics_ext y on y.period_start = (m.period_start - interval '1 year')::date
      window w as (order by m.period_start)
  ),
  reports_selected_clipped as (
    select r.*,
           greatest(r.date_from, v_date_from) as alloc_from,
           least(r.date_to, v_date_to) as alloc_to
      from reports_base r
  ),
  order_periods_selected as (
    select date_trunc(v_granularity, order_date)::date as period_start,
           count(*)::int as leads,
           count(*) filter (where app_status = 'Paid')::int as paid,
           coalesce(sum(quantity) filter (where app_status = 'Paid'), 0)::int as tickets,
           coalesce(sum(gross_amount) filter (where app_status = 'Paid'), 0)::numeric(18,2) as omzet
      from orders_base
     group by date_trunc(v_granularity, order_date)::date
  ),
  spend_periods_selected as (
    select p.period_start,
           sum(r.spend * (least(r.alloc_to, p.period_end) - greatest(r.alloc_from, p.period_start) + 1)::numeric
               / (r.date_to - r.date_from + 1))::numeric(18,2) as spend,
           sum(r.tax_amount * (least(r.alloc_to, p.period_end) - greatest(r.alloc_from, p.period_start) + 1)::numeric
               / (r.date_to - r.date_from + 1))::numeric(18,2) as tax_amount
      from periods p
      join reports_selected_clipped r
        on r.alloc_from <= p.period_end
       and r.alloc_to >= p.period_start
     group by p.period_start
  ),
  metrics_selected as (
    select p.period_start, p.period_end,
           coalesce(sp.spend, 0)::numeric(18,2) as spend,
           coalesce(sp.tax_amount, 0)::numeric(18,2) as tax_amount,
           (coalesce(sp.spend, 0) + coalesce(sp.tax_amount, 0))::numeric(18,2) as total_spend,
           coalesce(op.leads, 0) as leads,
           coalesce(op.paid, 0) as paid,
           coalesce(op.tickets, 0) as tickets,
           coalesce(op.omzet, 0)::numeric(18,2) as omzet,
           (coalesce(op.omzet, 0) - (coalesce(sp.spend, 0) + coalesce(sp.tax_amount, 0)))::numeric(18,2) as profit,
           case when coalesce(op.leads, 0) > 0
             then coalesce(op.tickets, 0)::numeric / op.leads else null end as closing_rate,
           case when coalesce(sp.spend, 0) + coalesce(sp.tax_amount, 0) > 0
             then coalesce(op.omzet, 0) / (coalesce(sp.spend, 0) + coalesce(sp.tax_amount, 0)) else null end as roas
      from periods p
      left join order_periods_selected op on op.period_start = p.period_start
      left join spend_periods_selected sp on sp.period_start = p.period_start
  ),
  selected_rows as (
    select ms.period_start, ms.period_end,
           ms.spend, ms.tax_amount, ms.total_spend, ms.leads, ms.paid, ms.tickets,
           ms.omzet, ms.profit, ms.closing_rate, ms.roas,
           (ms.period_start < v_date_from
            or ms.period_end < (ms.period_start + v_bucket - interval '1 day')::date) as is_partial,
           me.prev_spend, me.prev_tax_amount, me.prev_leads, me.prev_paid, me.prev_tickets,
           me.prev_omzet, me.prev_profit, me.prev_closing_rate, me.prev_roas,
           me.yoy_spend, me.yoy_tax_amount, me.yoy_leads, me.yoy_paid, me.yoy_tickets,
           me.yoy_omzet, me.yoy_profit, me.yoy_closing_rate, me.yoy_roas
      from metrics_selected ms
      left join metrics_ext_with_prev me on me.period_start = ms.period_start
     where ms.period_start between v_first_period and v_last_period
  ),
  coverage_total as (
    select coalesce(sum(o.quantity), 0)::int as tickets
      from orders_base o
     where o.app_status = 'Paid'
       and exists (
         select 1 from reports_base r
          where r.product_key = o.product_key
            and r.batch_key = o.batch_key
            and o.order_date between r.date_from and r.date_to
       )
  ),
  product_totals as (
    select product_key,
           max(product_code) as product_code,
           max(product_name) as product_name,
           coalesce(sum(quantity) filter (where app_status = 'Paid'), 0)::int as tickets,
           coalesce(sum(gross_amount) filter (where app_status = 'Paid'), 0)::numeric(18,2) as omzet
      from orders_base
     group by product_key
    having coalesce(sum(quantity) filter (where app_status = 'Paid'), 0) > 0
  ),
  batch_totals as (
    select batch_key, max(batch) as batch,
           coalesce(sum(quantity) filter (where app_status = 'Paid'), 0)::int as tickets,
           coalesce(sum(gross_amount) filter (where app_status = 'Paid'), 0)::numeric(18,2) as omzet
      from orders_base
     group by batch_key
    having coalesce(sum(quantity) filter (where app_status = 'Paid'), 0) > 0
  ),
  batch_spend as (
    select batch_key,
           sum(spend * (least(date_to, v_date_to) - greatest(date_from, v_date_from) + 1)::numeric
               / (date_to - date_from + 1))::numeric(18,2) as spend,
           sum(tax_amount * (least(date_to, v_date_to) - greatest(date_from, v_date_from) + 1)::numeric
               / (date_to - date_from + 1))::numeric(18,2) as tax_amount
      from reports_base
     group by batch_key
  ),
  discipline as (
    select * from public.ad_calendar_scores(v_actor, v_date_from, v_date_to, v_advertiser_key, v_product_key, v_batch_key)
  ),
  summary as (
    select coalesce(sum(spend), 0)::numeric(18,2) as spend,
           coalesce(sum(tax_amount), 0)::numeric(18,2) as tax_amount,
           coalesce(sum(total_spend), 0)::numeric(18,2) as total_spend,
           coalesce(sum(leads), 0)::int as leads,
           coalesce(sum(paid), 0)::int as paid,
           coalesce(sum(tickets), 0)::int as tickets,
           coalesce(sum(omzet), 0)::numeric(18,2) as omzet,
           coalesce(sum(profit), 0)::numeric(18,2) as profit,
           case when coalesce(sum(leads), 0) > 0
             then coalesce(sum(tickets), 0)::numeric / sum(leads) else null end as closing_rate,
           case when coalesce(sum(total_spend), 0) > 0
             then coalesce(sum(omzet), 0) / sum(total_spend) else null end as roas,
           case when coalesce(sum(tickets), 0) > 0
             then (select tickets from coverage_total)::numeric / sum(tickets) else null end as coverage
      from metrics_selected
     where period_start between v_first_period and v_last_period
  )
  select jsonb_build_object(
    'summary', (select to_jsonb(s) || jsonb_build_object(
      'discipline_rate', (select case when batches > 0 then total_score::numeric / (batches * 10) else null end from discipline),
      'discipline_score', (select coalesce(total_score, 0) from discipline),
      'discipline_batches', (select coalesce(batches, 0) from discipline),
      'discipline_on_time', (select coalesce(on_time, 0) from discipline),
      'discipline_late', (select coalesce(late, 0) from discipline),
      'discipline_unpublished', (select coalesce(unpublished, 0) from discipline),
      'discipline_upcoming', (select coalesce(upcoming, 0) from discipline)
    ) from summary s),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'period_start', r.period_start,
        'period_end', r.period_end,
        'is_partial', r.is_partial,
        'spend', r.spend,
        'tax_amount', r.tax_amount,
        'total_spend', r.total_spend,
        'leads', r.leads,
        'paid', r.paid,
        'tickets', r.tickets,
        'omzet', r.omzet,
        'profit', r.profit,
        'closing_rate', r.closing_rate,
        'roas', r.roas,
        'prev', case when r.is_partial then null else jsonb_build_object(
          'spend', r.prev_spend, 'tax_amount', r.prev_tax_amount,
          'leads', r.prev_leads, 'paid', r.prev_paid, 'tickets', r.prev_tickets,
          'omzet', r.prev_omzet, 'profit', r.prev_profit,
          'closing_rate', r.prev_closing_rate, 'roas', r.prev_roas
        ) end,
        'yoy', case when r.is_partial then null else jsonb_build_object(
          'spend', r.yoy_spend, 'tax_amount', r.yoy_tax_amount,
          'leads', r.yoy_leads, 'paid', r.yoy_paid, 'tickets', r.yoy_tickets,
          'omzet', r.yoy_omzet, 'profit', r.yoy_profit,
          'closing_rate', r.yoy_closing_rate, 'roas', r.yoy_roas
        ) end
      ) order by r.period_start)
        from selected_rows r
    ), '[]'::jsonb),
    'top_products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'product_code', p.product_code,
        'product_name', p.product_name,
        'tickets', p.tickets,
        'omzet', p.omzet
      ) order by p.tickets desc, p.omzet desc, p.product_name)
        from (select * from product_totals order by tickets desc, omzet desc, product_name limit 2) p
    ), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'product_code', p.product_code,
        'product_name', p.product_name,
        'tickets', p.tickets,
        'omzet', p.omzet
      ) order by p.tickets desc, p.omzet desc, p.product_name)
        from product_totals p
    ), '[]'::jsonb),
    'batches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'batch', b.batch,
        'spend', coalesce(bs.spend, 0),
        'tax_amount', coalesce(bs.tax_amount, 0),
        'total_spend', coalesce(bs.spend, 0) + coalesce(bs.tax_amount, 0),
        'tickets', b.tickets,
        'omzet', b.omzet,
        'profit', b.omzet - (coalesce(bs.spend, 0) + coalesce(bs.tax_amount, 0)),
        'roas', case when coalesce(bs.spend, 0) + coalesce(bs.tax_amount, 0) > 0
          then b.omzet / (coalesce(bs.spend, 0) + coalesce(bs.tax_amount, 0)) else null end
      ) order by b.tickets desc, b.omzet desc, b.batch)
        from batch_totals b
        left join batch_spend bs on bs.batch_key = b.batch_key
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end $$;

revoke all on function public.advertiser_performance(text,text,text,date,date,text) from public, anon, authenticated;
grant execute on function public.advertiser_performance(text,text,text,date,date,text) to authenticated;

notify pgrst, 'reload schema';
