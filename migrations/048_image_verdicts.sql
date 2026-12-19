-- An analyst's optional thumb on a picture, per catalogue entry (MediaAsset.verdicts):
-- { "<drone id>": { "verdict": "fits" | "not_this", "at": "<iso time>" } }. It places the picture
-- on that entry's page only (entities/media/placement.ts); nothing waits for one. Null when no
-- thumb was given. Each change is an `image_verdict_set` event in autonomy_events.
alter table media_assets add column if not exists verdicts jsonb;
