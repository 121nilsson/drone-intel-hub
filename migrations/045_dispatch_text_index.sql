-- Substring search over dispatch text: postsMentioning (relevant posts only) and the
-- recall check's namedInArchive (every post). The index carries no status predicate, so
-- both queries can use it. It replaces dispatches_text_trgm_idx from 044, which left
-- irrelevant posts out and so could not serve namedInArchive.
--
-- A plain PostgreSQL installation may lack contrib or permission to enable pg_trgm.
-- Substring search keeps working there without the index. The migration runner records
-- this file even when it skipped the index, so it is not retried on its own: after
-- enabling pg_trgm, run this file again with psql. It is idempotent.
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
    create index if not exists dispatches_text_search_idx
      on dispatches using gin ((data->>'text') %I.gin_trgm_ops)
      where coalesce(data->>'text', '') <> ''
  $index$, trgm_schema);
  drop index if exists dispatches_text_trgm_idx;
end $$;
