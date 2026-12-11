-- Which configured (provider, model) pair a tier tries first, chosen by the system from what its
-- extraction verified (the model_route loop). One row per tier. A route can only REORDER the
-- chain the environment configures: the proxy ignores a row whose pair is not in that chain, so
-- the row never names a provider, model or key the operator did not supply.
--
-- basis: the numbers the choice rested on. previous: the pair (and its verified rate) it replaced.
-- Deleting the row restores the configured order; the loop does that and writes the ledger event.
--
-- Additive and idempotent by convention (adopting a database re-runs every migration once - see
-- migrate.server.ts).

create table if not exists model_routes (
  tier       text primary key check (tier in ('tier1', 'tier2')),
  provider   text not null,
  model      text not null,
  applied_at timestamptz not null default now(),
  basis      jsonb not null default '{}'::jsonb,
  previous   jsonb
);
