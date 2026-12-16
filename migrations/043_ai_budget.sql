-- The admission and the final reply use the same attempt ID. Missing counts
-- retain the provisional debit without appearing as provider-measured usage.
alter table ai_attempts add column if not exists reserved_input bigint;
alter table ai_attempts add column if not exists reserved_output bigint;
create index if not exists ai_attempts_account_day on ai_attempts (account, sent_at)
  where not caller_funded;

-- Serialize admissions per account. The attempt log is the debit history.
create table if not exists ai_budget_state (
  account text primary key,
  tracking_since timestamptz not null default clock_timestamp(),
  day_start timestamptz,
  input_allowance numeric,
  output_allowance numeric,
  input_paused boolean not null default false,
  output_paused boolean not null default false
);
alter table ai_budget_state add column if not exists input_untracked numeric;
alter table ai_budget_state add column if not exists output_untracked numeric;
