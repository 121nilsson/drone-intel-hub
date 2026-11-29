/**
 * Forward provenance capture Phase 1R1: adapter and collector executions are distinct, the browser
 * path never reads a Node global, and hash provenance survives candidate promotion/merge.
 * No field is ever labelled independently verified.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { DispatchHashLineage, RawDispatch } from "@/entities/dispatch/types";
import type { MonitoredSource } from "@/entities/source/types";
import type { PipelineDeps } from "@/shared/infra/ingest/pipeline-types";
import { processPending } from "@/shared/infra/ingest/auto-ingest";
import type { IntelExtractor } from "@/shared/contracts/ai";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";
import {
  compileRuleSnapshot,
  emptySnapshot,
  setActiveRuleSnapshot,
} from "@/shared/contracts/rules";
import { registeredBuildIdentity, UNAVAILABLE_BUILD_IDENTITY } from "@/shared/infra/build-identity";
import { collectSource, dispatchProvenanceFor } from "@/shared/infra/ingest/collect";
import { promote, mergeInto } from "@/shared/infra/ingest/pipeline-actions";
import { lineageOf } from "@/shared/infra/ingest/pipeline-internal";
import { runTwoTier } from "@/shared/infra/ingest/pipeline";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { fetchOne } from "@/shared/infra/sources/fetch-posts";

const ok = (body: string) => Promise.resolve(new Response(body, { status: 200 }));
afterEach(() => {
  vi.unstubAllGlobals();
  setActiveRuleSnapshot(emptySnapshot());
});

const source = (overrides: Partial<MonitoredSource> = {}): MonitoredSource => ({
  id: "src-1",
  name: "Example",
  platform: "RSS",
  handle: "https://example.test/feed",
  domain: "Air",
  notes: "",
  ...overrides,
});

function fakeRepo(duplicateUrl = false): DispatchRepository & { stored: RawDispatch[] } {
  const stored: RawDispatch[] = [];
  return {
    stored,
    list: () => stored,
    has: (id) => stored.some((d) => d.id === id),
    add: (d) => {
      if (stored.some((x) => x.id === d.id)) return false;
      stored.push(d);
      return true;
    },
    update: (id, patch) => {
      const d = stored.find((x) => x.id === id);
      if (d) Object.assign(d, patch);
    },
    pending: () => stored.filter((d) => d.status === "pending"),
    duplicateOfUrl: (url) =>
      duplicateUrl && url === "https://example.test/a" ? "src-0|first" : null,
  };
}

const HASH_PROVENANCE: DispatchHashLineage = {
  copiedFrom: "dispatch.contentHash",
  algorithmId: "simhash64",
  implementationVersion: "simhash64-1.0.0",
  evidence: "unverified",
};

const lancet = {
  id: "lancet-3",
  name: "Lancet-3",
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-10-10T00:00:00Z",
  updatedAt: "2026-10-10T00:00:00Z",
} as unknown as Drone;

function memoryDeps(drones: Drone[], autoMerge = 2, autoPromote = 2) {
  const items = [...drones];
  const cands: Parameters<typeof promote>[0][] = [];
  const deps = {
    drones: {
      list: () => items,
      get: (id: string) => items.find((d) => d.id === id),
      search: () => items,
      upsert: (d: Drone) => {
        const i = items.findIndex((x) => x.id === d.id);
        if (i >= 0) items[i] = d;
        else items.push(d);
      },
      remove: () => {},
    },
    candidates: {
      list: () => cands,
      add: (c: (typeof cands)[number]) => void cands.push(c),
      update: () => {},
      remove: () => {},
    },
    tier1: new HeuristicExtractor(1),
    tier2: new HeuristicExtractor(2),
    escalationThreshold: 2,
    autoMergeThreshold: autoMerge,
    autoPromoteThreshold: autoPromote,
  } as unknown as PipelineDeps;
  return { deps, items, cands };
}

function dispatchRepo(seed: RawDispatch[] = []) {
  let items = [...seed];
  const repo: DispatchRepository = {
    list: () => items,
    has: (id) => items.some((d) => d.id === id),
    add: (d) => {
      if (items.some((x) => x.id === d.id)) return false;
      items = [d, ...items];
      return true;
    },
    update: (id, patch) => {
      items = items.map((x) => (x.id === id ? { ...x, ...patch } : x));
    },
    pending: (limit) =>
      items
        .filter((d) => d.status === "pending")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit),
  };
  return repo;
}

const scripted = (extraction: Extraction): IntelExtractor =>
  ({
    tier: 1,
    label: "scripted",
    extract: async () => extraction,
  }) as IntelExtractor;

const catalogDrone = (): Drone =>
  ({
    id: "shahed-136",
    name: "Shahed-136",
    aliases: [],
    domain: "Air",
    origin: "IR",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
  }) as unknown as Drone;

describe("adapter timestamp provenance", () => {
  it("records which RSS element was selected and preserves the original value", async () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item><title>A long enough report about the drone strike in the region</title>
      <description>A long enough report body about the drone strike in the region.</description>
      <link>https://example.test/a</link><pubDate>Mon, 06 Oct 2026 10:00:00 GMT</pubDate></item>
      <item><title>A long enough follow up report about the same drone strike</title>
      <description>A long enough follow up body about the same drone strike.</description>
      <link>https://example.test/b</link><updated>2026-10-06T11:00:00Z</updated></item>
    </channel></rss>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => ok(xml)),
    );
    const r = await fetchOne(source());
    if (!r.ok) throw new Error(r.error);
    expect(r.posts[0]?.provenance?.sourceTimestamp).toEqual({
      field: "pubDate",
      semantics: "source_published",
      originalValue: "Mon, 06 Oct 2026 10:00:00 GMT",
      evidence: "declared",
    });
    expect(r.posts[1]?.provenance?.sourceTimestamp).toEqual({
      field: "updated",
      semantics: "unknown",
      originalValue: "2026-10-06T11:00:00Z",
      evidence: "declared",
    });
  });

  it("records Bluesky createdAt as author-declared, and no timestamp when it is absent", async () => {
    const body = (createdAt?: string) =>
      JSON.stringify({
        feed: [
          {
            post: {
              uri: "at://did:plc:abc/app.bsky.feed.post/1",
              record: {
                text: "A long enough Bluesky post about a drone system.",
                ...(createdAt !== undefined ? { createdAt } : {}),
              },
            },
          },
        ],
      });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => ok(body("2026-10-05T10:00:00Z"))),
    );
    const withDate = await fetchOne(
      source({ platform: "Bluesky", handle: "@example.bsky.social" }),
    );
    if (!withDate.ok) throw new Error(withDate.error);
    expect(withDate.posts[0]?.provenance?.sourceTimestamp).toEqual({
      field: "record.createdAt",
      semantics: "author_declared_created",
      originalValue: "2026-10-05T10:00:00Z",
      evidence: "declared",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(() => ok(body())),
    );
    const withoutDate = await fetchOne(
      source({ platform: "Bluesky", handle: "@example.bsky.social" }),
    );
    if (!withoutDate.ok) throw new Error(withoutDate.error);
    expect(withoutDate.posts[0]?.date).toBeUndefined();
    expect(withoutDate.posts[0]?.provenance?.sourceTimestamp).toBeUndefined();
    expect(withoutDate.posts[0]?.provenance?.adapterId).toBe("bluesky");
  });

  it("records X/Jina dates as collection time and leaves a missing RSS date absent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        ok("* https://x.com/user/status/123 a long enough post body about a drone system"),
      ),
    );
    const jina = await fetchOne(source({ platform: "X", handle: "user" }), { xJinaReader: true });
    if (!jina.ok) throw new Error(jina.error);
    expect(jina.posts[0]?.provenance?.sourceTimestamp?.semantics).toBe("collection_time");
    expect(jina.posts[0]?.provenance?.sourceTimestamp?.field).toBe("collection_time");

    const xml = `<?xml version="1.0"?><rss><channel><item>
      <title>A long enough report without any date field at all</title>
      <description>A long enough report body without any date field at all.</description>
      <link>https://example.test/no-date</link>
    </item></channel></rss>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => ok(xml)),
    );
    const rss = await fetchOne(source());
    if (!rss.ok) throw new Error(rss.error);
    expect(rss.posts[0]?.date).toBeUndefined();
    expect(rss.posts[0]?.provenance?.sourceTimestamp).toBeUndefined();
    expect(rss.posts[0]?.provenance?.adapterId).toBe("rss");
  });

  it("attaches a declared adapter execution to every fetched post", async () => {
    const xml = `<?xml version="1.0"?><rss><channel><item>
      <title>A long enough report about a drone strike in the region</title>
      <description>A long enough report body about a drone strike in the region.</description>
      <link>https://example.test/a</link><pubDate>Mon, 06 Oct 2026 10:00:00 GMT</pubDate>
    </item></channel></rss>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => ok(xml)),
    );
    const execution = {
      environment: "server" as const,
      build: registeredBuildIdentity({ X: "1" }),
    };
    const r = await fetchOne(source(), { execution });
    if (!r.ok) throw new Error(r.error);
    expect(r.posts[0]?.provenance?.adapterExecution).toEqual(execution);
  });

  it("registers web adapter identity without inventing a source timestamp", async () => {
    const indexHtml = `<html><body>
      <a href="https://example.test/story-1">First headline about a drone strike in Odesa region yesterday</a>
      <a href="https://example.test/story-2">Second headline about loitering munitions delivered to the front line</a>
    </body></html>`;
    const execution = {
      environment: "server" as const,
      build: registeredBuildIdentity({ D5_BUILD_ID: "b1" }),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => ok(indexHtml)),
    );
    const web = await fetchOne(source({ platform: "Web", handle: "https://example.test/index" }), {
      execution,
    });
    if (!web.ok) throw new Error(web.error);
    for (const p of web.posts) {
      expect(p.provenance?.adapterId).toBe("web");
      expect(p.provenance?.adapterExecution).toEqual(execution);
      expect(p.provenance?.sourceTimestamp).toBeUndefined();
      expect(p.date).toBeUndefined();
    }

    const articleBody =
      "A long enough article body about a drone strike in the region for the web parser. ".repeat(
        8,
      );
    const articleHtml = `<html><article><p>${articleBody}</p></article></html>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => ok(articleHtml)),
    );
    const article = await fetchOne(
      source({ platform: "Web", handle: "https://example.test/article" }),
      {
        execution,
        articleText: async () => articleBody,
      },
    );
    if (!article.ok) throw new Error(article.error);
    expect(article.posts[0]?.provenance?.adapterId).toBe("web");
    expect(article.posts[0]?.provenance?.adapterExecution).toEqual(execution);
    expect(article.posts[0]?.provenance?.sourceTimestamp).toBeUndefined();
  });

  it("uses the RSS parser identity when a Web URL serves feed content", async () => {
    const xml = `<?xml version="1.0"?><rss><channel><item>
      <title>A long enough report about a drone strike in the region</title>
      <description>A long enough report body about a drone strike in the region.</description>
      <link>https://example.test/a</link><pubDate>Mon, 06 Oct 2026 10:00:00 GMT</pubDate>
    </item></channel></rss>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => ok(xml)),
    );
    const r = await fetchOne(
      source({ platform: "Web", handle: "https://example.test/feed-as-web" }),
      { execution: { environment: "server" } },
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.posts[0]?.provenance?.adapterId).toBe("rss");
    expect(r.posts[0]?.provenance?.sourceTimestamp?.field).toBe("pubDate");
    expect(r.posts[0]?.provenance?.adapterExecution?.environment).toBe("server");
  });
});

describe("registered build identity and client safety", () => {
  it("never claims verification and reports unavailable cleanly", () => {
    expect(registeredBuildIdentity({})).toEqual(UNAVAILABLE_BUILD_IDENTITY);
    expect(
      registeredBuildIdentity({ D5_BUILD_GIT_SHA: "unknown", D5_BUILD_ID: "unknown" }),
    ).toEqual(UNAVAILABLE_BUILD_IDENTITY);
    expect(registeredBuildIdentity({ D5_BUILD_GIT_SHA: "abcdef1234" })).toEqual({
      gitSha: "abcdef1234",
      source: "build_env",
      evidence: "unverified",
    });
    const runtime = registeredBuildIdentity({ BUILD_ID: "build-42" });
    expect(runtime.source).toBe("runtime_env");
    expect(runtime.evidence).toBe("unverified");
    expect(JSON.stringify(runtime)).not.toContain('"verified"');
  });

  it("runs collection with no process global, as in a browser", async () => {
    vi.stubGlobal("process", undefined);
    const repo = fakeRepo();
    const post = {
      id: "p1",
      text: "A sufficiently long collected text about a drone system.".repeat(4),
      url: "https://example.test/a",
      date: "2026-10-06T10:00:00Z",
      provenance: {
        adapterId: "rss",
        adapterExecution: { environment: "server" as const },
        sourceTimestamp: {
          field: "pubDate",
          semantics: "source_published" as const,
          originalValue: "2026-10-06T10:00:00Z",
          evidence: "declared" as const,
        },
      },
    };
    const report = await collectSource(source(), async () => ({ ok: true, posts: [post] }), repo, {
      collectorEnvironment: "client",
    });
    expect(report.stored).toBe(1);
    const p = repo.stored[0]!.provenance!;
    expect(p.hashExecution.environment).toBe("client");
    expect(p.hashExecution.build).toEqual(UNAVAILABLE_BUILD_IDENTITY);
    expect(p.adapterExecution.environment).toBe("server");
    expect(p.status).toBe("captured");
  });

  it("records unknown when a caller omits the collector environment", async () => {
    const repo = fakeRepo();
    await collectSource(source(), async () => ({ ok: true, posts: [] }), repo);
    await collectSource(
      source(),
      async () => ({
        ok: true,
        posts: [
          {
            id: "p0",
            text: "A sufficiently long collected text about a drone system.".repeat(4),
            url: "https://example.test/p0",
            provenance: { adapterId: "rss", adapterExecution: { environment: "server" } },
          },
        ],
      }),
      repo,
    );
    expect(repo.stored[0]!.provenance?.hashExecution.environment).toBe("unknown");
    expect(repo.stored[0]!.provenance?.status).toBe("partial");
  });
});

describe("collector provenance", () => {
  const post = {
    id: "p1",
    text: "A sufficiently long collected text about a drone system.".repeat(4),
    url: "https://example.test/a",
    date: "2026-10-06T10:00:00Z",
    provenance: {
      adapterId: "rss",
      adapterExecution: { environment: "server" as const },
      sourceTimestamp: {
        field: "pubDate",
        semantics: "source_published" as const,
        originalValue: "2026-10-06T10:00:00Z",
        evidence: "declared" as const,
      },
    },
  };

  it("keeps adapter and hash executions separate on normal and duplicate dispatches", async () => {
    const repo = fakeRepo(true);
    const report = await collectSource(source(), async () => ({ ok: true, posts: [post] }), repo, {
      collectorEnvironment: "server",
      collectorBuild: registeredBuildIdentity({ D5_BUILD_ID: "build-9" }),
    });
    expect(report.stored + report.duplicates).toBe(1);
    const p = repo.stored[0]!.provenance!;
    expect(p.adapterExecution.environment).toBe("server");
    expect(p.hashExecution.environment).toBe("server");
    expect(p.hashExecution.build?.buildId).toBe("build-9");
    expect(p.hash?.evidence).toBe("unverified");
    expect(JSON.stringify(p)).not.toContain('"verified"');
  });

  it("does not mark a timestamp object without a value as captured", () => {
    const empty = {
      ...post,
      provenance: {
        ...post.provenance,
        sourceTimestamp: {
          field: "record.createdAt",
          semantics: "unknown" as const,
          evidence: "declared" as const,
        },
      },
    };
    const p = dispatchProvenanceFor(
      empty,
      { environment: "server" },
      "0123456789abcdef",
      "2026-10-06T12:00:00Z",
      "bluesky",
    );
    expect(p.status).toBe("partial");
    expect(p.sourceTimestamp?.originalValue).toBeUndefined();
  });

  it("uses the source platform as a fallback adapter id without inventing a timestamp", async () => {
    const repo = fakeRepo();
    await collectSource(
      source({ platform: "Web", handle: "https://example.test/page" }),
      async () => ({ ok: true, posts: [{ id: "w1", text: post.text, url: post.url }] }),
      repo,
      { collectorEnvironment: "server" },
    );
    const p = repo.stored[0]!.provenance!;
    expect(p.adapterId).toBe("web");
    expect(p.sourceTimestamp).toBeUndefined();
    expect(p.status).toBe("partial");
  });

  it("keeps dedupe, status, publishedAt and contentHash behaviour", async () => {
    const repo = fakeRepo();
    await collectSource(source(), async () => ({ ok: true, posts: [post] }), repo, {
      collectorEnvironment: "server",
    });
    const d = repo.stored[0]!;
    expect(d.id).toBe("src-1|p1");
    expect(d.status).toBe("pending");
    expect(d.publishedAt).toBe(post.date);
    expect(d.contentHash).toMatch(/^[0-9a-f]{16}$/);
    const again = await collectSource(source(), async () => ({ ok: true, posts: [post] }), repo, {
      collectorEnvironment: "server",
    });
    expect(again.stored).toBe(0);
  });

  it("does not register a hash producer when SimHash has no usable features", async () => {
    const repo = fakeRepo();
    await collectSource(
      source(),
      async () => ({
        ok: true,
        posts: [
          {
            id: "p-empty",
            text: ".".repeat(200),
            url: "https://example.test/empty",
            provenance: { adapterId: "rss", adapterExecution: { environment: "server" } },
          },
        ],
      }),
      repo,
      { collectorEnvironment: "server" },
    );
    const d = repo.stored[0]!;
    expect(d.contentHash).toBe("");
    expect(d.provenance?.hash).toBeUndefined();
  });
});

describe("dispatch to claim integration", () => {
  const validDispatch = (): RawDispatch => ({
    id: "src-1|p1",
    sourceId: "src-1",
    sourceName: "Test Feed",
    externalId: "p1",
    url: "https://example.test/p1",
    text: "A drone report with a range of 120 km.",
    publishedAt: "2026-10-06T10:00:00Z",
    createdAt: "2026-10-06T11:00:00Z",
    status: "pending",
    contentHash: "0123456789abcdef",
    provenance: dispatchProvenanceFor(
      {
        id: "p1",
        text: "A drone report with a range of 120 km.",
        url: "https://example.test/p1",
        provenance: { adapterId: "rss", adapterExecution: { environment: "server" } },
      },
      { environment: "server" },
      "0123456789abcdef",
      "2026-10-06T11:00:00Z",
      "rss",
    ),
  });

  const extraction: Extraction = {
    aliases: [],
    operators: [],
    specs: [{ key: "range.max", label: "Range", value: 120, evidence: "range of 120 km" }],
    rfBands: [],
    confidence: 0.95,
    rationale: "test",
    name: "Shahed-136",
    matchId: "shahed-136",
  };

  it("processPending copies dispatch id, hash value and hash version onto claim lineage", async () => {
    const repo = dispatchRepo([validDispatch()]);
    const base = memoryDeps([catalogDrone()], 0.1, 2);
    const extractor = scripted(extraction);
    const deps = { ...base.deps, tier1: extractor, tier2: extractor } as PipelineDeps;

    const report = await processPending(repo, deps);
    expect(report.merged + report.promoted + report.queued).toBeGreaterThan(0);
    const claims = base.items.flatMap((d) => d.specs.flatMap((s) => s.claims));
    const claim = claims.find((c) => c.sourceId === "src-1|p1");
    expect(claim).toBeDefined();
    expect(claim?.lineage?.contentHash).toBe("0123456789abcdef");
    expect(claim?.lineage?.dispatchHash).toEqual(HASH_PROVENANCE);
    expect(JSON.stringify(claim?.lineage)).not.toContain('"verified"');
  });

  it("does not copy hash lineage when the dispatch produced no hash", async () => {
    const d = validDispatch();
    d.contentHash = "";
    d.provenance = dispatchProvenanceFor(
      {
        id: "p1",
        text: d.text,
        url: d.url,
        provenance: { adapterId: "rss", adapterExecution: { environment: "server" } },
      },
      { environment: "server" },
      undefined,
      d.createdAt,
      "rss",
    );
    const repo = dispatchRepo([d]);
    const base = memoryDeps([catalogDrone()], 0.1, 2);
    const extractor = scripted(extraction);
    const deps = { ...base.deps, tier1: extractor, tier2: extractor } as PipelineDeps;
    await processPending(repo, deps);
    const claims = base.items.flatMap((x) => x.specs.flatMap((s) => s.claims));
    const claim = claims.find((c) => c.sourceId === d.id);
    expect(claim?.lineage?.dispatchHash).toBeUndefined();
  });
});

describe("document store path", () => {
  it("preserves optional provenance through put, read and status update", async () => {
    const docs = new Map<string, { doc: RawDispatch; rev: number }>();
    const store = {
      put: async (_c: string, doc: RawDispatch, expectedRev: number | null) => {
        const current = docs.get(doc.id);
        if (expectedRev !== (current?.rev ?? null)) throw new Error("conflict");
        const rev = (current?.rev ?? 0) + 1;
        docs.set(doc.id, { doc: JSON.parse(JSON.stringify(doc)) as RawDispatch, rev });
        return rev;
      },
      loadByIds: async (_c: string, ids: string[]) =>
        ids.flatMap((id) => {
          const found = docs.get(id);
          return found ? [{ doc: found.doc, rev: found.rev }] : [];
        }),
    };
    const d: RawDispatch = {
      id: "src-1|p1",
      sourceId: "src-1",
      sourceName: "Example",
      externalId: "p1",
      url: "https://example.test/a",
      text: "text",
      createdAt: "2026-10-06T10:00:00Z",
      status: "pending",
      provenance: dispatchProvenanceFor(
        {
          id: "p1",
          text: "text",
          url: "https://example.test/a",
          provenance: { adapterId: "rss", adapterExecution: { environment: "server" } },
        },
        { environment: "server" },
        "0123456789abcdef",
        "2026-10-06T10:00:00Z",
        "rss",
      ),
    };
    const rev = await store.put("dispatches", d, null);
    const [read] = await store.loadByIds("dispatches", [d.id]);
    expect(read?.doc.provenance).toEqual(d.provenance);
    await store.put("dispatches", { ...read!.doc, status: "processed" }, read!.rev);
    const [updated] = await store.loadByIds("dispatches", [d.id]);
    expect(updated?.doc.status).toBe("processed");
    expect(updated?.doc.provenance).toEqual(d.provenance);
    expect(rev).toBe(1);
  });

  it("serializes optional provenance without claiming it is a real JSONB roundtrip", () => {
    const p = dispatchProvenanceFor(
      {
        id: "p1",
        text: "text",
        url: "https://example.test/a",
        provenance: { adapterId: "rss", adapterExecution: { environment: "server" } },
      },
      { environment: "server" },
      "0123456789abcdef",
      "2026-10-06T10:00:00Z",
      "rss",
    );
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
    const old: RawDispatch = {
      id: "old|1",
      sourceId: "old",
      sourceName: "Old",
      externalId: "1",
      url: "https://example.test/old",
      text: "old text",
      createdAt: "2026-01-01T00:00:00Z",
      status: "processed",
    };
    expect(old.provenance).toBeUndefined();
  });
});

describe("hash provenance through real production paths", () => {
  const context = {
    dispatchId: "src-1|post-1",
    contentHash: "0123456789abcdef",
    hashProvenance: HASH_PROVENANCE,
  };
  const text = "The Lancet-3 has a reach of 120 km.";

  const useCueRule = () =>
    setActiveRuleSnapshot(
      compileRuleSnapshot(
        [{ id: "cue-reach", kind: "add_cue", payload: { target: "range", terms: ["reach of"] } }],
        3,
      ),
    );

  const claimLineage = (drone: Drone) => drone.specs.flatMap((s) => s.claims).map((c) => c.lineage);

  it("auto-merge copies hash provenance onto the claim", async () => {
    useCueRule();
    const { deps, items } = memoryDeps([lancet], 0.1, 2);
    const res = await runTwoTier(text, "Outlet", deps, context);
    expect(res.kind).toBe("auto-merged");
    const lineages = claimLineage(items.find((d) => d.id === lancet.id)!);
    expect(lineages.some((l) => l?.dispatchHash?.implementationVersion === "simhash64-1.0.0")).toBe(
      true,
    );
  });

  it("queued candidate followed by promote copies hash provenance", async () => {
    useCueRule();
    const { deps, items, cands } = memoryDeps([], 2, 2);
    const res = await runTwoTier(text, "Outlet", deps, context);
    expect(res.kind).toBe("queued");
    const candidate = cands[0]!;
    expect(candidate.contentHash).toBe(context.contentHash);
    expect(candidate.hashProvenance).toEqual(HASH_PROVENANCE);
    promote(candidate, deps);
    const promoted = items.find((d) => d.id.startsWith("uncataloged") || d.id.includes("lancet"))!;
    expect(
      claimLineage(promoted).some(
        (l) => l?.dispatchHash?.implementationVersion === "simhash64-1.0.0",
      ),
    ).toBe(true);
  });

  it("queued candidate followed by manual merge copies hash provenance", async () => {
    useCueRule();
    const { deps, items, cands } = memoryDeps([lancet], 2, 2);
    const res = await runTwoTier(text, "Outlet", deps, context);
    expect(res.kind).toBe("queued");
    mergeInto(cands[0]!, lancet.id, deps);
    const merged = items.find((d) => d.id === lancet.id)!;
    expect(
      claimLineage(merged).some(
        (l) => l?.dispatchHash?.implementationVersion === "simhash64-1.0.0",
      ),
    ).toBe(true);
  });

  it("auto-promotion copies hash provenance without a queued candidate", async () => {
    useCueRule();
    const { deps, items } = memoryDeps([], 2, 0);
    const res = await runTwoTier(text, "Outlet", deps, context);
    expect(res.kind).toBe("auto-promoted");
    const promoted = items[0]!;
    expect(
      claimLineage(promoted).some(
        (l) => l?.dispatchHash?.implementationVersion === "simhash64-1.0.0",
      ),
    ).toBe(true);
  });

  it("direct lineage copy keeps no version when the dispatch had no provenance", () => {
    const extraction: Pick<Extraction, "metadata" | "name" | "systems"> = {
      metadata: { schemaVersion: 1, engine: "ai", analyzedAt: "2026-10-06T00:00:00Z" },
      name: "S",
      systems: [],
    };
    expect(lineageOf(extraction, { contentHash: "0123456789abcdef" }).dispatchHash).toBeUndefined();
  });
});
