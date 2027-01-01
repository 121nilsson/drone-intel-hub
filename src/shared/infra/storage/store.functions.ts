import { createServerFn } from "@tanstack/react-start";
import type { ProviderEnvConfig } from "@/shared/contracts/ai";
import {
  COLLECTIONS,
  MAX_LINK_POSTS,
  DocumentConflictError,
  PermanentStoreError,
  canLease,
  type AnalysedPost,
  type Collection,
  type GuardedDroneChange,
  type QueueFlowDay,
  type ReadingCounts,
  type SourcePostCount,
  type SystemPostCount,
  type StoreCursor,
} from "@/shared/contracts/store";
import { postedAt } from "@/entities/dispatch/post-time";
import { settledFacts } from "@/entities/drone/settled-facts";
import type { Drone } from "@/entities/drone/types";
import { briefWriter } from "@/shared/infra/dossier-brief";
import { MAX_LEASE_MS } from "@/shared/infra/ingest/auto-ingest";
import { DEFAULT_SETTINGS } from "@/shared/infra/settings-defaults";

const checkCollection = (c: unknown): Collection => {
  if (!COLLECTIONS.includes(c as Collection)) throw new Error("Invalid collection");
  return c as Collection;
};
/**
 * The most one stored document may weigh when a browser sends it. It stops a runaway or hostile
 * write and is not a budget for the catalogue: the server's own loops write without it, so an entry
 * they have grown past the limit can be read in the browser and never saved from it. Keep it far
 * above the largest entry (geran, 0.56 million characters on 2026-12-24).
 */
export const MAX_DOCUMENT_CHARS = 4_000_000;

const checkDoc = (d: unknown) => {
  if (!d || typeof d !== "object" || typeof (d as { id?: unknown }).id !== "string")
    throw new Error("Invalid document");
  const size = JSON.stringify(d).length;
  if (size > MAX_DOCUMENT_CHARS)
    throw new Error(`Document too large: ${size} characters, the limit is ${MAX_DOCUMENT_CHARS}`);
  // A catalogue entry built by a reader from a merge group (Drone.viewOf) is never a stored document.
  if ("viewOf" in d) throw new Error("A merge-group view cannot be stored");
  return d as { id: string };
};
/** `null` is the insert-only case; a number is the revision the caller read. */
const checkRev = (r: unknown): number | null => {
  if (r === null) return null;
  const n = Number(r);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Invalid revision");
  return n;
};

/** The document store of the configured backend (selection lives in backend.server.ts). */
async function store() {
  const { createBackend } = await import("./backend.server");
  return createBackend().documents();
}

/** Storage backend plus non-secret inference settings for the Settings UI. */
export const getStoreStatus = createServerFn({ method: "POST" }).handler(async () => {
  const { createBackend } = await import("./backend.server");
  const backend = createBackend();
  // `postgres` keeps its wire name: it means "a server storage backend is configured".
  const postgres = backend.serverStorage;

  // The provider settings are optional and live in a different system from the catalog. A
  // failure to read them must not make the client think there is no server storage and switch to
  // a browser catalog - that is precisely the silent fork this status call exists to prevent.
  let provider: ProviderEnvConfig | null = null;
  let providerError: string | null = null;
  try {
    const { readProviderEnvConfig } = await import("../provider-env.server");
    provider = await readProviderEnvConfig();
  } catch (e) {
    providerError = e instanceof Error ? e.message : String(e);
    console.error("[store] provider settings unavailable", e);
  }

  // Lovable Cloud is last-write-wins (see docs/architecture.md), so a client must not run unattended
  // bulk writes against it on the assumption that conflicts are caught.
  const revisions = backend.capabilities.revisions;

  // The hourly job that writes dossier briefs runs where SQL does and while its switch is on.
  const { autonomySwitchEnabled } = await import("../autonomy/switches.server");
  const briefs = briefWriter(autonomySwitchEnabled("brief_refresh"), backend.capabilities.sql);

  return { postgres, revisions, provider, providerError, briefs };
});

/**
 * One bounded slice of a collection.
 *
 * The whole candidates collection is already over the server-function output ceiling, and the
 * dispatches cap can grow past it too. Returning the catalog as one string made a large catalog
 * look like a broken storage backend. The byte budget keeps the serialized string (including
 * JSON escaping) well below the transport limit; the doc limit bounds the database read.
 */
