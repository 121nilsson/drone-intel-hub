-- Match the stable page order, including ties on the timestamp.
create index if not exists dispatches_page_idx on dispatches (created_at desc, id asc);
create index if not exists candidates_page_idx on candidates (created_at desc, id asc);
create index if not exists rule_decisions_rule_idx on rule_decisions (rule_id);
create index if not exists verifier_controls_version_kind_idx
  on verifier_controls (entailment_version, kind);
create index if not exists eval_reports_generated_idx on eval_reports (generated_at desc);
create index if not exists media_assets_unhashed_idx on media_assets (stored_at)
  where phash is null and removed_at is null;
create index if not exists media_assets_resembles_idx
  on media_assets ((reading->'resembles'->>'droneId'), read_at desc nulls last)
  where removed_at is null and not (reading->'resembles' ? 'withdrawn');

-- A plain PostgreSQL installation may lack contrib or permission to enable it.
-- Leave substring search operational there. Reapply this file after enabling pg_trgm.
do $$
declare
  trgm_schema name;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_trgm') then
    begin
      create extension if not exists pg_trgm;
    exception when insufficient_privilege or feature_not_supported or undefined_file then
      raise notice 'Skipping dispatch text index: %', sqlerrm;
      return;
    end;
  end if;
  -- Managed databases may keep extension objects outside the application search path.
  select n.nspname into trgm_schema from pg_extension e
    join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  execute format($index$
    create index if not exists dispatches_text_trgm_idx
      on dispatches using gin ((data->>'text') %I.gin_trgm_ops)
      where status <> 'irrelevant' and coalesce(data->>'text', '') <> ''
  $index$, trgm_schema);
end $$;
