import {
  DocumentConflictError,
  RECENT_POST_DAYS,
  type AnalysedPost,
  type Collection,
  type CollectionMap,
  type DispatchCounts,
  type QueueFlowDay,
  type ReadingCounts,
  type ReadingThresholds,
  type PostTimes,
  type SourcePostCount,
  type SystemPostCount,
  type DocumentStore,
  type DocumentVersion,
  type GuardedDroneChange,
  type StorePage,
  type StorePageOptions,
  type VersionedDoc,
} from "@/shared/contracts/store";
import type { QueuedCandidate } from "@/entities/drone/queue-standing";
import { db, type Sql } from "./db.server";
import { sanitizeJson, sanitizeText } from "@/shared/infra/json-sanitize";
import { scheduledCaptureFor } from "../dispatch-capture/capture-event.server";

const ORDER: Record<Collection, { by: string; cap?: number }> = {
  // `id` makes the order total: without it ties can come back in a different order between
  // paged reads, which duplicates or skips rows even when the data has not changed.
  drones: { by: "name asc, id asc" },
  candidates: { by: "created_at desc, id asc" },
  sources: { by: "position desc, id asc" },
  // Newest first; capped so the browser cache stays bounded as the archive grows.
  dispatches: { by: "created_at desc, id asc", cap: 3000 },
  procurements: { by: "created_at desc, id asc" },
  taxonomies: { by: "taxonomy asc, canonical_id asc, id asc" },
  taxonomy_candidates: { by: "last_seen desc, id asc" },
};

/** `xmin` is the transaction that wrote the row, so it changes with every write, whoever makes it. */
const VERSION = `rev || '.' || xmin as version`;

/** PostgreSQL implementation. Schema lives in /migrations (plain SQL, portable). */
export class PostgresStore implements DocumentStore {
  constructor(private readonly connection: () => Sql = db) {}

  async load<C extends Collection>(c: C): Promise<VersionedDoc<CollectionMap[C]>[] | null> {
    const conn = this.connection();
    const o = ORDER[c];
    const rows = await conn.unsafe<{ data: CollectionMap[C]; rev: string | number }[]>(
      `select data, rev from ${c} order by ${o.by}${o.cap ? ` limit ${o.cap}` : ""}`,
    );
    if (rows.length === 0) {
      const [meta] = await conn`select 1 from collection_meta where name = ${c}`;
      if (!meta) return null;
    }
    return rows.map((r) => ({ doc: r.data, rev: Number(r.rev) }));
  }

  async loadByIds<C extends Collection>(
    c: C,
    ids: string[],
  ): Promise<VersionedDoc<CollectionMap[C]>[]> {
    if (!ids.length) return [];
    const rows = await this.connection().unsafe<
      { data: CollectionMap[C]; rev: string | number; version: string }[]
    >(`select data, rev, ${VERSION} from ${c} where id = any($1::text[])`, [ids]);
    return rows.map((r) => ({ doc: r.data, rev: Number(r.rev), version: r.version }));
  }

  async loadVersions(c: Collection): Promise<DocumentVersion[] | null> {
    const conn = this.connection();
    const o = ORDER[c];
    const rows = await conn.unsafe<DocumentVersion[]>(
      `select id, ${VERSION} from ${c} order by ${o.by}${o.cap ? ` limit ${o.cap}` : ""}`,
    );
    if (rows.length === 0) {
      const [meta] = await conn`select 1 from collection_meta where name = ${c}`;
      if (!meta) return null;
    }
    return [...rows];
  }

