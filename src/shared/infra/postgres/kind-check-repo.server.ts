import type { JSONValue } from "postgres";
import type { ImageMark, ImageReading, ImageVerdict, KindCheck } from "@/entities/media/types";
import type { KindCheckRepo } from "@/shared/contracts/kind-check-repo";
import { db } from "@/shared/infra/postgres/db.server";
import { filterVersions, toFloats } from "./filter-versions.server";

const SLICE = 500;

/** PostgreSQL adapter for KindCheckRepo (migrations/060). */
export function createPostgresKindCheckRepo(): KindCheckRepo {
  return {
    ...filterVersions("picture_kind_versions"),

    async vectors(ids, eyes) {
      const out = new Map<string, Float32Array[]>();
      for (let i = 0; i < ids.length; i += SLICE) {
        const rows = await db()<{ id: string; vectors: Uint8Array[] }[]>`
          select asset_id as id,
                 array_agg(vector order by array_position(${[...eyes]}::text[], model)) as vectors
            from media_vectors
           where asset_id = any(${ids.slice(i, i + SLICE)}) and model = any(${[...eyes]})
             and vector is not null
           group by asset_id having count(*) = ${eyes.length}`;
        for (const r of rows) out.set(r.id, r.vectors.map(toFloats));
      }
      return out;
    },

    async setAnswers(rows) {
      let written = 0;
      for (let i = 0; i < rows.length; i += SLICE) {
        const r = await db()`
          update media_assets a set kind_check = x.item->'kindCheck'
            from jsonb_array_elements(${db().json(
              rows.slice(i, i + SLICE) as unknown as JSONValue,
            )}) as x(item)
           where a.id = x.item->>'id' and a.removed_at is null
             and a.kind_check is not distinct from x.item->'before'
             and exists (select 1 from picture_kind_versions p
                          where p.state = 'acting'
                            and p.version = (x.item->'kindCheck'->>'version')::int)`;
        written += r.count;
      }
      return written;
    },

    async release(run, at) {
      const r = await db()`
        update media_assets a
           set kind_check = jsonb_set(a.kind_check, '{not}', (
             select jsonb_object_agg(e.key, case
                      when e.value->>'run' = ${run} and not (e.value ? 'released')
                      then e.value || jsonb_build_object('released', ${at}::text)
                      else e.value end)
               from jsonb_each(a.kind_check->'not') e))
         where a.kind_check is not null and exists (
           select 1 from jsonb_each(a.kind_check->'not') e
            where e.value->>'run' = ${run} and not (e.value ? 'released'))`;
      return r.count;
    },

    async setAside() {
      const rows = await db()<
        {
          id: string;
          reading: ImageReading | null;
          mark: ImageMark | null;
          verdicts: Record<string, ImageVerdict> | null;
          kind_check: KindCheck;
        }[]
      >`
        select id, mark, verdicts, kind_check,
               case when reading is null then null else jsonb_strip_nulls(jsonb_build_object(
                 'at', reading->'at', 'kind', reading->'kind',
                 'resembles', reading->'resembles')) end as reading
          from media_assets
         where removed_at is null and kind_check->'not' <> '{}'::jsonb`;
      return rows.map((r) => ({
        id: r.id,
        ...(r.reading ? { reading: r.reading } : {}),
        ...(r.mark ? { mark: r.mark } : {}),
        ...(r.verdicts ? { verdicts: r.verdicts } : {}),
        kindCheck: r.kind_check,
      }));
    },
  };
}
