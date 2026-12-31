-- The radar's recording (src/entities/radar/record.ts, job radar:scan): what was reported when, as
-- it was read then. A re-read rewrites a post's droneIds, a merge moves an entry and a gate change
-- drops other posts, so weeks can only be compared on rows that do not move. Rows of radar_posts and
-- radar_mentions are inserted and never updated or deleted, also when the post itself is gone.
--
-- radar_posts has one row per post, written on the first night after the post was judged. kind and
-- alignment are the source's on that night. date_basis says what published_at rests on. judged_at is
-- when the pipeline judged the post, which tells a post that waited to be read from a recorder that
-- was late. backfilled marks a post judged before the recording began, or collected more than 48 hours
-- before it: its row says how the archive had it then, not how it was first read.
--
-- radar_mentions has one row per post and entry id, as filed; merged entries are resolved when read.
-- filed is false where a reading only matched the entry (a queued or a discarded post). late marks a
-- mention added on a later night than the post's row.
--
-- radar_nights holds each night's computed result, which the page reads.
--
-- Idempotent.

create table if not exists radar_posts (
  post_id      text primary key,
  source_id    text not null,
  outlet       text not null,
  platform     text,
  kind         text,
  alignment    text,
  status       text not null check (status in ('processed', 'irrelevant', 'duplicate')),
  duplicate_of text,
  collected_at timestamptz not null,
  published_at timestamptz,
  date_basis   text not null
    check (date_basis in ('published', 'declared', 'unstamped', 'collection', 'none')),
  gate_version text,
  own_search   boolean not null,
  judged_at    timestamptz,
  recorded_at  timestamptz not null,
  age_hours    double precision not null,
  backfilled   boolean not null
);
create index if not exists radar_posts_collected_idx on radar_posts (collected_at);
-- The job asks for the first row of all each night.
create index if not exists radar_posts_recorded_idx on radar_posts (recorded_at);

create table if not exists radar_mentions (
  post_id    text not null references radar_posts (post_id),
  subject    text not null,
  filed      boolean not null,
  late       boolean not null,
  written_at timestamptz not null,
  -- A post only matched to an entry and filed on it later has two rows: the match and the filing.
  primary key (post_id, subject, filed)
);

create table if not exists radar_nights (
  night       date primary key,
  computed_at timestamptz not null,
  result      jsonb not null
);