  async loadPage<C extends Collection>(
    c: C,
    opts: StorePageOptions,
  ): Promise<StorePage<CollectionMap[C]> | null> {
    const conn = this.connection();
    const o = ORDER[c];
    const offset = Math.max(0, Math.floor(opts.offset));
    const limit = Math.max(1, Math.floor(opts.limit));
    if (o.cap !== undefined && offset >= o.cap) return { items: [], hasMore: false };
    // Fetch one extra row: its presence is the only count this needs to know whether another
    // page exists, without a second count(*) over a growing table.
    const remaining = o.cap === undefined ? limit + 1 : Math.min(limit + 1, o.cap - offset);
    // Keep the database's microseconds. The JSON document and JS Dates may both lose them.
    const dated = c === "dispatches" || c === "candidates";
    const key = dated
      ? `, id, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as stamp`
      : "";
    const after = dated ? opts.after : undefined;
    // The leading bound lets the index seek even with mixed sort directions.
    const where = after
      ? "where created_at <= $2::timestamptz and (created_at < $2::timestamptz or id > $3)"
      : "";
    const rows = await conn.unsafe<
      {
        data: CollectionMap[C];
        rev: string | number;
        version: string;
        id: string;
        stamp: string;
      }[]
    >(
      `select data, rev, ${VERSION}${key} from ${c} ${where} order by ${o.by} limit $1${after ? "" : " offset $2"}`,
      after ? [remaining, after.createdAt, after.id] : [remaining, offset],
    );
    if (rows.length === 0 && offset === 0) {
      const [meta] = await conn`select 1 from collection_meta where name = ${c}`;
      if (!meta) return null;
    }
    const items = rows.slice(0, limit).map((r) => ({
      doc: r.data,
      rev: Number(r.rev),
      version: r.version,
    }));
    const cursors = dated
      ? rows.slice(0, limit).map((r) => ({ createdAt: r.stamp, id: r.id }))
      : undefined;
    return { items, hasMore: rows.length > limit, ...(cursors && { cursors }) };
  }

  /**
   * Exclusive claim via `for update skip locked`.
   *
   * `skip locked` is what makes this safe under concurrency: two workers selecting the same
   * pending rows do not block each other, the second simply skips past whatever the first
   * has locked and takes a different batch. Combined with the `lease_until` predicate, a
   * document is either claimed by exactly one worker or not claimed at all.
   *
   * One statement, so claim-and-stamp cannot interleave. `now()` is transaction time, so every
   * row in a batch gets the same expiry.
   */
  async claim(c: Collection, opts: { limit: number; leaseMs: number; owner: string }) {
    const conn = this.connection();
    const { limit, leaseMs, owner } = opts;
    const rows = await conn.unsafe<{ id: string }[]>(
      `update dispatches
          set lease_until = now() + ($2::int * interval '1 millisecond'),
              lease_by = $3
        where id in (
          select id from dispatches
           where status = 'pending'
             and coalesce(data->'budgetRetryMs','0'::jsonb) <= to_jsonb(floor(extract(epoch from now())*1000))
             and (lease_until is null or lease_until < now())
           order by created_at asc
           limit $1
           for update skip locked
        )
        returning id`,
      [limit, leaseMs, owner],
    );
    return rows.map((r) => r.id);
  }

  async release(c: Collection, ids: string[], owner: string) {
    if (!ids.length) return;
    await this.connection().unsafe(
      `update dispatches set lease_until = null, lease_by = null
        where id = any($1::text[]) and lease_by = $2`,
      [ids, owner],
    );
  }

  async seed<C extends Collection>(c: C, items: CollectionMap[C][]) {
    const conn = this.connection();
    await conn.begin(async (tx) => {
      const [meta] = await tx`select 1 from collection_meta where name = ${c} for update`;
      if (meta) return;
      for (const doc of [...items].reverse()) await this.upsert(tx as unknown as Sql, c, doc, null);
      await tx`insert into collection_meta (name) values (${c})`;
    });
  }

  /**
   * Conditional whole-document write.
   *
   * The insert branch is what makes `expectedRev === null` safe: an `on conflict do update`
   * that finds an existing row returns a revision above 0, and throwing rolls the transaction
   * back instead of letting a writer that thought the document was new overwrite it. An
   * expected revision above 0 takes the row lock first, so a deleted row cannot be resurrected
   * by the insert branch; the guarded update then either matches or reports a conflict.
   */
  async put<C extends Collection>(
    c: C,
    doc: CollectionMap[C],
    expectedRev: number | null,
  ): Promise<number> {
    const conn = this.connection();
    let rev = 0;
    await conn.begin(async (tx) => {
      if (expectedRev !== null) {
        const [current] = await tx.unsafe<{ rev: string }[]>(
          `select rev from ${c} where id = $1 for update`,
          [doc.id],
        );
        if (!current) throw new DocumentConflictError(c, doc.id);
      }
      const rows = await this.upsert(tx as unknown as Sql, c, doc, expectedRev);
      const stored = rows[0]?.rev;
      if (stored === undefined) throw new DocumentConflictError(c, doc.id);
      // The insert-only write found an existing row and the upsert updated it. Undo it; the
      // caller's snapshot is stale, not authoritative.
      if (expectedRev === null && Number(stored) !== 0) throw new DocumentConflictError(c, doc.id);
      rev = Number(stored);
      await tx`insert into collection_meta (name) values (${c}) on conflict do nothing`;
    });
    return rev;
  }

