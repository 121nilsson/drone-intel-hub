// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Candidate } from "@/entities/drone/types";
import type { MonitoredSource } from "@/entities/source/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { WebSearch, WebSearchResult } from "@/shared/contracts/web-search";
import { nullEchoRepo } from "@/shared/infra/null-repos/echo";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullRecallRepo } from "@/shared/infra/null-repos/recall";
import { setServerServices } from "@/shared/infra/server-services.server";
import { newNameCandidates, runGapCollection } from "@/shared/infra/sources/gap-collection.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import type { RawDispatch } from "@/entities/dispatch/types";

const NOW = new Date("2026-12-11T12:00:00Z");

const ALPHA: MonitoredSource = {
  id: "alpha",
  name: "Alpha Wire",
  platform: "RSS",
  handle: "https://wire.example.net/feed",
  domain: "Multi",
  notes: "",
  autoSync: true,
};

const ARTICLE = (name: string) =>
  `The ${name} drone was shown to the press this week, and its makers described the airframe and the warhead in some detail for the visiting reporters.`;

const candidate = (id: string, over: Partial<Candidate> = {}, name = "Zephyr Strike"): Candidate =>
  ({
    id,
    raw: "raw",
    source: "Alpha Wire · https://wire.example.net/a",
    createdAt: new Date(NOW.getTime() - 86_400_000).toISOString(),
    tier: 1,
    status: "pending",
    extraction: {
      name,
      aliases: [],
      operators: [],
      specs: [],
      rfBands: [],
      confidence: 0.8,
      rationale: "",
      domain: "Air",
      origin: "Ukraine",
      metadata: { engine: "ai" },
    },
    ...over,
  }) as unknown as Candidate;

function setup(candidates: Candidate[], web: WebSearch) {
  const events: AutonomyEvent[] = [];
  return (async () => {
    const store = new LocalStorageStore();
    await store.seed("drones", []);
    await store.seed("candidates", candidates);
    await store.seed("sources", [ALPHA]);
    await store.seed("dispatches", []);
    const backend = {
      kind: "postgres",
      capabilities: { revisions: true, sql: true },
      serverStorage: true,
      documents: async () => store as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    } satisfies StorageBackend;
    setServerServices({
      backend,
      ledger: {
        ...nullLedgerRepo,
        async append(r: LedgerRecord) {
          events.unshift({ id: `e${events.length + 1}`, at: NOW.toISOString(), ...r } as never);
          return `e${events.length}`;
        },
        async byActions(actions: readonly string[], limit: number) {
          return events.filter((e) => actions.includes(e.action)).slice(0, limit);
        },
      },
      echo: {
        ...nullEchoRepo,
        collectedPosts: async () =>
          ((await store.load("dispatches")) ?? []).map((d) => d.doc as RawDispatch),
      },
      recall: { ...nullRecallRepo, missing: async () => [] },
      webSearch: web,
    });
    return {
      events,
      stored: async () => ((await store.load("dispatches")) ?? []).map((d) => d.doc as RawDispatch),
    };
  })();
}

const hit = (url: string): WebSearchResult => ({ url, title: "t", snippet: "s" });
function provider(results: WebSearchResult[]) {
  const search = vi.fn(async (_q: string, _o: { limit: number }) => results);
  return { p: { provider: "brave", search } as WebSearch, search };
}
const html = (body: string) =>
  new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
const run = () =>
  runGapCollection({
    now: NOW,
    pauseMs: 0,
    isPublic: async () => true,
    extract: async (h) => (h.length > 20 ? { text: h } : null),
  });

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setServerServices(null);
});

describe("which candidates the loop reads", () => {
  it("applies the queue's own tests", () => {
    const base = candidate("ok");
    const withEngine = (engine: string) =>
      candidate("x", { extraction: { ...base.extraction, metadata: { engine } as never } });
    const kept = newNameCandidates([
      base,
      candidate("matched", { extraction: { ...base.extraction, matchId: "d1" } }),
      candidate("low", { extraction: { ...base.extraction, confidence: 0.3 } }),
      candidate("done", { status: "promoted" }),
      withEngine("heuristic"),
      // The name is the outlet's own.
      candidate("org", { source: "Zephyr Strike Daily · https://z.example/a" }),
      candidate("neg", { status: "discarded", resolvedBy: "analyst" }, "Dead Name"),
      candidate("neg2", {}, "Dead Name"),
    ]);
    expect(kept.map((c) => c.name)).toEqual(["Zephyr Strike"]);
  });
});

describe("a second outlet for a new name", () => {
  it("searches the cleaned name with a kind word and origin, skips the candidate's own outlet and stores another outlet's page", async () => {
    stubFetch(() => html(ARTICLE("Zephyr Strike")));
    const { p, search } = provider([
      hit("https://wire.example.net/copy"),
      hit("https://www.droneinsider.net/zephyr"),
    ]);
    const h = await setup([candidate("c1")], p);
    const report = await run();
    expect(search).toHaveBeenCalledWith("Zephyr Strike drone Ukraine", { limit: 10 });
    expect(report).toMatchObject({ ran: true, searched: 1, stored: 1 });
    const posts = await h.stored();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      sourceName: "droneinsider.net",
      status: "pending",
      collectedBy: { loop: "gap", query: "Zephyr Strike drone Ukraine" },
    });
    expect(h.events[0]).toMatchObject({
      action: "gap_searched",
      after: { kind: "new_name", rejected: { same_outlet: 1 } },
    });
  });

  it("does not store a page that does not name the candidate", async () => {
    stubFetch(() => html(ARTICLE("Some Other System")));
    const { p } = provider([hit("https://www.droneinsider.net/other")]);
    const h = await setup([candidate("c1")], p);
    const report = await run();
    expect(report.stored).toBe(0);
    expect(h.events[0]!.after).toMatchObject({ rejected: { names_not_target: 1 } });
  });

  it("searches nothing when the switch is off", async () => {
    vi.stubEnv("GAP_COLLECTION", "off");
    const { p, search } = provider([hit("https://www.droneinsider.net/zephyr")]);
    const h = await setup([candidate("c1")], p);
    expect(await run()).toMatchObject({ ran: false, reason: "switched off" });
    expect(search).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("does not search a name two outlets already reported", async () => {
    const { p, search } = provider([]);
    await setup(
      [candidate("c1"), candidate("c2", { source: "Beta Post · https://beta.example.org/a" })],
      p,
    );
    expect(await run()).toMatchObject({ searched: 0, reason: "nothing to search for" });
    expect(search).not.toHaveBeenCalled();
  });
});

function stubFetch(routes: (url: string) => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => routes(String(input))),
  );
}
