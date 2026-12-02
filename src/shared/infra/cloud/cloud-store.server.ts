import type {
  Collection,
  CollectionMap,
  DispatchCounts,
  DocumentStore,
  StorePage,
  StorePageOptions,
  VersionedDoc,
} from "@/shared/contracts/store";
import { storageEnv } from "@/shared/infra/config.server";
import { DocumentConflictError } from "@/shared/contracts/store";

/** True when the server has Lovable Cloud credentials. */
export function cloudConfigured() {
  const env = storageEnv();
  return !!env.supabaseUrl && !!env.supabaseServiceRoleKey;
}

async function client() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // Tables are generic document tables; the typed client adds nothing here.
  return supabaseAdmin as unknown as {
    from(t: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
    rpc(f: string, a: Record<string, unknown>): any; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
}

const ORDER: Record<Collection, { col: string; asc: boolean; cap?: number }> = {
  drones: { col: "name", asc: true },
  candidates: { col: "created_at", asc: false },
  sources: { col: "position", asc: false },
  dispatches: { col: "created_at", asc: false, cap: 3000 },
  procurements: { col: "created_at", asc: false },
  taxonomies: { col: "taxonomy", asc: true },
  taxonomy_candidates: { col: "last_seen", asc: false },
};

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

/** Hot columns mirrored from the document, same layout as /migrations. */
function row<C extends Collection>(c: C, doc: CollectionMap[C]): Record<string, unknown> {
  switch (c) {
    case "drones": {
      const d = doc as CollectionMap["drones"];
      return {
        id: d.id,
        name: d.name,
        domain: d.domain,
        origin: d.origin,
        data: doc,
        updated_at: new Date().toISOString(),
      };
    }
    case "candidates": {
      const d = doc as CollectionMap["candidates"];
      return { id: d.id, status: d.status, tier: d.tier, created_at: d.createdAt, data: doc };
    }
    case "dispatches": {
      const d = doc as CollectionMap["dispatches"];
      // Lease columns deliberately omitted - only claim/release touch them.
      // content_hash is mirrored for the same reason as source_id/status: dedupe reads it.
      return {
        id: d.id,
        source_id: d.sourceId,
        status: d.status,
        created_at: d.createdAt,
        processed_at: d.processedAt ?? null,
        content_hash: d.contentHash ?? null,
        data: doc,
      };
    }
    case "procurements": {
      const d = doc as CollectionMap["procurements"];
      return {
        id: d.id,
        company: d.company,
        country: d.country ?? "",
        amount: d.amount ?? null,
        currency: d.currency ?? null,
        program: d.program ?? null,
        product: d.product ?? null,
        customer: d.customer ?? null,
        announced_at: d.announcedAt ?? null,
        source: d.source,
        source_url: d.sourceUrl ?? null,
        notes: d.notes ?? null,
        created_at: d.createdAt,
        data: doc,
      };
    }
    case "taxonomies": {
      const d = doc as CollectionMap["taxonomies"];
      return {
        id: d.id,
        taxonomy: d.taxonomy,
        canonical_id: d.canonicalId,
        label: d.label,
        parent_id: d.parentId ?? null,
        data: doc,
        updated_at: new Date().toISOString(),
      };
    }
    case "taxonomy_candidates": {
      const d = doc as CollectionMap["taxonomy_candidates"];
      return {
        id: d.id,
        taxonomy: d.taxonomy,
        raw_term: d.rawTerm,
        status: d.status,
        occurrences: d.occurrences,
        first_seen: d.firstSeen,
        last_seen: d.lastSeen,
        data: doc,
      };
    }
    case "sources": {
      const d = doc as CollectionMap["sources"];
      return { id: d.id, platform: d.platform, handle: d.handle, data: doc };
    }
    default: {
      const _exhaustive: never = c;
      throw new Error(`No column layout for ${String(_exhaustive)}`);
    }
  }
}

/** Lovable Cloud implementation of the DocumentStore contract (server-only). */
export class CloudStore implements DocumentStore {
  async load<C extends Collection>(c: C): Promise<VersionedDoc<CollectionMap[C]>[] | null> {
    const db = await client();
    const o = ORDER[c];
    let q = db
      .from(c)
      .select("data")
      .order(o.col, { ascending: o.asc })
      // A total order keeps paged reads from repeating or skipping rows on ties.
      .order("id", { ascending: true });
    if (o.cap) q = q.limit(o.cap);
    const rows = check<{ data: CollectionMap[C] }[]>(await q);
    if (rows.length === 0) {
      const meta = check<unknown[]>(await db.from("collection_meta").select("name").eq("name", c));
      if (!meta.length) return null;
    }
    // The managed Cloud schema has no revision column yet, so every stored document is
    // reported at revision 0. PostgreSQL is the backend that enforces compare-and-swap;
    // this one keeps the pre-existing last-write-wins behaviour rather than pretending to
    // have a revision it cannot check.
    return rows.map((r) => ({ doc: r.data, rev: 0 }));
  }

  async loadByIds<C extends Collection>(
    c: C,
    ids: string[],
  ): Promise<VersionedDoc<CollectionMap[C]>[]> {
    if (!ids.length) return [];
    const db = await client();
    const found: VersionedDoc<CollectionMap[C]>[] = [];
    // Chunked: the ids travel in the request URL, which has a length ceiling.
    for (let i = 0; i < ids.length; i += 100) {
      const rows = check<{ data: CollectionMap[C] }[]>(
        await db
          .from(c)
          .select("data")
          .in("id", ids.slice(i, i + 100)),
      );
      for (const r of rows) found.push({ doc: r.data, rev: 0 });
    }
    return found;
  }

  async loadPage<C extends Collection>(
    c: C,
    opts: StorePageOptions,
  ): Promise<StorePage<CollectionMap[C]> | null> {
    const db = await client();
    const o = ORDER[c];
    const offset = Math.max(0, Math.floor(opts.offset));
    const limit = Math.max(1, Math.floor(opts.limit));
    if (o.cap !== undefined && offset >= o.cap) return { items: [], hasMore: false };
    // Supabase's range is inclusive; end one past `limit` to learn whether another page exists.
    const end =
      o.cap === undefined ? offset + limit : Math.min(offset + limit, Math.max(offset, o.cap - 1));
    const rows = check<{ data: CollectionMap[C] }[]>(
      await db
        .from(c)
        .select("data")
        .order(o.col, { ascending: o.asc })
        .order("id", { ascending: true })
        .range(offset, end),
    );
    if (rows.length === 0 && offset === 0) {
      const meta = check<unknown[]>(await db.from("collection_meta").select("name").eq("name", c));
      if (!meta.length) return null;
    }
    return {
      items: rows.slice(0, limit).map((r) => ({ doc: r.data, rev: 0 })),
      hasMore: rows.length > limit,
    };
  }

  async seed<C extends Collection>(c: C, items: CollectionMap[C][]) {
    const db = await client();
    // Claim the seed slot first; a concurrent seeder loses the insert and stops.
    const r = await db.from("collection_meta").insert({ name: c });
    if (r.error) return;
    const rows = [...items].reverse().map((d) => row(c, d));
    for (let i = 0; i < rows.length; i += 200)
      check(await db.from(c).upsert(rows.slice(i, i + 200)));
  }

  async put<C extends Collection>(
    c: C,
    doc: CollectionMap[C],
    _expectedRev: number | null,
    expectedDoc?: CollectionMap[C] | null,
  ): Promise<number> {
    const db = await client();
    if (expectedDoc === null) {
      const inserted = await db.from(c).insert(row(c, doc)).select("id");
      if (inserted.error?.code === "23505") throw new DocumentConflictError(c, doc.id);
      check(inserted);
      await db.from("collection_meta").upsert({ name: c }, { ignoreDuplicates: true });
      return 0;
    }
    if (expectedDoc) {
      // Cloud documents have no revision counter. Compare the stored JSON in the same request.
      const updated = check<unknown[]>(
        await db
          .from(c)
          .update(row(c, doc))
          .eq("id", doc.id)
          .eq("data", JSON.stringify(expectedDoc))
          .select("id"),
      );
      if (!updated.length) throw new DocumentConflictError(c, doc.id);
      return 0;
    }
    check(await db.from(c).upsert(row(c, doc)));
    await db.from("collection_meta").upsert({ name: c }, { ignoreDuplicates: true });
    return 0;
  }

  async remove<C extends Collection>(c: C, id: string, expected?: VersionedDoc<CollectionMap[C]>) {
    const query = (await client()).from(c).delete().eq("id", id);
    if (expected) {
      const deleted = check<unknown[]>(
        await query.eq("data", JSON.stringify(expected.doc)).select("id"),
      );
      if (!deleted.length) throw new DocumentConflictError(c, id);
      return;
    }
    check(await query);
  }

  /** A service-role head count on the mirrored status column: the count rides on the response. */
  async archiveCounts(): Promise<DispatchCounts> {
    const db = await client();
    const count = async (status: string | null) => {
      let q = db.from("dispatches").select("id", { count: "exact", head: true });
      if (status) q = q.eq("status", status);
      const { count: n, error } = (await q) as {
        count: number | null;
        error: { message: string } | null;
      };
      if (error) throw new Error(error.message);
      return n ?? 0;
    };
    return { total: await count(null), pending: await count("pending") };
  }

  async claim(c: Collection, opts: { limit: number; leaseMs: number; owner: string }) {
    if (c !== "dispatches") return null;
    const r = await (
      await client()
    ).rpc("claim_dispatches", {
      p_limit: opts.limit,
      p_lease_ms: opts.leaseMs,
      p_owner: opts.owner,
    });
    if (r.error) return null;
    return (r.data as (string | { claim_dispatches: string })[]).map((x) =>
      typeof x === "string" ? x : x.claim_dispatches,
    );
  }

  async release(c: Collection, ids: string[], owner: string) {
    if (c !== "dispatches" || !ids.length) return;
    await (await client()).rpc("release_dispatches", { p_ids: ids, p_owner: owner });
  }
}
