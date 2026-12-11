-- Weekly recall of the catalogue against the Wikidata reference (evaluation:recall). The report,
-- including the list of missing systems, is one jsonb document; only the newest 26 are kept.
create table if not exists recall_reports (
  id          bigserial primary key,
  created_at  timestamptz not null default now(),
  report      jsonb not null
);

create index if not exists recall_reports_created_idx on recall_reports (created_at desc);
