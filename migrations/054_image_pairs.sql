-- Stored pictures compared with each other by content, whatever their crop (media:copies,
-- entities/media/crop-match.ts). One row per compared pair, `a` < `b`, so a pair is compared once
-- per version of the method. `same` says the two are one photograph; the scores are kept so the
-- limits can be judged later. `run` names the ledger event that found it, and `rejected_at` is the
-- owner's undo of that run: the pair is then never called one photograph again.
create table if not exists media_pairs (
  a           text        not null,
  b           text        not null,
  version     text        not null,
  same        boolean     not null,
  score       real        not null,
  detail      real        not null,
  cover       real        not null,
  run         text        not null,
  compared_at timestamptz not null default now(),
  rejected_at timestamptz,
  primary key (a, b)
);
create index if not exists media_pairs_b_idx on media_pairs (b);
create index if not exists media_pairs_run_idx on media_pairs (run) where same;
