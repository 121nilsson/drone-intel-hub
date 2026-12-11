-- What every completed AI call through the server proxy cost, per UTC day, purpose, provider and
-- model. A separate table from ai_token_usage (020) on purpose: that one is the daily ceiling, is
-- read before each call and written with estimates; this one only measures, and a call counted in
-- both would otherwise be counted twice against the ceiling.
--
-- A reply with no usage is a call with unknown tokens: calls_unmetered counts it and input/output
-- do not include it. No estimate is stored.
--
-- Additive and idempotent by convention (adopting a database re-runs every migration once - see
-- migrate.server.ts).

create table if not exists ai_usage_by_purpose (
  day             date not null,
  purpose         text not null,
  provider        text not null,
  model           text not null,
  calls           integer not null default 0,
  calls_unmetered integer not null default 0,
  input           bigint not null default 0,
  output          bigint not null default 0,
  primary key (day, purpose, provider, model)
);
