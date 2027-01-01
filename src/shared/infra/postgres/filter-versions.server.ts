import type { JSONValue, TransactionSql } from "postgres";
import type { HeldOutResult } from "@/entities/media/people-filter";
import type {
  FilterVersion,
  FilterVersionState,
  FilterVersionStore,
  FilterVersionWithWeights,
} from "@/shared/contracts/people-filter-repo";
import { db } from "@/shared/infra/postgres/db.server";

const json = (v: unknown) => db().json(v as JSONValue);

export const toBytes = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
/** Copied: a Buffer from the driver need not start on a multiple of four. */
export const toFloats = (b: Uint8Array) =>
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

/** The versions of one picture filter, in a table of its own with the columns of migrations/056. */
export function filterVersions(
  table: "people_filter_versions" | "junk_filter_versions" | "picture_kind_versions",
): FilterVersionStore {
  /** Takes the acting version out of the way of another one; which it was, or null. */
  async function replaceActing(sql: TransactionSql): Promise<number | null> {
    const [was] = await sql<{ version: number }[]>`
      update ${sql(table)} set state = 'replaced', state_at = now()
       where state = 'acting' returning version`;
    return was?.version ?? null;
  }

  return {
    async versions(limit) {
      const rows = await db()<VersionRow[]>`
        select ${db().unsafe(VERSION_COLUMNS)} from ${db()(table)}
         order by version desc limit ${limit}`;
      return rows.map(toVersion);
    },

    async version(version) {
      const rows = await db()<WeightsRow[]>`
        select * from ${db()(table)} where version = ${version}`;
      return withWeights(rows[0]);
    },

    async acting() {
      const rows = await db()<WeightsRow[]>`
        select * from ${db()(table)} where state = 'acting'`;
      return withWeights(rows[0]);
    },

    async lastOut() {
      const rows = await db()<WeightsRow[]>`
        select * from ${db()(table)} where state in ('stopped', 'taken_back')
         order by state_at desc limit 1`;
      return withWeights(rows[0]);
    },

    async addVersion(v) {
      return await db().begin(async (sql) => {
        const replaces = v.state === "acting" ? await replaceActing(sql) : null;
        const [r] = await sql<{ version: number }[]>`
          insert into ${sql(table)}
            (model, weights, bias, threshold, learned, held_out, state, replaces, reason)
          values (${v.model}, ${toBytes(v.classifier.weights)}, ${v.classifier.bias},
                  ${v.classifier.threshold}, ${json(v.learned)}, ${json(v.heldOut)}, ${v.state},
                  ${replaces}, ${v.reason})
          returning version`;
        return r!.version;
      });
    },

    async forget(version) {
      await db()`delete from ${db()(table)} where version = ${version}`;
    },

    async reinstate(version, reason) {
      return await db().begin(async (sql) => {
        const [there] = await sql`
          select 1 from ${sql(table)} where version = ${version}
             and state in ('replaced', 'stopped', 'taken_back') for update`;
        if (!there) return false;
        const replaces = await replaceActing(sql);
        await sql`
          update ${sql(table)}
             set state = 'acting', state_at = now(), replaces = ${replaces}, reason = ${reason}
           where version = ${version}`;
        return true;
      });
    },

    async retire(version, state, reason, next) {
      return await db().begin(async (sql) => {
        const out = await sql`
          update ${sql(table)} set state = ${state}, state_at = now(), reason = ${reason}
           where version = ${version} and state = 'acting'`;
        if (!out.count) return false;
        if (next !== undefined)
          await sql`update ${sql(table)} set state = 'acting', state_at = now()
                     where version = ${next}`;
        return true;
      });
    },
  };
}
