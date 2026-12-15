-- 54_scalev_auto_catalog — Fase 3 Integrasi Native Scalev (A112):
--   1. schema_version >= 101;
--   2. Kolom baru `event_calendar` (6 variabel + publish_status/quota/limited_label);
--   3. `scalev_variant_mappings` (unique per connection+variant_unique_id, dual-topology & sync origin, HTTPS CO URL);
--   4. `ai_confirm_draft` mengisi `batch`, `session_code`, `event_type_code`, `price` di `event_calendar`;
--   5. `scalev_catalog_job_claim` (SKIP LOCKED + batch -> processing) & `scalev_catalog_job_mark` (done/failed/partial_failed);
--   6. Security: anon/authenticated tidak punya akses ke tabel & RPC baru.

begin;
select plan(17);

select cmp_ok(public.schema_version(), '>=', 101, 'schema_version minimal 101');

-- Fixtures
insert into public.products (code, name, active)
values ('SCAT', 'Scalev Catalog Test', true)
on conflict (code) do update set active = true;

insert into public.scalev_connections (name, slug, active, webhook_secret_encrypted, webhook_secret_hash)
values ('Toko Scalev Catalog', 'SC3', true, 'enc_sec', 'hash_sec');

-- 1. event_calendar menerima kolom baru & menolak publish_status tidak sah
insert into public.event_calendar (
  product_code, category, event_date, start_time, location, city,
  batch, session_code, event_type_code, price, quota, publish_status, limited_label
) values (
  'SCAT', 'Seminar', current_date + 30, '09:00', 'Hotel Aston Tegal', 'Tegal',
  '60', 'S1', 'SO', 150000, 100, 'limited', 'Sisa 8 kursi'
);

select is(
  (select publish_status from public.event_calendar where product_code = 'SCAT' and batch = '60' limit 1),
  'limited',
  'event_calendar menyimpan kolom publish_status, batch, session_code, price, quota'
);

select throws_ok(
  $$
    insert into public.event_calendar (product_code, category, event_date, start_time, location, publish_status)
    values ('SCAT', 'Seminar', current_date + 31, '09:00', 'Hotel X', 'draft')
  $$,
  '23514',
  null,
  'event_calendar menolak publish_status di luar whitelist'
);

-- 2. scalev_variant_mappings: dual-topology + sync + unique(connection, variant_unique_id) + HTTPS CO URL
insert into public.scalev_variant_mappings (
  scalev_connection_id, event_calendar_id,
  product_code, advertiser_code, event_type_code, batch, session_code, city,
  variant_code, scalev_product_id, scalev_product_name, scalev_variant_id, variant_unique_id,
  price, co_page_url, source_origin
)
select
  c.id, e.id,
  'SCAT', '01', 'SO', '60', 'S1', 'Tegal',
  'SCAT01SO60 - S1 - Tegal', 'prod_1', 'Scalev Catalog Test - S1 - Tegal', 'var_1', 'variant_uniq_001',
  150000, 'https://pay.scalev.id/scat-s1-01', 'dvflow_multi_variant'
from public.scalev_connections c
join public.event_calendar e on e.product_code = 'SCAT' and e.batch = '60'
where c.slug = 'SC3'
limit 1;

select is(
  (select source_origin from public.scalev_variant_mappings where variant_unique_id = 'variant_uniq_001'),
  'dvflow_multi_variant',
  'scalev_variant_mappings menyimpan mapping multi_variant dengan link HTTPS'
);

select throws_ok(
  $$
    insert into public.scalev_variant_mappings (
      scalev_connection_id, product_code, advertiser_code, event_type_code, batch, session_code, city,
      variant_code, scalev_product_name, variant_unique_id, source_origin
    )
    select id, 'SCAT', '01', 'SO', '60', 'S1', 'Tegal',
           'SCAT01SO60 - S1 - Tegal', 'Dup', 'variant_uniq_001', 'scalev_manual_sync'
    from public.scalev_connections where slug = 'SC3'
  $$,
  '23505',
  null,
  'scalev_variant_mappings menolak variant_unique_id ganda pada koneksi sama'
);

select throws_ok(
  $$
    insert into public.scalev_variant_mappings (
      scalev_connection_id, product_code, advertiser_code, event_type_code, batch, session_code, city,
      variant_code, scalev_product_name, variant_unique_id, co_page_url
    )
    select id, 'SCAT', '02', 'SO', '60', 'S1', 'Tegal',
           'SCAT02SO60 - S1 - Tegal', 'Bad URL', 'variant_uniq_badurl', 'http://insecure.example.com/co'
    from public.scalev_connections where slug = 'SC3'
  $$,
  '23514',
  null,
  'scalev_variant_mappings menolak co_page_url non-HTTPS'
);

-- 3. ai_confirm_draft menulis batch, session_code, event_type_code, price ke event_calendar
do $$
declare
  v_actor_id uuid;
  v_prod_id uuid;
  v_draft_id uuid;
  v_res jsonb;
