-- One row per run of the backup service (the `backup` service in docker-compose.yml, script in
-- scripts/backup/backup.sh). The service writes these rows with psql; the app only reads them, for
-- the Operations page and the backup alerts. The dump files themselves live in ./backups on the
-- host, outside every Docker volume, so `docker compose down -v` does not take them along.
--
-- status: running, ok (dumped and restored into a scratch database), unverified (dumped, but the
-- restore check failed), failed (no usable dump). A row left `running` by a killed service is read
-- as interrupted by the app.
--
-- Idempotent because adopting a database re-runs every migration once (see migrate.server.ts).

create table if not exists backup_runs (
  id bigserial primary key,
  trigger text not null default 'schedule',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running',
  dump_file text,
  dump_bytes bigint,
  media_files integer,
  media_bytes bigint,
  tables_live integer,
  rows_live bigint,
  tables_restored integer,
  rows_restored bigint,
  kept integer,
  detail text,
  error text
);

create index if not exists backup_runs_started on backup_runs (started_at desc);
