import type { JSONValue, TransactionSql } from "postgres";
import type { HeldOutResult } from "@/entities/media/people-filter";
import type { ImageMark, ImageReading, ImageVerdict, PeopleScreen } from "@/entities/media/types";
import type {
  FilterRun,
  FilterVersion,
  FilterVersionState,
  FilterVersionWithWeights,
  PeopleFilterRepo,
  VectorRow,
} from "@/shared/contracts/people-filter-repo";
import { db } from "@/shared/infra/postgres/db.server";

const json = (v: unknown) => db().json(v as JSONValue);

/** Attempts to run the model on one picture before it is left alone. */
const MAX_ATTEMPTS = 2;
const RUNS_KEPT_DAYS = 90;
const SLICE = 500;

const toBytes = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
/** Copied: a Buffer from the driver need not start on a multiple of four. */
const toFloats = (b: Uint8Array) =>
  new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);

interface VersionRow {
  version: number;
  created_at: Date;
  model: string;
  learned: FilterVersion["learned"];
  held_out: HeldOutResult;
  state: FilterVersionState;
  state_at: Date;
  replaces: number | null;
  reason: string;
}
const VERSION_COLUMNS =
  "version, created_at, model, learned, held_out, state, state_at, replaces, reason";
const toVersion = (r: VersionRow): FilterVersion => ({
  version: r.version,
  createdAt: r.created_at.toISOString(),
  model: r.model,
  learned: r.learned,
  heldOut: r.held_out,
  state: r.state,
  stateAt: r.state_at.toISOString(),
  replaces: r.replaces,
  reason: r.reason,
});
type WeightsRow = VersionRow & { weights: Uint8Array; bias: number; threshold: number };
const withWeights = (r: WeightsRow | undefined): FilterVersionWithWeights | null =>
  r
    ? {
        ...toVersion(r),
        classifier: { weights: toFloats(r.weights), bias: r.bias, threshold: r.threshold },
      }
    : null;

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

/** Takes the acting version out of the way of another one; which it was, or null. */
async function replaceActing(sql: TransactionSql): Promise<number | null> {
  const [was] = await sql<{ version: number }[]>`
    update people_filter_versions set state = 'replaced', state_at = now()
     where state = 'acting' returning version`;
  return was?.version ?? null;
}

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

    async versions(limit) {
      const rows = await db()<VersionRow[]>`
        select ${db().unsafe(VERSION_COLUMNS)} from people_filter_versions
         order by version desc limit ${limit}`;
      return rows.map(toVersion);
    },

    async version(version) {
      const rows = await db()<WeightsRow[]>`
        select * from people_filter_versions where version = ${version}`;
      return withWeights(rows[0]);
    },

    async acting() {
      const rows = await db()<WeightsRow[]>`
        select * from people_filter_versions where state = 'acting'`;
      return withWeights(rows[0]);
    },

    async lastOut() {
      const rows = await db()<WeightsRow[]>`
        select * from people_filter_versions where state in ('stopped', 'taken_back')
         order by state_at desc limit 1`;
      return withWeights(rows[0]);
    },

    async addVersion(v) {
      return await db().begin(async (sql) => {
        const replaces = v.state === "acting" ? await replaceActing(sql) : null;
        const [r] = await sql<{ version: number }[]>`
          insert into people_filter_versions
            (model, weights, bias, threshold, learned, held_out, state, replaces, reason)
          values (${v.model}, ${toBytes(v.classifier.weights)}, ${v.classifier.bias},
                  ${v.classifier.threshold}, ${json(v.learned)}, ${json(v.heldOut)}, ${v.state},
                  ${replaces}, ${v.reason})
          returning version`;
        return r!.version;
      });
    },

    async forget(version) {
      await db()`delete from people_filter_versions where version = ${version}`;
    },

    async reinstate(version, reason) {
      return await db().begin(async (sql) => {
        const [there] = await sql`
          select 1 from people_filter_versions where version = ${version}
             and state in ('replaced', 'stopped', 'taken_back') for update`;
        if (!there) return false;
        const replaces = await replaceActing(sql);
        await sql`
          update people_filter_versions
             set state = 'acting', state_at = now(), replaces = ${replaces}, reason = ${reason}
           where version = ${version}`;
        return true;
      });
    },

    async retire(version, state, reason, next) {
      return await db().begin(async (sql) => {
        const out = await sql`
          update people_filter_versions set state = ${state}, state_at = now(), reason = ${reason}
           where version = ${version} and state = 'acting'`;
        if (!out.count) return false;
        if (next !== undefined)
          await sql`update people_filter_versions set state = 'acting', state_at = now()
                     where version = ${next}`;
        return true;
      });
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