const LOAD_PAGE_DOCS = 200;
const LOAD_PAGE_BYTES = 4 * 1024 * 1024;

/** The first documents that fit one answer, at least one, each written once for its size and the answer. */
function fitting(docs: readonly unknown[]): string[] {
  const items: string[] = [];
  let bytes = 0;
  for (const item of docs) {
    const text = JSON.stringify(item);
    if (items.length && bytes + text.length + 1 > LOAD_PAGE_BYTES) break;
    items.push(text);
    bytes += text.length + 1;
  }
  return items;
}

export const storeLoadPage = createServerFn({ method: "POST" })
  .validator((d: { c: Collection; offset?: unknown; after?: StoreCursor }) => {
    const offset = Number(d?.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid offset");
    const c = checkCollection(d?.c);
    const after = d.after;
    if (
      after !== undefined &&
      (!after ||
        !offset ||
        (c !== "dispatches" && c !== "candidates") ||
        typeof after.id !== "string" ||
        typeof after.createdAt !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(after.createdAt) ||
        !Number.isFinite(Date.parse(after.createdAt)))
    )
      throw new Error("Invalid page cursor");
    return { c, offset, after };
  })
  .handler(async ({ data }) => {
    const s = await store();
    const page = await s.loadPage(data.c, {
      offset: data.offset,
      limit: LOAD_PAGE_DOCS,
      ...(data.after && { after: data.after }),
    });
    if (!page) return JSON.stringify({ initialized: false, items: [], hasMore: false });
    const items = fitting(page.items);
    const rest = JSON.stringify({
      initialized: true,
      hasMore: page.hasMore || items.length < page.items.length,
      next: page.cursors?.[items.length - 1],
    });
    return `{"items":[${items.join(",")}],${rest.slice(1)}`;
  });

/**
 * The id and version of every document `storeLoadPage` would hand out, so a tab that holds the
 * collection reads only what changed. In one answer: 28,000 candidates are 1.5 MB, and a list cut
 * into pages could miss a document that moved between two of them.
 */
export const storeLoadVersions = createServerFn({ method: "POST" })
  .validator((d: { c: Collection }) => ({ c: checkCollection(d?.c) }))
  .handler(async ({ data }) => {
    const s = await store();
    if (!s.loadVersions) throw new Error("This storage does not version its documents");
    const rows = await s.loadVersions(data.c);
    return JSON.stringify(rows && rows.map((r) => [r.id, r.version]));
  });

/**
 * The stored documents among `ids`, up to the size of one page. `rest` holds the ids that did not
 * fit, for the caller to ask for again. An id that is no longer stored is in neither.
 */
export const storeLoadDocuments = createServerFn({ method: "POST" })
  .validator((d: { c: Collection; ids: string[] }) => {
    const ids = d?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > LOAD_PAGE_DOCS)
      throw new Error("Invalid ids");
    if (ids.some((id) => typeof id !== "string" || !id || id.length > 2000))
      throw new Error("Invalid ids");
    return { c: checkCollection(d.c), ids };
  })
  .handler(async ({ data }) => {
    const found = await (await store()).loadByIds(data.c, data.ids);
    const items = fitting(found);
    return `{"items":[${items.join(",")}],"rest":${JSON.stringify(
      found.slice(items.length).map((entry) => entry.doc.id),
    )}}`;
  });

/** More than a tab gathers in a day at the queue. */
const MAX_SETTLED_HELD = 2000;

/**
 * The id and version of every pending candidate, and of the ones in `also`: what a tab on the Queue
 * page holds that has left the queue. Documents are then read by id (`storeLoadDocuments`).
 */
export const storeQueueVersions = createServerFn({ method: "POST" })
  .validator((d: { also: string[] }) => {
    const also = d?.also;
    if (!Array.isArray(also) || also.length > MAX_SETTLED_HELD) throw new Error("Invalid ids");
    if (also.some((id) => typeof id !== "string" || !id || id.length > 2000))
      throw new Error("Invalid ids");
    return { also };
  })
  .handler(async ({ data }) => {
    const s = await store();
    if (!s.queueVersions) throw new Error("This storage does not version its documents");
    return JSON.stringify((await s.queueVersions(data.also)).map((r) => [r.id, r.version]));
  });

