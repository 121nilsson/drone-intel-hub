-- The Queue page counts what was set aside per day over two weeks. Without this it opened every
-- stored candidate on each view (22,689 on 2026-12-23). ISO times in UTC sort as text. Idempotent.
create index if not exists candidates_set_aside_at
    on candidates ((data->'agedOut'->>'at'))
 where status = 'discarded' and data ? 'agedOut';
