import type { JSONValue } from "postgres";
import type { ImageMark, ImageReading, ImageVerdict, PeopleScreen } from "@/entities/media/types";
import type { FilterRun, PeopleFilterRepo, VectorRow } from "@/shared/contracts/people-filter-repo";
import { db } from "@/shared/infra/postgres/db.server";
import { filterVersions, toBytes, toFloats } from "./filter-versions.server";

const json = (v: unknown) => db().json(v as JSONValue);

/** Attempts to run the model on one picture before it is left alone. */
const MAX_ATTEMPTS = 2;
const RUNS_KEPT_DAYS = 90;
const SLICE = 500;

interface KnownRow {
  id: string;
  phash: string | null;
  stored_at: Date;
  reading: ImageReading | null;
  mark: ImageMark | null;
  verdicts: Record<string, ImageVerdict> | null;
  screen: PeopleScreen | null;
  vector: Uint8Array;
}
const said = (r: Pick<KnownRow, "reading" | "mark" | "verdicts" | "screen">) => ({
  ...(r.reading ? { reading: r.reading } : {}),
  ...(r.mark ? { mark: r.mark } : {}),
  ...(r.verdicts ? { verdicts: r.verdicts } : {}),
  ...(r.screen ? { screen: r.screen } : {}),
});
const toVectorRow = (r: KnownRow): VectorRow => ({
  id: r.id,
  ...(r.phash ? { phash: r.phash } : {}),
  storedAt: r.stored_at.toISOString(),
  ...said(r),
  vector: toFloats(r.vector),
});

