-- Older runs have no heartbeat. Their start is the last known sign of life.
alter table task_runs add column if not exists heartbeat_at timestamptz;