  async remove<C extends Collection>(c: C, id: string, expected?: VersionedDoc<CollectionMap[C]>) {
    const conn = this.connection();
    if (expected) {
      const deleted = await conn.unsafe(
        `delete from ${c} where id = $1 and rev = $2 and data = $3::jsonb returning id`,
        [id, expected.rev, conn.json(expected.doc as never)],
      );
      if (!deleted.length) throw new DocumentConflictError(c, id);
      return;
    }
    await conn.unsafe(`delete from ${c} where id = $1`, [id]);
  }

  async guardedDroneChange({ current, prerequisite, replacement }: GuardedDroneChange) {
    const id = current.doc.id;
    if (id === prerequisite.doc.id || (replacement && replacement.id !== id))
      throw new DocumentConflictError("drones", id);
    return this.connection().begin(async (tx) => {
      // Take locks in the same order for moves, undo, and deletion, even when their roles reverse.
      const rows = await tx<{ id: string; matches: boolean }[]>`
        select id, case when id = ${id}
          then rev = ${current.rev} and data = ${tx.json(current.doc as never)}::jsonb
          else rev = ${prerequisite.rev} and data = ${tx.json(prerequisite.doc as never)}::jsonb
        end as matches
        from drones where id in (${id}, ${prerequisite.doc.id}) order by id for update
      `;
      if (rows.length !== 2 || rows.some((row) => !row.matches))
        throw new DocumentConflictError("drones", id);
      if (!replacement) {
        await tx`delete from drones where id = ${id}`;
        return null;
      }
      const [saved] = await this.upsert(tx as unknown as Sql, "drones", replacement, current.rev);
      if (!saved) throw new DocumentConflictError("drones", id);
      return Number(saved.rev);
    });
  }

  /** Counts the whole archive through the hot status column (indexed, migration 003). */
  async archiveCounts(): Promise<DispatchCounts> {
    const [row] = await this.connection()<DispatchCounts[]>`
      select count(*)::int as total,
             count(*) filter (where status = 'pending')::int as pending
        from dispatches`;
    return row ?? { total: 0, pending: 0 };
  }

  async countPostsBySource(): Promise<SourcePostCount[]> {
    const rows = await this.connection()<(Omit<SourcePostCount, "lastAt"> & { lastAt: Date })[]>`
      select source_id as "sourceId", status, count(*)::int as posts,
             count(*) filter (where data->>'outcome' = 'queued')::int as queued,
             count(*) filter (
               where created_at > now() - make_interval(days => ${RECENT_POST_DAYS})
             )::int as recent,
             max(created_at) as "lastAt"
        from dispatches
       group by source_id, status`;
    return rows.map((r) => ({ ...r, lastAt: r.lastAt.toISOString() }));
  }

  async countPostsAbout(droneIds: readonly string[]): Promise<SystemPostCount[]> {
    // Containment per id, so the index on the document answers it (migration 003).
    const filedUnder = droneIds.map((id) => JSON.stringify({ droneIds: [id] }));
    return [
      ...(await this.connection()<SystemPostCount[]>`
        select source_id as "sourceId", coalesce(max(data->>'sourceName'), '') as "sourceName",
               count(*)::int as posts
          from dispatches
         where data @> any(${filedUnder}::text[]::jsonb[])
         group by source_id`),
    ];
  }

  async analysedPostsSince(since: string): Promise<AnalysedPost[]> {
    const rows = await this.connection()<
      { id: string; sourceName: string; droneIds: unknown; published: string | null; at: Date }[]
    >`
      select id, data->>'sourceName' as "sourceName", data->'droneIds' as "droneIds",
             data->>'publishedAt' as published, created_at as at
        from dispatches
       where status = 'processed' and created_at >= ${since}`;
    return rows.map((r) => ({
      id: r.id,
      sourceName: r.sourceName,
      droneIds: Array.isArray(r.droneIds) ? r.droneIds.filter((x) => typeof x === "string") : [],
      ...(r.published ? { publishedAt: r.published } : {}),
      createdAt: new Date(r.at).toISOString(),
    }));
  }