/** PostgreSQL adapter for PeopleFilterRepo (migrations/056). */
export function createPostgresPeopleFilterRepo(): PeopleFilterRepo {
  /** Nobody has said what it is (`isUnsaid`). */
  const isOpen = () => db()`(a.reading is null and a.mark is null and not coalesce(
    jsonb_path_exists(a.verdicts, '$.* ? (@.verdict == "fits")'), false))`;
  /** Stored, and this model has given no numbers for it and not failed twice. */
  const missing = (model: string) => db()`
    a.removed_at is null and not exists (
      select 1 from media_vectors v
       where v.asset_id = a.id and v.model = ${model}
         and (v.vector is not null or v.attempts >= ${MAX_ATTEMPTS}))`;
  const vectors = (model: string, which: ReturnType<typeof isOpen>) => db()<KnownRow[]>`
    select a.id, a.phash, a.stored_at, a.reading, a.mark, a.verdicts, a.screen, v.vector
      from media_assets a join media_vectors v on v.asset_id = a.id
     where v.model = ${model} and v.vector is not null and ${which}`;

  return {
    ...filterVersions("people_filter_versions"),

    async withoutVector(model, limit) {
      const rows = await db()<{ id: string; stored_at: Date }[]>`
        select a.id, a.stored_at from media_assets a
         where ${missing(model)}
         order by (${isOpen()}) desc, a.stored_at desc
         limit ${limit}`;
      return rows.map((r) => ({ id: r.id, storedAt: r.stored_at.toISOString() }));
    },

    async waiting(model) {
      const [r] = await db()<{ open: string; known: string; oldest: Date | null }[]>`
        select count(*) filter (where ${isOpen()}) as open,
               count(*) filter (where not (${isOpen()})) as known,
               min(a.stored_at) filter (where ${isOpen()}) as oldest
          from media_assets a where ${missing(model)}`;
      return {
        open: Number(r?.open ?? 0),
        known: Number(r?.known ?? 0),
        oldestOpen: r?.oldest?.toISOString() ?? null,
      };
    },

    async saveVector(id, model, vector) {
      await db()`
        insert into media_vectors (asset_id, model, vector)
        select id, ${model}, ${toBytes(vector)} from media_assets where id = ${id}
        on conflict (asset_id, model) do update set vector = excluded.vector, at = now()`;
    },

    async noteVectorFailure(id, model) {
      await db()`
        insert into media_vectors (asset_id, model, attempts)
        select id, ${model}, 1 from media_assets where id = ${id}
        on conflict (asset_id, model) do update
           set attempts = media_vectors.attempts + 1, at = now()`;
    },

    async known(model) {
      return (await vectors(model, db()`not ${isOpen()}`)).map(toVectorRow);
    },

    async answers(model) {
      const rows = await db()<Omit<KnownRow, "vector" | "phash" | "stored_at">[]>`
        select a.id, a.mark, a.verdicts, a.screen,
               case when a.reading is null then null else jsonb_strip_nulls(jsonb_build_object(
                 'at', a.reading->'at', 'kind', a.reading->'kind',
                 'resembles', a.reading->'resembles')) end as reading
          from media_assets a join media_vectors v on v.asset_id = a.id
         where v.model = ${model} and v.vector is not null and not ${isOpen()}`;
      return rows.map((r) => ({ id: r.id, ...said(r) }));
    },

    async open(model, version) {
      const rows = await vectors(
        model,
        db()`a.removed_at is null and ${isOpen()}
             and (a.screen->>'version') is distinct from ${String(version)}`,
      );
      return rows.map(toVectorRow);
    },

    async setScreens(rows) {
      let written = 0;
      for (let i = 0; i < rows.length; i += SLICE) {
        const r = await db()`
          update media_assets a
             set screen = (x.item->'screen') || case when a.screen ? 'released'
                   then jsonb_build_object('released', a.screen->'released') else '{}'::jsonb end
            from jsonb_array_elements(${json(rows.slice(i, i + SLICE))}) as x(item)
           where a.id = x.item->>'id' and a.removed_at is null and ${isOpen()}
             and exists (select 1 from people_filter_versions p
                          where p.state = 'acting'
                            and p.version = (x.item->'screen'->>'version')::int)`;
        written += r.count;
      }
      return written;
    },

    async release(run, at) {
      const r = await db()`
        update media_assets a
           set screen = a.screen || jsonb_build_object('released', ${at}::text)
         where a.screen->>'run' = ${run} and (a.screen->>'people')::boolean
           and not (a.screen ? 'released') and ${isOpen()}`;
      return r.count;
    },

    async answeredFor(version) {
      const rows = await db()<Omit<KnownRow, "vector" | "phash" | "stored_at">[]>`
        select a.id, a.reading, a.mark, a.verdicts, a.screen from media_assets a
         where a.screen->>'version' = ${String(version)} and a.reading is not null`;
      return rows.map((r) => ({ id: r.id, ...said(r) }));
    },

    async broughtBack() {
      const [r] = await db()<{ n: string }[]>`
        select count(*) as n from media_assets
         where (screen->>'people')::boolean and mark->>'value' = 'system'
           and mark->>'at' > screen->>'at'
           and (reading is null or reading->>'at' > mark->>'at')`;
      return Number(r?.n ?? 0);
    },

    async saveRun(r) {
      await db()`
        insert into people_filter_runs
          (run, at, pictures, failed, set_aside, waiting, load_ms, median_ms, p95_ms, cpu_ms,
           wall_ms, memory, cpu_percent)
        values (${r.run}, ${r.at}, ${r.pictures}, ${r.failed}, ${r.setAside}, ${r.waiting},
                ${r.loadMs}, ${r.medianMs}, ${r.p95Ms}, ${r.cpuMs}, ${r.wallMs},
                ${Math.round(r.memory)}, ${r.cpuPercent})
        on conflict (run) do nothing`;
      await db()`delete from people_filter_runs
                  where at < now() - make_interval(days => ${RUNS_KEPT_DAYS})`;
    },

    async runs(limit) {
      const rows = await db()<
        (Omit<FilterRun, "at" | "memory"> & { at: Date; memory: string | number })[]
      >`
        select run, at, pictures, failed, set_aside as "setAside", waiting, load_ms as "loadMs",
               median_ms as "medianMs", p95_ms as "p95Ms", cpu_ms as "cpuMs", wall_ms as "wallMs",
               memory, cpu_percent as "cpuPercent"
          from people_filter_runs order by at desc limit ${limit}`;
      return rows.map((r) => ({ ...r, at: r.at.toISOString(), memory: Number(r.memory) }));
    },

    async setMark(ids, mark) {
      await db()`update media_assets set mark = ${mark ? json(mark) : null}
                  where id = any(${[...ids]}) and removed_at is null`;
    },

    async records() {
      const rows = await db()<
        { id: string; phash: string | null; stored_at: Date; removed: boolean }[]
      >`select id, phash, stored_at, removed_at is not null as removed from media_assets`;
      return rows.map((r) => ({
        id: r.id,
        ...(r.phash ? { phash: r.phash } : {}),
        storedAt: r.stored_at.toISOString(),
        removed: r.removed,
      }));
    },
  };
}
