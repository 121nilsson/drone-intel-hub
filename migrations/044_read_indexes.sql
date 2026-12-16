-- Match the stable page order, including ties on the timestamp.
create index if not exists dispatches_page_idx on dispatches (created_at desc, id asc);
create index if not exists candidates_page_idx on candidates (created_at desc, id asc);
create index if not exists rule_decisions_rule_idx on rule_decisions (rule_id);
create index if not exists verifier_controls_version_kind_idx
  on verifier_controls (entailment_version, kind);
create index if not exists eval_reports_generated_idx on eval_reports (generated_at desc);
create index if not exists media_assets_unhashed_idx on media_assets (stored_at)
  where phash is null and removed_at is null;
create index if not exists media_assets_resembles_idx
  on media_assets ((reading->'resembles'->>'droneId'), read_at desc nulls last)
  where removed_at is null and not (reading->'resembles' ? 'withdrawn');

-- The trigram index on dispatch text moved to 045_dispatch_text_index.sql. A database
-- that ran this file earlier has dispatches_text_trgm_idx, which 045 replaces.
