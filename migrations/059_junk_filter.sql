-- The junk filter (src/entities/media/junk-filter.ts): tells pictures of no use here from the rest,
-- learned from analysts' marks (media_assets.mark and the links in verdicts).
--
-- media_assets.junk is the newest answer of a version on a picture no analyst has spoken about. It is
-- left as it was once one has, which is how the filter is counted afterwards.
--
-- junk_filter_versions has the columns of people_filter_versions (056). In held_out and learned,
-- "people" is the junk and "others" the useful pictures: it is the same training on another question.
-- model names the image models its weights are for, in order. The numbers of a second image model are
-- rows of media_vectors (056) under that model's name.
--
-- Idempotent.

alter table media_assets add column if not exists junk jsonb;
create index if not exists media_assets_junk_run_idx on media_assets ((junk->>'run'));

create table if not exists junk_filter_versions (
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
create unique index if not exists junk_filter_versions_acting_idx
  on junk_filter_versions ((true)) where state = 'acting';
