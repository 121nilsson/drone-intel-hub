-- Only measurements. The latest claim keys are kept apart from the aggregate history.
alter table ai_attempts add column if not exists request_key uuid;
alter table ai_attempts add column if not exists send_order integer;
alter table probe_results add column if not exists pipeline text;
alter table probe_results add column if not exists check_digest text;
alter table probe_results add column if not exists prediction double precision;
create table if not exists analytics_samples (
  bucket timestamptz primary key,
  observed timestamptz not null,
  metrics jsonb not null
);
create table if not exists analytics_claim_state (
  singleton boolean primary key check (singleton),
  observed timestamptz not null,
  grades jsonb not null
);