  /**
   * A candidate carries no date for when it was merged or became a system; the ledger event does.
   * Only the triage loops' events count, since what the pipeline settles while it reads a post was
   * never in the queue. A candidate whose post was read again is replaced without a trace, so what
   * came in is counted from those still stored and need not add up with what left.
   */
  async queueFlow(days: number): Promise<QueueFlowDay[]> {
    return [
      ...(await this.connection()<QueueFlowDay[]>`
        with days as (
          select ((now() at time zone 'UTC')::date - n) as day
            from generate_series(0, ${days - 1}::int) as n
        ), settled as (
          select distinct (e.at at time zone 'UTC')::date as day, e.action, c.id
            from autonomy_events e
           cross join lateral jsonb_array_elements_text(
             case when jsonb_typeof(e.after->'candidateIds') = 'array'
                  then e.after->'candidateIds'
                  else jsonb_build_array(e.before->>'candidateId') end) as c(id)
           where e.action in ('candidate_auto_merged', 'candidate_auto_promoted')
             and e.actor like 'triage:%'
             and e.at >= (select min(day) from days)::timestamp at time zone 'UTC'
             and c.id is not null
        ), entered as (
          select (c.created_at at time zone 'UTC')::date as day, count(*)::int as n,
                 count(*) filter (
                   where p.created_at < c.created_at - interval '1 day')::int as again
            from candidates c
            left join dispatches p on p.id = c.data->>'dispatchId'
           where c.created_at >= (select min(day) from days)::timestamp at time zone 'UTC'
             and (c.status = 'pending'
               or c.data ? 'agedOut'
               or c.data->'quality'->>'decision' = 'queued'
               or c.id in (select id from settled))
           group by 1
        ), aside as materialized (
          select ((data->'agedOut'->>'at')::timestamptz at time zone 'UTC')::date as day,
                 count(*)::int as n
            from candidates
           where status = 'discarded' and data ? 'agedOut'
             -- ISO times in UTC sort as text, which is what the index of migration 053 holds.
             and data->'agedOut'->>'at' >= (select to_char(min(day), 'YYYY-MM-DD') from days)
           group by 1
        )
        select to_char(d.day, 'YYYY-MM-DD') as day,
               coalesce((select n from entered where day = d.day), 0) as entered,
               coalesce((select again from entered where day = d.day), 0) as "readAgain",
               (select count(*)::int from settled s
                 where s.day = d.day and s.action = 'candidate_auto_merged') as merged,
               (select count(*)::int from settled s
                 where s.day = d.day and s.action = 'candidate_auto_promoted') as promoted,
               coalesce((select n from aside where day = d.day), 0) as "setAside"
          from days d
         order by d.day`),
    ];
  }

  async queueVersions(also: readonly string[]): Promise<DocumentVersion[]> {
    return [
      ...(await this.connection().unsafe<DocumentVersion[]>(
        `select id, ${VERSION} from candidates
          where status = 'pending' or id = any($1::text[])
          order by ${ORDER.candidates.by}`,
        [[...also]],
      )),
    ];
  }

  /** Each document is opened once (`jsonb_to_record`): a `->` per field took five times as long. */
  async discardedCandidates(): Promise<QueuedCandidate[]> {
    const rows = await this.connection()<{ c: QueuedCandidate }[]>`
      select jsonb_strip_nulls(jsonb_build_object(
               'id', c.id, 'status', c.status, 'source', d.source, 'resolvedBy', d."resolvedBy",
               'agedOut', d."agedOut", 'restoredAt', d."restoredAt", 'dispatchId', d."dispatchId",
               'publishedAt', d."publishedAt", 'refusedEntryId', d."refusedEntryId",
               'extraction', jsonb_build_object(
                 'name', e.name, 'matchId', e."matchId", 'confidence', e.confidence,
                 'metadata', case when e.metadata ? 'engine'
                                  then jsonb_build_object('engine', e.metadata->'engine') end))) as c
        from candidates c
       cross join lateral jsonb_to_record(c.data) as d(
         source text, "resolvedBy" text, "agedOut" jsonb, "restoredAt" text, "dispatchId" text,
         "publishedAt" text, "refusedEntryId" text, extraction jsonb)
       cross join lateral jsonb_to_record(d.extraction) as e(
         name text, "matchId" text, confidence float8, metadata jsonb)
       where c.status = 'discarded' and (e.name <> '' or d."agedOut" is not null)
       order by c.created_at desc, c.id`;
    return rows.map((r) => r.c);
  }

