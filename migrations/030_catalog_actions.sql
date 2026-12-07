-- The undo substrate for self-healing identity (docs/self-healing-identity-plan.md, section 1):
-- one row per action that changes catalogue documents, written as `intent` before the first write
-- and closed as `applied` or `failed` after it. `inverse` holds the documents as they were, so the
-- action can be undone exactly; `forward` holds the new documents and, once applied, the revision
-- each target was left at, so an undo can tell whether anything changed since.
--
-- A row left in `intent` is a crash between the intent and the end of the write; recovery decides
-- from the stored documents whether it finished. Additive and idempotent by convention (adopting a
-- database re-runs every migration once - see migrate.server.ts).

create table if not exists catalog_actions (
  id               text primary key default gen_random_uuid()::text,
  kind             text not null,
  at               timestamptz not null default now(),
  actor            text not null,
  status           text not null default 'intent'
                     check (status in ('intent', 'applied', 'reverted', 'failed')),
  targets          jsonb not null default '[]'::jsonb,
  postconditions   jsonb not null default '[]'::jsonb,
  forward          jsonb not null default '{}'::jsonb,
  inverse          jsonb not null default '{}'::jsonb,
  evidence         jsonb not null default '{}'::jsonb,
  ledger_event_id  text,
  reverted_at      timestamptz,
  reverted_by      text
);

-- Added by column, so a half-applied earlier run is repaired by re-running.
alter table catalog_actions add column if not exists ledger_event_id text;
alter table catalog_actions add column if not exists reverted_at timestamptz;
alter table catalog_actions add column if not exists reverted_by text;

create index if not exists catalog_actions_status_idx on catalog_actions (status);
create index if not exists catalog_actions_kind_at_idx on catalog_actions (kind, at desc);
