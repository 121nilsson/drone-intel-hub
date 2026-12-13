-- Known-answer probes (evaluation:probes, src/shared/infra/evaluation/probes.server.ts): posts whose
-- answer is known before the pipeline reads them, run through the production chain without writing
-- anything, and graded. One row per check: a figure the post states, a figure it must not yield,
-- or the system it names. Measurement only: nothing in the catalogue reads this table.
--
-- result: ok, missed (not produced), wrong (a forbidden figure produced, a figure filed under
-- another system, or the post filed under another system).
--
-- Rows older than 90 days are pruned by the job. Idempotent: adopting a database re-runs every
-- migration once (see migrate.server.ts).

create table if not exists probe_results (
  id bigserial primary key,
  run_id text not null,
  probed_at timestamptz not null default now(),
  fixture_id text not null,
  fixture_kind text not null,
  language text not null,
  route text not null,
  outcome text not null,
  check_kind text not null,
  family text not null,
  semantic text,
  expected text not null,
  got text,
  result text not null,
  detail text
);

create index if not exists probe_results_probed on probe_results (probed_at desc);
create index if not exists probe_results_fixture on probe_results (fixture_id, probed_at desc);