  async countReadings(at: ReadingThresholds): Promise<ReadingCounts> {
    const [row] = await this.connection()<ReadingCounts[]>`
      with readings as (
        select (data->'extraction'->>'confidence')::float8 as score,
               nullif(data->'extraction'->>'matchId', '') is not null as matched,
               nullif(btrim(data->'extraction'->>'name'), '') is not null as named
          from candidates
         where data->'extraction'->>'confidence' is not null)
      select count(*)::int as total,
             count(*) filter (where score < ${at.discard})::int as discarded,
             count(*) filter (where score < ${at.escalate})::int as escalated,
             count(*) filter (where matched)::int as matched,
             count(*) filter (where matched and score >= ${at.merge})::int as merged,
             count(*) filter (where not matched and named)::int as unmatched,
             count(*) filter (where not matched and named and score >= ${at.promote})::int as promoted
        from readings`;
    return row!;
  }

  async postTimes(ids: string[]): Promise<PostTimes[]> {
    if (!ids.length) return [];
    return [
      ...(await this.connection()<PostTimes[]>`
        select id, data->>'publishedAt' as "publishedAt", data->>'createdAt' as "createdAt"
          from dispatches
         where id = any(${ids}::text[])`),
    ];
  }

  private async upsert<C extends Collection>(
    db: Sql,
    c: C,
    doc: CollectionMap[C],
    expectedRev: number | null,
  ): Promise<{ rev: string | number }[]> {
    let document = doc;
    if (c === "dispatches") {
      const d = doc as CollectionMap["dispatches"];
      const { capture: _clientCapture, ...dispatch } = d;
      const capture = scheduledCaptureFor(d);
      document = (capture ? { ...dispatch, capture } : dispatch) as CollectionMap[C];
    }
    const data = db.json(sanitizeJson(document as never));
    if (c === "drones") {
      const d = doc as CollectionMap["drones"];
      const guard = expectedRev === null ? db`where true` : db`where drones.rev = ${expectedRev}`;
      return (await db`insert into drones (id, name, domain, origin, data, updated_at)
        values (${d.id}, ${sanitizeText(d.name)}, ${sanitizeText(d.domain)}, ${sanitizeText(d.origin)}, ${data}, now())
        on conflict (id) do update set name = excluded.name, domain = excluded.domain,
          origin = excluded.origin, data = excluded.data, updated_at = now(),
          rev = drones.rev + 1 ${guard} returning rev`) as unknown as {
        rev: string | number;
      }[];
    } else if (c === "candidates") {
      const d = doc as CollectionMap["candidates"];
      const guard =
        expectedRev === null ? db`where true` : db`where candidates.rev = ${expectedRev}`;
      return (await db`insert into candidates (id, status, tier, created_at, data)
        values (${d.id}, ${d.status}, ${d.tier}, ${d.createdAt}, ${data})
        on conflict (id) do update set status = excluded.status, tier = excluded.tier,
          data = excluded.data, rev = candidates.rev + 1 ${guard} returning rev`) as unknown as {
        rev: string | number;
      }[];
    } else if (c === "dispatches") {
      const d = doc as CollectionMap["dispatches"];
      // The lease columns are deliberately not written here. A `put` carries only document
      // data, and the caller may be holding a stale cached copy - letting it stamp lease_until
      // would either extend a dead worker's lease or clear a live one. Only claim/release
      // touch them, which is what keeps claiming exclusive.
      //
      // content_hash is mirrored because dedupe reads it (it is produced by collectSource, so a
      // document that has never been re-collected simply keeps whatever it was written with).
      // Capture is insert-only. Even a queued write with a newly reloaded revision cannot
      // enroll an existing row or replace the capture of another collector that won the insert.
      const guard =
        expectedRev === null ? db`where true` : db`where dispatches.rev = ${expectedRev}`;
      return (await db`insert into dispatches (id, source_id, status, created_at, processed_at, content_hash, data)
        values (${d.id}, ${d.sourceId}, ${d.status}, ${d.createdAt}, ${d.processedAt ?? null}, ${d.contentHash ?? null}, ${data})
        on conflict (id) do update set status = excluded.status, processed_at = excluded.processed_at,
          content_hash = excluded.content_hash,
          data = case when dispatches.data ? 'capture'
            then jsonb_set(excluded.data, '{capture}', dispatches.data->'capture')
            else excluded.data - 'capture' end,
          rev = dispatches.rev + 1 ${guard} returning rev`) as unknown as {
        rev: string | number;
      }[];
    } else if (c === "procurements") {
      const d = doc as CollectionMap["procurements"];
      const guard =
        expectedRev === null ? db`where true` : db`where procurements.rev = ${expectedRev}`;
      return (await db`insert into procurements (id, company, country, amount, currency, program, product, customer, announced_at, source, source_url, notes, created_at, data)
        values (${d.id}, ${sanitizeText(d.company)}, ${sanitizeText(d.country ?? "")}, ${d.amount ?? null}, ${d.currency ?? null}, ${d.program ?? null}, ${d.product ?? null}, ${d.customer ?? null}, ${d.announcedAt ?? null}, ${d.source}, ${d.sourceUrl ?? null}, ${d.notes ?? null}, ${d.createdAt}, ${data})
        on conflict (id) do update set company = excluded.company, country = excluded.country,
          amount = excluded.amount, currency = excluded.currency, program = excluded.program,
          product = excluded.product, customer = excluded.customer,
          announced_at = excluded.announced_at, source = excluded.source,
          source_url = excluded.source_url, notes = excluded.notes, data = excluded.data,
          rev = procurements.rev + 1 ${guard} returning rev`) as unknown as {
        rev: string | number;
      }[];
    } else if (c === "taxonomies") {
      const d = doc as CollectionMap["taxonomies"];
      const guard =
        expectedRev === null ? db`where true` : db`where taxonomies.rev = ${expectedRev}`;
      return (await db`insert into taxonomies (id, taxonomy, canonical_id, label, parent_id, data, updated_at)
        values (${d.id}, ${d.taxonomy}, ${sanitizeText(d.canonicalId)}, ${sanitizeText(d.label)}, ${d.parentId ?? null}, ${data}, now())
        on conflict (id) do update set taxonomy = excluded.taxonomy,
          canonical_id = excluded.canonical_id, label = excluded.label,
          parent_id = excluded.parent_id, data = excluded.data, updated_at = now(),
          rev = taxonomies.rev + 1 ${guard} returning rev`) as unknown as {
        rev: string | number;
      }[];
    } else if (c === "taxonomy_candidates") {
      const d = doc as CollectionMap["taxonomy_candidates"];
      const guard =
        expectedRev === null ? db`where true` : db`where taxonomy_candidates.rev = ${expectedRev}`;
      return (await db`insert into taxonomy_candidates (id, taxonomy, raw_term, status, occurrences, first_seen, last_seen, data)
        values (${d.id}, ${d.taxonomy}, ${sanitizeText(d.rawTerm)}, ${d.status}, ${d.occurrences}, ${d.firstSeen}, ${d.lastSeen}, ${data})
        on conflict (id) do update set status = excluded.status,
          occurrences = excluded.occurrences, last_seen = excluded.last_seen, data = excluded.data,
          rev = taxonomy_candidates.rev + 1 ${guard} returning rev`) as unknown as {
        rev: string | number;
      }[];
    } else if (c === "sources") {
      const d = doc as CollectionMap["sources"];
      const guard = expectedRev === null ? db`where true` : db`where sources.rev = ${expectedRev}`;
      return (await db`insert into sources (id, platform, handle, data)
        values (${d.id}, ${sanitizeText(d.platform)}, ${sanitizeText(d.handle)}, ${data})
        on conflict (id) do update set platform = excluded.platform, handle = excluded.handle,
          data = excluded.data, rev = sources.rev + 1 ${guard} returning rev`) as unknown as {
        rev: string | number;
      }[];
    } else {
      const _exhaustive: never = c;
      throw new Error(`No column layout for ${String(_exhaustive)}`);
    }
  }
}
