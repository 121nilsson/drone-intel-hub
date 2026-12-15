-- One physical send. Only successful HTTP replies with a readable body also
-- contribute to the existing daily projection. Never store request or reply text.
create table if not exists ai_attempts (
  id uuid primary key,
  sent_at timestamptz not null,
  provider text not null,
  account text not null,
  caller_funded boolean not null,
  model text not null,
  reported_model text,
  purpose text not null,
  tier text,
  band text not null,
  kind text not null,
  outcome text not null,
  duration_ms double precision not null,
  input bigint,
  output bigint,
  input_factor numeric not null,
  output_factor numeric not null,
  input_source text not null,
  output_source text not null,
  weighted_input numeric generated always as (input * input_factor) stored,
  weighted_output numeric generated always as (output * output_factor) stored
);
create index if not exists ai_attempts_time on ai_attempts (sent_at);
create index if not exists ai_attempts_route on ai_attempts (provider, model, purpose, tier, sent_at);
