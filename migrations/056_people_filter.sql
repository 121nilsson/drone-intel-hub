-- The people filter (src/entities/media/people-filter.ts): a small local image model tells pictures
-- of people from the rest before a reader has looked at them.
--
-- media_assets.screen is one version's answer on a picture nobody had said anything about yet; it is
-- left as it was once the picture is read or marked, which is how the filter is counted afterwards.
-- media_assets.mark is an analyst's thumb on the picture itself: it shows a system, or it is hidden.
--
-- media_vectors holds what the image model made of a picture, so another version of the filter can
-- judge every picture without running the model again. vector is null after a failed attempt.
--
-- people_filter_versions holds every version trained. At most one is acting. people_filter_runs is
-- what each run of the model cost.
--
-- Idempotent.

alter table media_assets add column if not exists screen jsonb;
alter table media_assets add column if not exists mark jsonb;
create index if not exists media_assets_screen_run_idx on media_assets ((screen->>'run'));

create table if not exists media_vectors (
  asset_id text        not null references media_assets (id) on delete cascade,
  model    text        not null,
  vector   bytea,
  attempts int         not null default 0,
  at       timestamptz not null default now(),
  primary key (asset_id, model)
);

create table if not exists people_filter_versions (
  version    serial      primary key,
  created_at timestamptz not null default now(),
  model      text        not null,
  weights    bytea       not null,
  bias       double precision not null,
  threshold  double precision not null,
  -- How many pictures it learned from, and how many of the answers were an analyst's.
  learned    jsonb       not null,
  -- Its result on the held-out pictures when it was trained.
  held_out   jsonb       not null,
  state      text        not null check (state in ('acting', 'replaced', 'refused', 'stopped', 'taken_back')),
  state_at   timestamptz not null default now(),
  -- The version that acted when this one was put to use: the one an undo puts back.
  replaces   int,
  reason     text        not null default ''
);
create unique index if not exists people_filter_versions_acting_idx
  on people_filter_versions ((true)) where state = 'acting';

create table if not exists people_filter_runs (
  run         text        primary key,
  at          timestamptz not null default now(),
  pictures    int         not null,
  failed      int         not null,
  set_aside   int         not null,
  waiting     int         not null,
  load_ms     real        not null,
  median_ms   real,
  p95_ms      real,
  cpu_ms      real        not null,
  wall_ms     real        not null,
  memory      bigint      not null,
  cpu_percent int         not null
);
create index if not exists people_filter_runs_at_idx on people_filter_runs (at desc);

-- Whether an analyst's deletion also refuses the same photograph in other bytes. Not for a card, a map
-- or a picture nobody knows to be a photograph: the next one made from the template has the same hash.
alter table media_assets add column if not exists refuse_copies boolean not null default true;