/** What the settled candidates add up to for the Queue page, instead of the candidates. */
export const storeSettledFacts = createServerFn({ method: "POST" }).handler(async () => {
  const s = await store();
  if (!s.discardedCandidates) throw new Error("This storage cannot sum up its candidates");
  return JSON.stringify(settledFacts(await s.discardedCandidates()));
});

export const storeSeed = createServerFn({ method: "POST" })
  .validator((d: { c: Collection; items: unknown[] }) => {
    if (!Array.isArray(d?.items)) throw new Error("Invalid items");
    return { c: checkCollection(d.c), items: d.items.map(checkDoc) };
  })
  .handler(async ({ data }) => {
    await (await store()).seed(data.c, data.items as never);
    return { ok: true };
  });

export const storePut = createServerFn({ method: "POST" })
  .validator((d: { c: Collection; doc: unknown; expectedRev: unknown; expectedDoc?: unknown }) => {
    const doc = checkDoc(d?.doc);
    const expectedDoc =
      d.expectedDoc == null ? (d.expectedDoc as null | undefined) : checkDoc(d.expectedDoc);
    if (expectedDoc && expectedDoc.id !== doc.id) throw new Error("Invalid expected document");
    return { c: checkCollection(d.c), doc, expectedRev: checkRev(d.expectedRev), expectedDoc };
  })
  .handler(async ({ data }): Promise<{ ok: true; rev: number } | { ok: false }> => {
    try {
      const rev = await (
        await store()
      ).put(data.c, data.doc as never, data.expectedRev, data.expectedDoc as never);
      return { ok: true, rev };
    } catch (e) {
      // A stale revision is an expected outcome, not a server fault: the caller reloads and
      // reapplies. Anything else is a real storage failure and must surface as one.
      if (e instanceof DocumentConflictError) return { ok: false };
      throw e;
    }
  });

export const storeRemove = createServerFn({ method: "POST" })
  .validator((d: { c: Collection; id: string; expected?: { rev: number; doc: unknown } }) => {
    if (typeof d?.id !== "string") throw new Error("Invalid id");
    const c = checkCollection(d.c);
    if (d.expected === undefined) return { c, id: d.id };
    const doc = checkDoc(d.expected.doc);
    const rev = checkRev(d.expected.rev);
    if (doc.id !== d.id || rev === null) throw new Error("Invalid expected document");
    return { c, id: d.id, expected: { doc, rev } };
  })
  .handler(async ({ data }) => {
    try {
      await (await store()).remove(data.c, data.id, data.expected as never);
      return { ok: true };
    } catch (e) {
      if (e instanceof DocumentConflictError) return { ok: false };
      throw e;
    }
  });

export const storeLoadDocument = createServerFn({ method: "POST" })
  .validator((d: { c: Collection; id: string }) => {
    if (typeof d?.id !== "string" || !d.id.length) throw new Error("Invalid id");
    return { c: checkCollection(d.c), id: d.id };
  })
  .handler(async ({ data }) => {
    const [item] = await (await store()).loadByIds(data.c, [data.id]);
    return JSON.stringify(item ?? null);
  });

export const storeGuardedDroneChange = createServerFn({ method: "POST" })
  .validator((change: GuardedDroneChange): GuardedDroneChange => {
    const snapshot = (row: GuardedDroneChange["current"]) => {
      const doc = checkDoc(row?.doc) as Drone;
      const rev = checkRev(row?.rev);
      if (rev === null) throw new Error("Invalid revision");
      return { doc, rev };
    };
    const current = snapshot(change.current);
    const prerequisite = snapshot(change.prerequisite);
    const replacement =
      change.replacement === null ? null : (checkDoc(change.replacement) as Drone);
    if (
      current.doc.id === prerequisite.doc.id ||
      (replacement && replacement.id !== current.doc.id)
    )
      throw new Error("Invalid guarded catalog change");
    return { current, prerequisite, replacement };
  })
  .handler(async ({ data }) => {
    const backend = await store();
    if (!backend.guardedDroneChange) return { ok: false, unsupported: true } as const;
    try {
      return { ok: true, rev: await backend.guardedDroneChange(data) } as const;
    } catch (error) {
      if (error instanceof DocumentConflictError) return { ok: false, unsupported: false } as const;
      if (error instanceof PermanentStoreError) return { ok: false, unsupported: true } as const;
      throw error;
    }
  });

