// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import type { MissingSystem, RecallReport } from "@/entities/drone/recall";
import type { Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { RecallRepo } from "@/shared/contracts/recall-repo";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { runRecall } from "@/shared/infra/evaluation/recall.server";
import { nullRecallRepo } from "@/shared/infra/null-repos/recall";
import { likePattern } from "@/shared/infra/postgres/recall-repo.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { recallOutcome } from "@/shared/infra/task-runs.server";
import { existsSync } from "node:fs";

const drone = (id: string, name: string): Drone => ({
  id,
  name,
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
  createdAt: "",
  updatedAt: "",
});

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

const uri = (q: string) => ({ value: `http://www.wikidata.org/entity/${q}` });

/** A reference of the given items: every class query lists them, the entity query labels them. */
function fakeFetch(items: Record<string, string>, opts: { fail?: boolean } = {}) {
  return async (url: string, init?: RequestInit): Promise<Response> => {
    if (opts.fail) return new Response("nope", { status: 500 });
    if (url.includes("query.wikidata.org")) {
      const query = String((init?.body as URLSearchParams).get("query"));
      if (query.includes("?year")) return json({ results: { bindings: [] } });
      return json({ results: { bindings: Object.keys(items).map((q) => ({ item: uri(q) })) } });
    }
    if (url.includes("wbgetentities")) {
      const entities: Record<string, unknown> = {};
      for (const [q, en] of Object.entries(items)) {
        entities[q] = { labels: { en: { value: en } }, claims: {}, sitelinks: {} };
      }
      return json({ entities });
    }
    return json({ query: { pages: [] } });
  };
}

function setup(
  drones: Drone[],
  repo: Partial<RecallRepo> & { saved?: RecallReport[] },
  sql = true,
): RecallReport[] {
  const saved: RecallReport[] = repo.saved ?? [];
  const store = new LocalStorageStore();
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  void store.seed("drones", drones);
  setServerServices({
    backend,
    recall: {
      ...nullRecallRepo,
      save: async (r) => void saved.push(r),
      ...repo,
    },
  });
  return saved;
}

afterEach(() => setServerServices(null));

const run = (items: Record<string, string>, opts: { fail?: boolean } = {}) =>
  runRecall({ fetchImpl: fakeFetch(items, opts), pauseMs: 0 });

describe("runRecall", () => {
  it("stores a report, naming what the archive does and does not mention", async () => {
    const saved = setup([drone("a", "Geran-2")], {
      namedInArchive: async (terms) => new Set(terms.filter((t) => t === "Mohajer-6")),
    });
    const r = await run({ Q1: "Geran-2", Q2: "Mohajer-6", Q3: "Skyguard" });
    expect(r.stored).toBe(true);
    const outcomes = Object.fromEntries(
      saved[0]!.missing.map((m: MissingSystem) => [m.name, m.outcome]),
    );
    expect(outcomes).toEqual({ "Mohajer-6": "seen_not_catalogued", Skyguard: "never_seen" });
    expect(saved[0]!.overall.recall).toEqual({ num: 1, den: 3, ratio: 1 / 3 });
  });

  it("with no SQL answer for the archive the missing systems are unknown, not never seen", async () => {
    const saved = setup([], { namedInArchive: async () => null });
    await run({ Q1: "Mohajer-6" });
    expect(saved[0]!.missing[0]?.outcome).toBe("missing");
    expect(saved[0]!.archive.answered).toBe(false);
  });

  it("a name past the per-run limit is unknown rather than never seen", async () => {
    const saved = setup([], { namedInArchive: async () => new Set() });
    await runRecall({
      fetchImpl: fakeFetch({ Q1: "Mohajer-6", Q2: "Skyguard" }),
      pauseMs: 0,
      maxTerms: 1,
    });
    const outcomes = saved[0]!.missing.map((m) => m.outcome).sort();
    expect(outcomes).toEqual(["missing", "never_seen"]);
  });

  it("stores nothing when the reference fetch fails", async () => {
    const saved = setup([drone("a", "Geran-2")], {});
    const r = await run({ Q1: "Geran-2" }, { fail: true });
    expect(r.stored).toBe(false);
    expect(r.failure).toMatch(/Reference fetch failed/);
    expect(saved).toEqual([]);
    expect(recallOutcome(r).status).toBe("alert");
  });

  it("stores nothing when the reference has under half of the previous run's systems", async () => {
    const saved = setup([], {
      latest: async () => ({ referenceCount: 10 }) as unknown as RecallReport,
    });
    const r = await run({ Q1: "Geran-2", Q2: "Mohajer-6", Q3: "Skyguard", Q4: "Orlan-10" });
    expect(r.stored).toBe(false);
    expect(r.failure).toMatch(/under half/);
    expect(saved).toEqual([]);
  });

  it("skips without a SQL backend", async () => {
    setup([], {}, false);
    const r = await run({ Q1: "Geran-2" });
    expect(r.ran).toBe(false);
  });
});

describe("archive lookup", () => {
  it("escapes LIKE metacharacters so a name is literal", () => {
    expect(likePattern("100%_pure")).toBe("%100\\%\\_pure%");
    expect(likePattern("a\\b")).toBe("%a\\\\b%");
  });

  it("the null adapter cannot say, which is not the same as nothing named", async () => {
    expect(await nullRecallRepo.namedInArchive(["x"])).toBeNull();
  });
});

describe("registry", () => {
  it("lists the task with its Nitro file", () => {
    const t = SCHEDULED_TASKS.find((x) => x.name === "evaluation:recall");
    expect(t?.cron).toBe("40 1 * * 1");
    expect(t?.label).toBe("Recall against reference");
    expect(t?.switch).toBeUndefined();
    expect(existsSync("tasks/evaluation/recall.ts")).toBe(true);
  });
});
