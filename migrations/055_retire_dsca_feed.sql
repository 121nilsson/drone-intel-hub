-- dsca-arms-sales left the seed on 2026-12-25: the notices moved to a page without a feed, and its old
-- address answers with no posts (3,923 polls in a row). The seed only ever adds rows, so an install
-- that has the source keeps polling it. Switched off, not deleted: the archive still shows what it
-- carried. The handle is pinned, so a source the owner has pointed elsewhere is left alone.
update sources
   set data = jsonb_set(data, '{autoSync}', 'false'::jsonb)
 where data->>'id' = 'dsca-arms-sales'
   and handle = 'https://www.dsca.mil/press-media/major-arms-sales/feed'
   and coalesce(data->>'autoSync', 'true') <> 'false';