/**
 * Archive-truth counters for the intel feed header. The dispatches load cap is a browser-cache
 * bound, not a count, and the page cannot see past it - the header otherwise shows "3000 of 3000"
 * forever on an archive that grows by hundreds a day. Null when no server backend is configured,
 * so the caller keeps its loaded-window numbers (exact whenever the archive fits the cap).
 */
export const fetchDispatchCounts = createServerFn({ method: "POST" }).handler(async () => {
  const { createBackend } = await import("./backend.server");
  return createBackend().archiveCounts();
});

/** Posts per source over the whole archive; null when the storage cannot count them. */
export const fetchPostsBySource = createServerFn({ method: "POST" }).handler(
  async (): Promise<SourcePostCount[] | null> => {
    const { createBackend } = await import("./backend.server");
    const backend = createBackend();
    if (!backend.serverStorage) return null;
    const s = await backend.documents();
    return s.countPostsBySource ? s.countPostsBySource() : null;
  },
);

/** A merge group is a handful of entries. */
const MAX_GROUP = 100;

/** Posts per source filed under a system, over the whole archive; null when it cannot be counted. */
export const fetchPostsAbout = createServerFn({ method: "POST" })
  .validator((d: { ids: string[] }) => {
    const ids = d?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_GROUP)
      throw new Error("Invalid ids");
    if (ids.some((id) => typeof id !== "string" || !id || id.length > 200))
      throw new Error("Invalid ids");
    return { ids };
  })
  .handler(async ({ data }): Promise<SystemPostCount[] | null> => {
    const { createBackend } = await import("./backend.server");
    const backend = createBackend();
    if (!backend.serverStorage) return null;
    const s = await backend.documents();
    return s.countPostsAbout ? s.countPostsAbout(data.ids) : null;
  });

/** A post behind a link, as far as a reader needs it to check a quote. */
export interface LinkPost {
  id: string;
  source: string;
  url: string;
  /** Empty when the post was kept without it. */
  text: string;
  /** What a model read in its images: a quote can come from there. */
  imageText?: string;
  publishedAt?: string;
  contentHash?: string;
}

/** Posts by id, those that are still stored; null when no server storage holds the archive. */
export const fetchLinkPosts = createServerFn({ method: "POST" })
  .validator((d: { ids: string[] }) => {
    const ids = d?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_LINK_POSTS)
      throw new Error("Invalid ids");
    if (ids.some((id) => typeof id !== "string" || !id || id.length > 500))
      throw new Error("Invalid ids");
    return { ids: [...new Set(ids)] };
  })
  .handler(async ({ data }): Promise<LinkPost[] | null> => {
    const { createBackend } = await import("./backend.server");
    const backend = createBackend();
    if (!backend.serverStorage) return null;
    const rows = await (await backend.documents()).loadByIds("dispatches", data.ids);
    return rows.map(({ doc }) => ({
      id: doc.id,
      source: doc.sourceName,
      url: doc.url,
      text: doc.text,
      ...(doc.imageText?.length ? { imageText: doc.imageText.map((i) => i.text).join("\n") } : {}),
      ...(doc.publishedAt ? { publishedAt: doc.publishedAt } : {}),
      ...(doc.contentHash ? { contentHash: doc.contentHash } : {}),
    }));
  });

/** The furthest back a page may read past posts or the queue's days. */
const MAX_DAYS_BACK = 31;

/**
 * Analysed posts collected since a time, for a week older than the posts the browser holds. Null
 * when the storage cannot read them, so the page leaves the comparison out.
 */
export const fetchAnalysedPosts = createServerFn({ method: "POST" })
  .validator((d: { since: string }) => {
    const at = Date.parse(String(d?.since));
    if (!Number.isFinite(at) || at < Date.now() - MAX_DAYS_BACK * 86_400_000)
      throw new Error("Invalid time");
    return { since: new Date(at).toISOString() };
  })
  .handler(async ({ data }): Promise<AnalysedPost[] | null> => {
    const { createBackend } = await import("./backend.server");
    const backend = createBackend();
    if (!backend.serverStorage) return null;
    const s = await backend.documents();
    return s.analysedPostsSince ? s.analysedPostsSince(data.since) : null;
  });

/** What entered and left the intake queue per day; null when the storage has no ledger to date it. */
export const fetchQueueFlow = createServerFn({ method: "POST" })
  .validator((d: { days: number }) => {
    const days = Math.floor(Number(d?.days));
    if (!(days >= 1 && days <= MAX_DAYS_BACK)) throw new Error("Invalid days");
    return { days };
  })
  .handler(async ({ data }): Promise<QueueFlowDay[] | null> => {
    const { createBackend } = await import("./backend.server");
    const backend = createBackend();
    if (!backend.serverStorage) return null;
    const s = await backend.documents();
    return s.queueFlow ? s.queueFlow(data.days) : null;
  });

