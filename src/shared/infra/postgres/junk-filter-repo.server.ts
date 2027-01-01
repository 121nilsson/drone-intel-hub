import type { JSONValue } from "postgres";
import { USEFUL_KINDS, type Eyes } from "@/entities/media/junk-filter";
import type { ImageMark, ImageReading, ImageVerdict, JunkScreen } from "@/entities/media/types";
import type { JunkFilterRepo, JunkRow } from "@/shared/contracts/junk-filter-repo";
import { db } from "@/shared/infra/postgres/db.server";
import { filterVersions, toFloats } from "./filter-versions.server";

const SLICE = 500;

interface KnownRow {
  id: string;
  reading: ImageReading | null;
  mark: ImageMark | null;
  verdicts: Record<string, ImageVerdict> | null;
  junk: JunkScreen | null;
}

/** `readAsUseful` in SQL, on a row of media_assets. */
export const isReadAsUseful =
  () => db()`(coalesce(reading->>'kind' = any(${[...USEFUL_KINDS]}), false)
  or coalesce(jsonb_typeof(reading->'resembles') = 'object'
              and not (reading->'resembles' ? 'withdrawn'), false))`;

const known = (r: KnownRow) => ({
  id: r.id,
  ...(r.reading ? { reading: r.reading } : {}),
  ...(r.mark ? { mark: r.mark } : {}),
  ...(r.verdicts ? { verdicts: r.verdicts } : {}),
  ...(r.junk ? { junk: r.junk } : {}),
});

/** PostgreSQL adapter for JunkFilterRepo (migrations/059). */
export function createPostgresJunkFilterRepo(): JunkFilterRepo {
  /** An analyst has said whether it is of use (`junkLabel`). */
  const isSaid = () => db()`(a.mark is not null or coalesce(
    jsonb_path_exists(a.verdicts, '$.* ? (@.verdict == "fits")'), false))`;
  /** What a reader copied out of a picture is not needed here, and can be long. */
  const reading = () => db()`case when a.reading is null then null else jsonb_strip_nulls(
    jsonb_build_object('at', a.reading->'at', 'kind', a.reading->'kind',
                       'resembles', a.reading->'resembles')) end as reading`;
  const seen = (eyes: Eyes) => db()`(select count(*) from media_vectors v
    where v.asset_id = a.id and v.model = any(${[...eyes]}) and v.vector is not null)
      = ${eyes.length}`;

  const rows = async (eyes: Eyes, which: ReturnType<typeof isSaid>): Promise<JunkRow[]> => {
    const found = await db()<
      (KnownRow & { phash: string | null; stored_at: Date; vectors: Uint8Array[] })[]
    >`
      select a.id, a.phash, a.stored_at, a.mark, a.verdicts, a.junk, ${reading()},
             (select array_agg(v.vector order by array_position(${[...eyes]}::text[], v.model))
                from media_vectors v
               where v.asset_id = a.id and v.model = any(${[...eyes]})) as vectors
        from media_assets a where ${seen(eyes)} and ${which}`;
    return found.map((r) => ({
      ...known(r),
      ...(r.phash ? { phash: r.phash } : {}),
      storedAt: r.stored_at.toISOString(),
      vectors: r.vectors.map(toFloats),
    }));
  };

  return {
    ...filterVersions("junk_filter_versions"),

    said: (eyes) => rows(eyes, isSaid()),

    async answers(eyes, since) {
      const [r] = await db()<{ all: string; unseen: string; fresh: string }[]>`
        select count(*) as all,
               count(*) filter (where a.removed_at is null and not ${seen(eyes)}) as unseen,
               count(*) filter (where a.mark->>'at' > ${since} or exists (
                 select 1 from jsonb_each(coalesce(a.verdicts, '{}'::jsonb)) e
                  where e.value->>'verdict' = 'fits' and e.value->>'at' > ${since})) as fresh
          from media_assets a where ${isSaid()}`;
      return {
        all: Number(r?.all ?? 0),
        unseen: Number(r?.unseen ?? 0),
        fresh: Number(r?.fresh ?? 0),
      };
    },

    open: (eyes, version) =>
      rows(
        eyes,
        db()`a.removed_at is null and not ${isSaid()} and not ${isReadAsUseful()}
             and (a.junk->>'version') is distinct from ${String(version)}`,
      ),

    async setAnswers(answers) {
      let written = 0;
      for (let i = 0; i < answers.length; i += SLICE) {
        const r = await db()`
          update media_assets a
             set junk = (x.item->'junk') || case when a.junk ? 'released'
                   then jsonb_build_object('released', a.junk->'released') else '{}'::jsonb end
            from jsonb_array_elements(${db().json(
              answers.slice(i, i + SLICE) as unknown as JSONValue,
            )}) as x(item)
           where a.id = x.item->>'id' and a.removed_at is null and not ${isSaid()}
             and not ${isReadAsUseful()}
             and exists (select 1 from junk_filter_versions p
                          where p.state = 'acting'
                            and p.version = (x.item->'junk'->>'version')::int)`;
        written += r.count;
      }
      return written;
    },

    async release(run, at) {
      const r = await db()`
        update media_assets a
           set junk = a.junk || jsonb_build_object('released', ${at}::text)
         where a.junk->>'run' = ${run} and (a.junk->>'junk')::boolean
           and not (a.junk ? 'released')`;
      return r.count;
    },

    async setAside() {
      const found = await db()<KnownRow[]>`
        select a.id, a.mark, a.verdicts, a.junk, ${reading()} from media_assets a
         where a.removed_at is null and (a.junk->>'junk')::boolean`;
      return found.map(known);
    },
  };
}
