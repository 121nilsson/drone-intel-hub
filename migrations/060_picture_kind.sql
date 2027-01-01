-- The kind check (src/entities/media/kind-check.ts): which kind of thing a picture shows, and the
-- systems' pages it is set aside on because they are about another kind.
--
-- media_assets.kind_check is the newest version's answer: how likely each kind is, and per catalogue
-- entry the run that set the picture aside on its page. An entry stays there once somebody has said
-- whether the picture belongs, which is how the check is counted afterwards.
--
-- picture_kind_versions has the columns of people_filter_versions (056). weights holds one row per kind
-- (none, drone, aircraft, ground, vessel), each ending with its constant, so bias is always 0. In
-- held_out, "people" are the pictures analysts took off a system's page and "others" those that belong.
--
-- Idempotent.

alter table media_assets add column if not exists kind_check jsonb;

create table if not exists picture_kind_versions (
  version    serial      primary key,
  created_at timestamptz not null default now(),
  model      text        not null,
  weights    bytea       not null,
  bias       double precision not null,
  threshold  double precision not null,
  learned    jsonb       not null,
  held_out   jsonb       not null,
  state      text        not null check (state in ('acting', 'replaced', 'refused', 'stopped', 'taken_back')),
  state_at   timestamptz not null default now(),
  replaces   int,
  reason     text        not null default ''
);
create unique index if not exists picture_kind_versions_acting_idx
  on picture_kind_versions ((true)) where state = 'acting';
