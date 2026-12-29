import type { JSONValue } from "postgres";
import type {
  AutonomyActorKind,
  AutonomyEvent,
  AutonomyEventKind,
  LedgerJson,
} from "@/shared/contracts/verification";
import { HEARTBEAT_EVENT_KINDS } from "@/shared/contracts/verification";
import {
  LEDGER_UNDO_KINDS,
  type LedgerNarrowing,
  type LedgerRepo,
} from "@/shared/contracts/ledger-repo";
import { db } from "@/shared/infra/postgres/db.server";
import { sanitizeJson } from "@/shared/infra/json-sanitize";

const json = (v: unknown) =>
  v === undefined || v === null ? null : db().json(sanitizeJson(v as JSONValue));

interface Row {
  id: string;
  at: Date;
  action: string;
  actor: string;
  actor_kind: string;
  target_collection: string;
  target_id: string;
  category: string | null;
  verdict: string | null;
  before: LedgerJson | null;
  after: LedgerJson | null;
  reason: string | null;
  confidence: number | null;
  reversible: boolean;
  reversed_by: string | null;
  correlation_id: string | null;
}

const toEvent = (r: Row): AutonomyEvent => ({
  id: r.id,
  at: r.at.toISOString(),
  action: r.action as AutonomyEventKind,
  actor: r.actor,
  actorKind: r.actor_kind as AutonomyActorKind,
  targetCollection: r.target_collection,
  targetId: r.target_id,
  ...(r.category ? { category: r.category } : {}),
  ...(r.verdict ? { verdict: r.verdict } : {}),
  ...(r.before != null ? { before: r.before } : {}),
  ...(r.after != null ? { after: r.after } : {}),
  ...(r.reason ? { reason: r.reason } : {}),
  ...(r.confidence != null ? { confidence: Number(r.confidence) } : {}),
  reversible: r.reversible,
  ...(r.reversed_by ? { reversedBy: r.reversed_by } : {}),
  ...(r.correlation_id ? { correlationId: r.correlation_id } : {}),
});

/** The loop behind an actor: without the model it used, and the verifier without its version. */
const loopOf = () =>
  db()`regexp_replace(split_part(actor, ' · ', 1), '^verifier:deterministic-.*$', 'verifier')`;

/**
 * A run that changed nothing: a heartbeat, unless its own row records a change. A verification run
 * does when its counts moved, an image sweep when it deleted or folded something.
 */
const quiet = () => {
  const sql = db();
  return sql`(action = any(${[...HEARTBEAT_EVENT_KINDS]})
    and not (action = 'verification_run' and before is distinct from after)
    and not (action = 'media_sweep_run' and coalesce(jsonb_typeof(after), '') = 'object' and exists (
      select 1 from jsonb_each(after) f
       where f.key <> 'bytes' and jsonb_typeof(f.value) = 'number' and f.value <> '0'::jsonb)))`;
};

/** A repair's row can be undone here only for what it took out or put back. */
const repairHolds = () => {
  const sql = db();
  const lists = (side: ReturnType<typeof sql>) =>
    sql`exists (select 1 from jsonb_each(case when jsonb_typeof(${side}) = 'object' then ${side} else '{}'::jsonb end) f
      where f.key = any(${["counterparts", "payloads", "components", "startingLabels", "eventDates", "operators", "dealLinks", "restored"]})
        and jsonb_typeof(f.value) = 'array' and f.value <> '[]'::jsonb)`;
  return sql`(${lists(sql`before`)} or ${lists(sql`after`)})`;
};

const narrowed = ({ loop, state, changesOnly }: LedgerNarrowing) => {
  const sql = db();
  return sql`
    ${loop ? sql`and ${loopOf()} = ${loop}` : sql``}
    ${state === "taken_back" ? sql`and reversed_by is not null` : sql``}
    ${
      state === "undoable"
        ? sql`and reversible and reversed_by is null and action = any(${[...LEDGER_UNDO_KINDS]})
              and (action <> 'catalog_repaired' or ${repairHolds()})`
        : sql``
    }
    ${changesOnly ? sql`and not ${quiet()}` : sql``}`;
};

