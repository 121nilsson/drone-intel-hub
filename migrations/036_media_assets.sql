-- Images attached to posts (docs/image-evidence-plan.md). The bytes live in a folder on the
-- server (MEDIA_DIR); this table is what is known about them. The id is the SHA-256 of the bytes,
-- so a photo several posts carry is one row. Which posts carry it is read from the posts
-- themselves (dispatches.data -> 'media'), so there is no counter to drift.
--
-- removed_at / removed_by: the bytes were deleted. 'analyst' is kept for good (the image is never
-- stored again); 'sweep' (no post refers to it) is undone when the bytes are stored again.
-- reading: what a vision model said the picture shows (a say-so, shown as unconfirmed).
--
-- Additive and idempotent by convention (adopting a database re-runs every migration once - see
-- migrate.server.ts).

create table if not exists media_assets (
  id                text primary key,
  mime              text not null,
  bytes             bigint not null,
  width             int not null,
  height            int not null,
  phash             text,
  thumb             boolean not null default false,
  stored_at         timestamptz not null,
  first_dispatch_id text not null,
  removed_at        timestamptz,
  removed_by        text,
  reading           jsonb,
  read_at           timestamptz,
  read_attempts     int not null default 0
);

create index if not exists media_assets_stored_at_idx on media_assets (stored_at);
create index if not exists media_assets_unread_idx on media_assets (stored_at)
  where reading is null and removed_at is null;