begin
  select id into v_actor_id from public.users where is_system = true limit 1;
  select id into v_prod_id from public.products where code = 'SCAT';

  insert into public.ai_drafts (
    wa_group_id, command, product_id, product_code, raw_text, payload, status, code, expires_at
  ) values (
    '120363000000001@g.us',
    'add',
    v_prod_id,
    'SCAT',
    'Batch 61 S2 Seminar Pekalongan',
    jsonb_build_object(
      'batch', '61',
      'advertiser_codes', jsonb_build_array(),
      'items', jsonb_build_array(
        jsonb_build_object(
          'category', 'Seminar',
          'event_date', to_char(current_date + 40, 'YYYY-MM-DD'),
          'start_time', '13:30',
          'location', 'Hotel Horison Pekalongan',
          'city', 'Pekalongan',
          'session_code', 'S2',
          'event_type_code', 'SO',
          'price', 175000,
          'valid', true
        )
      )
    ),
    'pending',
    'SC61',
    now() + interval '1 hour'
  )
  returning id into v_draft_id;

  select public.ai_confirm_draft(
    v_actor_id,
    v_draft_id,
    '120363000000001@g.us',
    null
  ) into v_res;

  if v_res ->> 'status' <> 'CONFIRMED' then
    raise exception 'ai_confirm_draft gagal: %', v_res;
  end if;
end $$;

select is(
  (select batch || '|' || session_code || '|' || event_type_code || '|' || price::integer::text
     from public.event_calendar
    where product_code = 'SCAT' and location = 'Hotel Horison Pekalongan'
    limit 1),
  '61|S2|SO|175000',
  'ai_confirm_draft menyimpan batch, session_code, event_type_code, dan price ke event_calendar'
);

-- 4. Queue batch + jobs + claim + mark (done + failed -> partial_failed)
do $$
declare
  v_conn_id uuid;
  v_batch_id uuid;
  v_job1 uuid;
  v_job2 uuid;
  v_claimed_count integer;
  v_mark1 jsonb;
  v_mark2 jsonb;
begin
  select id into v_conn_id from public.scalev_connections where slug = 'SC3';

  insert into public.scalev_catalog_batches (
    source, wa_group_id, scalev_connection_id, product_code, topology, total_jobs
  ) values (
    'citta_ai', '120363000000001@g.us', v_conn_id, 'SCAT', 'multi_variant', 2
  ) returning id into v_batch_id;

  insert into public.scalev_catalog_jobs (batch_id, scalev_connection_id, topology, idempotency_key, payload)
  values
    (v_batch_id, v_conn_id, 'multi_variant', 'idem-job-1', '{"slot":1}'::jsonb),
    (v_batch_id, v_conn_id, 'multi_variant', 'idem-job-2', '{"slot":2}'::jsonb);

  select count(*) into v_claimed_count from public.scalev_catalog_job_claim(now(), 5);
  if v_claimed_count <> 2 then
    raise exception 'expected 2 claimed jobs, got %', v_claimed_count;
  end if;

  select id into v_job1 from public.scalev_catalog_jobs where idempotency_key = 'idem-job-1';
  select id into v_job2 from public.scalev_catalog_jobs where idempotency_key = 'idem-job-2';

  v_mark1 := public.scalev_catalog_job_mark(v_job1, 'done', null, null, '{"variants":2}'::jsonb);
  if (v_mark1 ->> 'batch_finished')::boolean is not false or v_mark1 ->> 'batch_status' <> 'processing' then
    raise exception 'expected batch processing after 1st mark, got %', v_mark1;
  end if;

  v_mark2 := public.scalev_catalog_job_mark(v_job2, 'failed', 'HTTP_500', null, null);
  if (v_mark2 ->> 'batch_finished')::boolean is not true or v_mark2 ->> 'batch_status' <> 'partial_failed' then
    raise exception 'expected batch partial_failed after 2nd mark, got %', v_mark2;
  end if;
end $$;

select is(
  (select status from public.scalev_catalog_batches where product_code = 'SCAT' limit 1),
  'partial_failed',
  'scalev_catalog_job_mark menghitung status batch partial_failed secara atomik'
);

select is(
  (select attempts from public.scalev_catalog_jobs where idempotency_key = 'idem-job-1'),
  1,
  'scalev_catalog_job_claim menaikkan attempts menjadi 1'
);

select is(
  (select completed_jobs from public.scalev_catalog_batches where product_code = 'SCAT' limit 1),
  1,
  'scalev_catalog_batches mencatat completed_jobs = 1'
);

select is(
  (select failed_jobs from public.scalev_catalog_batches where product_code = 'SCAT' limit 1),
  1,
  'scalev_catalog_batches mencatat failed_jobs = 1'
);

-- 5. Security: anon & authenticated tidak punya akses tabel/RPC
select is(has_table_privilege('anon', 'public.scalev_variant_mappings', 'SELECT'), false, 'anon dilarang SELECT scalev_variant_mappings');
select is(has_table_privilege('authenticated', 'public.scalev_variant_mappings', 'SELECT'), false, 'authenticated dilarang SELECT scalev_variant_mappings');
select is(has_table_privilege('anon', 'public.scalev_catalog_batches', 'SELECT'), false, 'anon dilarang SELECT scalev_catalog_batches');
select is(has_table_privilege('authenticated', 'public.scalev_catalog_jobs', 'SELECT'), false, 'authenticated dilarang SELECT scalev_catalog_jobs');
select is(has_function_privilege('anon', 'public.scalev_catalog_job_claim(timestamptz, integer)', 'EXECUTE'), false, 'anon dilarang EXECUTE scalev_catalog_job_claim');
select is(has_function_privilege('authenticated', 'public.scalev_catalog_job_mark(uuid, text, text, timestamptz, jsonb)', 'EXECUTE'), false, 'authenticated dilarang EXECUTE scalev_catalog_job_mark');

select * from finish();
rollback;