/** PostgreSQL adapter for LedgerRepo. */
export function createPostgresLedgerRepo(): LedgerRepo {
  return {
    async append(input) {
      const sql = db();
      const [row] = await sql<
        { id: string }[]
      >`insert into autonomy_events (action, actor, actor_kind, target_collection, target_id,
        category, verdict, before, after, reason, checks, confidence, reversible, correlation_id)
      values (${input.action}, ${input.actor}, ${input.actorKind},
        ${input.targetCollection}, ${input.targetId},
        ${input.category}, ${input.verdict}, ${json(input.before)},
        ${json(input.after)}, ${input.reason}, ${json(input.checks)},
        ${input.confidence}, ${input.reversible}, ${input.correlationId})
        returning id`;
      return row?.id ?? null;
    },

    async pruneHeartbeats(kinds, keep) {
      const sql = db();
      await sql`delete from autonomy_events e
        where e.action = any(${[...kinds]})
          and e.id in (
            select id from autonomy_events where action = any(${[...kinds]})
              order by at desc offset ${keep})
          and not exists (select 1 from autonomy_events r where r.reversed_by = e.id)`;
    },

    async markReversed(withdrawalAction, appliedAction, targetCollection, targetId) {
      await db()`
      update autonomy_events a set reversed_by = w.id
        from (select id, at from autonomy_events
               where action = ${withdrawalAction} and target_collection = ${targetCollection}
                 and target_id = ${targetId}
               order by at desc limit 1) w
       where a.id = (select id from autonomy_events
                      where action = ${appliedAction} and target_collection = ${targetCollection}
                        and target_id = ${targetId} and reversed_by is null and at <= w.at
                      order by at desc limit 1)`;
    },

    async recent(limit) {
      const rows = await db()<Row[]>`
      select id, at, action, actor, actor_kind, target_collection, target_id, category, verdict,
             before, after, reason, confidence, reversible, reversed_by, correlation_id
        from autonomy_events order by at desc limit ${limit}`;
      return rows.map(toEvent);
    },

    async byActions(actions, limit) {
      if (!actions.length) return [];
      const rows = await db()<Row[]>`
      select id, at, action, actor, actor_kind, target_collection, target_id, category, verdict,
             before, after, reason, confidence, reversible, reversed_by, correlation_id
        from autonomy_events where action = any(${[...actions]}) order by at desc limit ${limit}`;
      return rows.map(toEvent);
    },

    async page({ actions, target, before, limit, ...narrow }) {
      const sql = db();
      // The cursor carries the exact stored timestamp as text: a JS Date would cut it to
      // milliseconds and let rows from the same millisecond slip between pages.
      const sep = before ? before.lastIndexOf("|") : -1;
      const cursorAt = sep > 0 ? before!.slice(0, sep) : null;
      const cursorId = sep > 0 ? before!.slice(sep + 1) : null;
      const rows = await sql<(Row & { cursor_at: string })[]>`
      select id, at, at::text as cursor_at, action, actor, actor_kind, target_collection, target_id,
             category, verdict, before, after, reason, confidence, reversible, reversed_by,
             correlation_id
        from autonomy_events
       where (${actions ? [...actions] : null}::text[] is null or action = any(${actions ? [...actions] : null}::text[]))
         and (${target ?? null}::text is null
              or target_id = ${target ?? null}::text
              or left(target_id, length(${target ?? null}::text) + 1) = ${target ?? null}::text || '/')
         and (${cursorAt}::timestamptz is null
              or (at, id::text) < (${cursorAt}::timestamptz, ${cursorId}::text))
         ${narrowed(narrow)}
       order by at desc, id::text desc
       limit ${limit + 1}`;
      const more = rows.length > limit;
      const kept = more ? rows.slice(0, limit) : rows;
      const last = kept[kept.length - 1];
      return {
        events: kept.map(toEvent),
        nextCursor: more && last ? `${last.cursor_at}|${last.id}` : null,
      };
    },

    async countsByAction(target, since, narrow = {}) {
      const rows = await db()<{ action: string; n: string }[]>`
      select action, count(*)::text as n
        from autonomy_events
       where (${target ?? null}::text is null
          or target_id = ${target ?? null}::text
          or left(target_id, length(${target ?? null}::text) + 1) = ${target ?? null}::text || '/')
         and (${since ?? null}::timestamptz is null or at >= ${since ?? null}::timestamptz)
         ${narrowed(narrow)}
       group by action`;
      return Object.fromEntries(rows.map((r) => [r.action, Number(r.n)]));
    },

    async facets(timeZone, target) {
      const sql = db();
      const about = sql`(${target ?? null}::text is null
          or target_id = ${target ?? null}::text
          or left(target_id, length(${target ?? null}::text) + 1) = ${target ?? null}::text || '/')`;
      const [loops, days] = await Promise.all([
        sql<{ loop: string; n: number }[]>`
          select ${loopOf()} as loop, count(*)::int as n
            from autonomy_events where ${about} group by 1`,
        sql<{ day: string; n: number }[]>`
          select to_char(at at time zone ${timeZone}::text, 'YYYY-MM-DD') as day, count(*)::int as n
            from autonomy_events where ${about} and ${quiet()} group by 1`,
      ]);
      return {
        loops: Object.fromEntries(loops.map((r) => [r.loop, r.n])),
        quietDays: Object.fromEntries(days.map((r) => [r.day, r.n])),
      };
    },
  };
}