/**
 * Where the stored readings land against the thresholds the server routes by; null when the storage
 * cannot count them. The thresholds are read here, so the counts are about what is in force.
 */
export const fetchReadingCounts = createServerFn({ method: "POST" }).handler(
  async (): Promise<ReadingCounts | null> => {
    const { createBackend } = await import("./backend.server");
    const backend = createBackend();
    if (!backend.serverStorage) return null;
    const s = await backend.documents();
    return s.countReadings
      ? s.countReadings({
          discard: DEFAULT_SETTINGS.autoDiscardThreshold,
          escalate: DEFAULT_SETTINGS.escalationThreshold,
          merge: DEFAULT_SETTINGS.autoMergeThreshold,
          promote: DEFAULT_SETTINGS.autoPromoteThreshold,
        })
      : null;
  },
);

const MAX_DATED = 2000;

/**
 * When the given posts were published (else collected), by id, over the whole archive: the browser
 * holds only the latest. Null when the storage cannot say.
 */
export const fetchPostTimes = createServerFn({ method: "POST" })
  .validator((d: { ids: string[] }) => {
    if (!Array.isArray(d?.ids) || d.ids.some((id) => typeof id !== "string" || id.length > 2000))
      throw new Error("Invalid post ids");
    return { ids: [...new Set(d.ids)].slice(0, MAX_DATED) };
  })
  .handler(async ({ data }): Promise<Record<string, string> | null> => {
    const { createBackend } = await import("./backend.server");
    const backend = createBackend();
    if (!backend.serverStorage) return null;
    const s = await backend.documents();
    if (!s.postTimes) return null;
    const rows = await s.postTimes(data.ids);
    return Object.fromEntries(
      rows.map((r) => [
        r.id,
        postedAt({ publishedAt: r.publishedAt ?? undefined, createdAt: r.createdAt ?? "" }),
      ]),
    );
  });

const MAX_CLAIM = 200;

/** Exclusive lease on pending documents. See DocumentStore.claim. */
export const storeClaim = createServerFn({ method: "POST" })
  .validator((d: { c: Collection; limit: number; leaseMs: number; owner: string }) => {
    if (typeof d?.owner !== "string" || d.owner.length > 80) throw new Error("Invalid owner");
    const limit = Math.floor(Number(d.limit));
    const leaseMs = Math.floor(Number(d.leaseMs));
    if (!Number.isFinite(limit) || limit < 1) throw new Error("Invalid limit");
    if (!Number.isFinite(leaseMs) || leaseMs < 1_000) throw new Error("Invalid lease");
    return {
      c: checkCollection(d.c),
      limit: Math.min(limit, MAX_CLAIM),
      // Clamped server-side so a caller cannot pin rows indefinitely. The ceiling must
      // accommodate the largest real batch (120 items => 30 min) with headroom.
      leaseMs: Math.min(leaseMs, MAX_LEASE_MS),
      owner: d.owner,
    };
  })
  .handler(async ({ data }): Promise<{ ids: string[]; ok: boolean }> => {
    const s = await store();
    // A store without claim support (or a collection that is not the queue) must not look
    // like "claimed everything" - signal the caller to fall back.
    if (!canLease(s)) return { ids: [], ok: false };
    const ids = await s.claim(data.c, data);
    if (ids === null) return { ids: [], ok: false };
    return { ids, ok: true };
  });

export const storeRelease = createServerFn({ method: "POST" })
  .validator((d: { c: Collection; ids: string[]; owner: string }) => {
    if (!Array.isArray(d?.ids) || d.ids.length > MAX_CLAIM) throw new Error("Invalid ids");
    if (!d.ids.every((i) => typeof i === "string")) throw new Error("Invalid ids");
    if (typeof d?.owner !== "string" || d.owner.length > 80) throw new Error("Invalid owner");
    return { c: checkCollection(d.c), ids: d.ids, owner: d.owner };
  })
  .handler(async ({ data }) => {
    const s = await store();
    if (canLease(s)) await s.release(data.c, data.ids, data.owner);
    return { ok: true };
  });
