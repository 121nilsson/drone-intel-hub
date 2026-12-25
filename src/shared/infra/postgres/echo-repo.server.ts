import type { EchoPost } from "@/entities/source/echo-network";
import type { CollectedPost, EchoRepo } from "@/shared/contracts/echo-repo";
import { db } from "@/shared/infra/postgres/db.server";

/** The ends of a post's text are kept: an attribution is a cue near the top or a credit at the end. */
const HEAD = 600;
const TAIL = 300;

interface Row {
  id: string;
  outlet: string | null;
  status: string;
  duplicateOf: string | null;
  contentHash: string | null;
  createdAt: Date | string;
  text: string;
}

/** PostgreSQL adapter for EchoRepo. */
export function createPostgresEchoRepo(): EchoRepo {
  return {
    async outletCollection() {
      return await db()<{ outlet: string; gap: number; other: number }[]>`
        select data->>'sourceName' as outlet,
               (count(*) filter (where data->'collectedBy'->>'loop' = 'gap'))::int as gap,
               (count(*) filter (where coalesce(data->'collectedBy'->>'loop', '') <> 'gap'))::int
                 as other
          from dispatches
         where data->>'sourceName' is not null
         group by 1
        having count(*) filter (where data->'collectedBy'->>'loop' = 'gap') > 0`;
    },

    async echoPosts(sinceIso, limit) {
      const rows = await db()<Row[]>`
        select id, data->>'sourceName' as outlet, status, data->>'duplicateOf' as "duplicateOf",
               content_hash as "contentHash", created_at as "createdAt",
               left(coalesce(data->>'text', ''), ${HEAD}) || ' ' ||
                 right(coalesce(data->>'text', ''), ${TAIL}) as text
          from dispatches
         where created_at >= ${sinceIso}::timestamptz
         order by created_at desc
         limit ${limit}`;
      return rows.map((r): EchoPost => ({
        id: r.id,
        outlet: r.outlet ?? "",
        status: r.status,
        duplicateOf: r.duplicateOf,
        contentHash: r.contentHash,
        createdAt: new Date(r.createdAt).toISOString(),
        text: r.text,
      }));
    },

    async collectedPosts(sinceIso, ids) {
      const rows = await db()<{ doc: CollectedPost }[]>`
        select jsonb_strip_nulls(jsonb_build_object(
                 'id', id, 'status', status, 'droneIds', data->'droneIds',
                 'sourceName', data->'sourceName', 'createdAt', data->'createdAt',
                 'publishedAt', data->'publishedAt', 'url', data->'url',
                 'collectedBy', data->'collectedBy')) as doc
          from dispatches
         where created_at >= ${sinceIso}::timestamptz or id = any(${[...ids]}::text[])`;
      return rows.map((r) => r.doc);
    },
  };
}
