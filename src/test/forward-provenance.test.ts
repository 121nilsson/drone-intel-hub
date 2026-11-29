/**
 * Phase 1 forward provenance capture: adapters declare where values came from, the collector keeps
 * that declaration, and lineage copies only the declared hash implementation. No field is ever
 * labelled independently verified in this phase.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { MonitoredSource } from "@/entities/source/types";
import type { RawDispatch } from "@/entities/dispatch/types";
import { registeredBuildIdentity } from "@/shared/infra/build-identity";
import { collectSource, dispatchProvenanceFor } from "@/shared/infra/ingest/collect";
import { lineageOf } from "@/shared/infra/ingest/pipeline-internal";
import { fetchOne } from "@/shared/infra/sources/fetch-posts";

const ok = (body: string) => Promise.resolve(new Response(body, { status: 200 }));
afterEach(() => vi.unstubAllGlobals());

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
    update: () => {},
    pending: () => stored.filter((d) => d.status === "pending"),
    duplicateOfUrl: (url) =>
      duplicateUrl && url === "https://example.test/a" ? "src-0|first" : null,
  };
}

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
    expect(r.posts).toHaveLength(2);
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

  it("records Bluesky createdAt as author-declared, never server-verified", async () => {
    const body = JSON.stringify({
      feed: [
        {
          post: {
            uri: "at://did:plc:abc/app.bsky.feed.post/1",
            record: {
              text: "A long enough Bluesky post about a drone system.",
              createdAt: "2026-10-05T10:00:00Z",
            },
          },
        },
      ],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => ok(body)),
    );
    const r = await fetchOne(source({ platform: "Bluesky", handle: "@example.bsky.social" }));
    if (!r.ok) throw new Error(r.error);
    expect(r.posts[0]?.provenance?.sourceTimestamp).toEqual({
      field: "record.createdAt",
      semantics: "author_declared_created",
      originalValue: "2026-10-05T10:00:00Z",
      evidence: "declared",
    });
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
    expect(jina.posts[0]?.date).toBe(jina.posts[0]?.provenance?.sourceTimestamp?.originalValue);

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
});

describe("registered build identity", () => {
  it("never claims independent verification and reports unavailable cleanly", () => {
    expect(registeredBuildIdentity({})).toEqual({ source: "unavailable", evidence: "unverified" });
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
});

describe("collector and lineage", () => {
  const post = {
    id: "p1",
    text: "A sufficiently long collected text about a drone system.".repeat(4),
    url: "https://example.test/a",
    date: "2026-10-06T10:00:00Z",
    provenance: {
      adapterId: "rss",
      sourceTimestamp: {
        field: "pubDate",
        semantics: "source_published" as const,
        originalValue: "2026-10-06T10:00:00Z",
        evidence: "declared" as const,
      },
    },
  };

  it("attaches declared provenance to normal and duplicate dispatches", async () => {
    const repo = fakeRepo(true);
    const report = await collectSource(source(), async () => ({ ok: true, posts: [post] }), repo);
    expect(report.stored + report.duplicates).toBe(1);
    const d = repo.stored[0]!;
    expect(d.provenance?.adapterId).toBe("rss");
    expect(d.provenance?.sourceTimestamp?.field).toBe("pubDate");
    expect(d.provenance?.collectionTimestamp).toBe(d.createdAt);
    expect(d.provenance?.hash?.algorithmId).toBe("simhash64");
    expect(d.provenance?.hash?.evidence).toBe("unverified");
    expect(JSON.stringify(d.provenance)).not.toContain('"verified"');
  });

  it("uses the source platform as an explicit fallback adapter id without inventing a timestamp", async () => {
    const repo = fakeRepo();
    await collectSource(
      source({ platform: "Web", handle: "https://example.test/page" }),
      async () => ({ ok: true, posts: [{ id: "w1", text: post.text, url: post.url }] }),
      repo,
    );
    const p = repo.stored[0]!.provenance!;
    expect(p.adapterId).toBe("web");
    expect(p.sourceTimestamp).toBeUndefined();
    expect(p.status).toBe("partial");
  });

  it("keeps dedupe, status, publishedAt and contentHash behaviour", async () => {
    const repo = fakeRepo();
    await collectSource(source(), async () => ({ ok: true, posts: [post] }), repo);
    const d = repo.stored[0]!;
    expect(d.id).toBe("src-1|p1");
    expect(d.status).toBe("pending");
    expect(d.publishedAt).toBe(post.date);
    expect(d.contentHash).toMatch(/^[0-9a-f]{16}$/);

    const sameId = await collectSource(source(), async () => ({ ok: true, posts: [post] }), repo);
    expect(sameId.stored).toBe(0);
  });

  it("copies hash implementation metadata into lineage from the right dispatch", () => {
    const lineage = lineageOf(
      {
        metadata: { schemaVersion: 1, engine: "ai", analyzedAt: "2026-10-06T00:00:00Z" },
        name: "System",
        systems: [],
      },
      {
        contentHash: "0123456789abcdef",
        hashProvenance: {
          copiedFrom: "dispatch.contentHash",
          algorithmId: "simhash64",
          implementationVersion: "simhash64-1.0.0",
          evidence: "unverified",
        },
      },
    );
    expect(lineage.contentHash).toBe("0123456789abcdef");
    expect(lineage.dispatchHash).toEqual({
      copiedFrom: "dispatch.contentHash",
      algorithmId: "simhash64",
      implementationVersion: "simhash64-1.0.0",
      evidence: "unverified",
    });
    const noProof = lineageOf(
      {
        metadata: { schemaVersion: 1, engine: "ai", analyzedAt: "2026-10-06T00:00:00Z" },
        name: "S",
      },
      { contentHash: "0123456789abcdef" },
    );
    expect(noProof.dispatchHash).toBeUndefined();
  });

  it("round-trips through JSONB-shaped serialization and stays backward compatible", () => {
    const d = dispatchProvenanceFor(
      post,
      registeredBuildIdentity({}),
      "0123456789abcdef",
      "2026-10-06T12:00:00Z",
      "rss",
    );
    expect(JSON.parse(JSON.stringify(d))).toEqual(d);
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
    expect(JSON.parse(JSON.stringify(old))).toEqual(old);
  });
});
