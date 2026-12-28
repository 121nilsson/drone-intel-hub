import { afterEach, describe, expect, it, vi } from "vitest";
import catalog from "./fixtures/eval-catalog.json";
import type { Drone } from "@/entities/drone/types";
import { ProviderOutageError, type IntelExtractor } from "@/shared/contracts/ai";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ProbeRepo, ProbeRow } from "@/shared/contracts/probe-repo";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { DISTRACTOR_NAMES, mutateFixtures } from "@/shared/infra/evaluation/probe-mutations";
import type { ServerExtraction } from "@/shared/infra/ingest/server-extraction.server";
import {
  loadProbeFixtures,
  pickProbes,
  runProbes,
  type ProbeFixture,
} from "@/shared/infra/evaluation/probes.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { DEFAULT_SETTINGS } from "@/shared/infra/settings-defaults";

const heuristicExtraction = (
  tier2: IntelExtractor = new HeuristicExtractor(2),
): ServerExtraction => {
  const h = new HeuristicExtractor(1);
  return {
    tier1: h,
    tier2,
    heuristic: h,
    fallback: h,
    heuristicFirst: true,
    deferOnOutage: true,
    escalationThreshold: DEFAULT_SETTINGS.escalationThreshold,
    autoMergeThreshold: DEFAULT_SETTINGS.autoMergeThreshold,
    autoPromoteThreshold: DEFAULT_SETTINGS.autoPromoteThreshold,
    autoDiscardThreshold: DEFAULT_SETTINGS.autoDiscardThreshold,
  };
};

/** A store that serves the catalogue and fails the test on any write. */
function readOnlyStore() {
  const writes: string[] = [];
  const refuse =
    (name: string) =>
    async (..._args: unknown[]): Promise<never> => {
      writes.push(name);
      throw new Error(`a probe wrote to the store (${name})`);
    };
  const store = {
    load: async (c: string) =>
      c === "drones"
        ? (catalog as Drone[]).map((doc) => ({ doc, rev: 1 }))
        : c === "candidates"
          ? []
          : null,
    seed: refuse("seed"),
    put: refuse("put"),
    upsert: refuse("upsert"),
    remove: refuse("remove"),
    delete: refuse("delete"),
    save: refuse("save"),
  };
  return { store, writes };
}

function fakes(opts: { used?: { input: number; output: number } } = {}) {
  const recorded: ProbeRow[] = [];
  const probes: ProbeRepo = {
    record: async (rows) => {
      recorded.push(...rows);
    },
    since: async () => recorded,
    graded: async () => recorded.filter((r) => r.fixtureKind !== "seed"),
    lastProbed: async () => new Map(),
    prune: async () => 0,
  };
  const { store, writes } = readOnlyStore();
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store,
  } as unknown as StorageBackend;
  const verification = {
    usedToday: async () => opts.used ?? { input: 0, output: 0 },
    recordUsage: async () => {},
  } as unknown as VerificationRepo;
  setServerServices({ backend, probes, verification });
  return { recorded, writes };
}

afterEach(() => setServerServices(null));

const fixtures = loadProbeFixtures();

describe("known-answer probes", () => {
  it("read the whole git corpus, positive and negative, and the variants of the positive posts", () => {
    expect(fixtures.filter((f) => f.kind === "positive").length).toBeGreaterThan(50);
    expect(fixtures.filter((f) => f.kind === "negative").length).toBeGreaterThan(20);
    const kinds = new Set(
      fixtures.filter((f) => f.kind === "mutation").map((f) => f.mutation?.kind),
    );
    expect([...kinds].sort()).toEqual(["distractor", "invented", "removal", "unit"]);
  });

  it("keep every other post's variants when one post's expected name is corrected", () => {
    const corpus = fixtures.filter((f) => f.kind === "positive");
    const corrected = corpus.map((f) =>
      f.id.startsWith("0066f426") ? { ...f, expectNames: ["Aardvark-1"] } : f,
    );
    const others = (fx: typeof corpus) =>
      mutateFixtures(fx, DISTRACTOR_NAMES)
        .filter((v) => !v.id.startsWith("0066f426"))
        .map((v) => [v.id, v.text]);
    expect(others(corrected)).toEqual(others(corpus));
    const now = new Map(fixtures.filter((f) => f.kind === "mutation").map((f) => [f.id, f.text]));
    for (const [id, text] of others(corpus)) expect(now.get(id!)).toBe(text);
  });

  it("name only systems in a distractor: a news agency has no payload", () => {
    // The pick is by position in the list, so its length is part of every distractor's text.
    expect(DISTRACTOR_NAMES).toHaveLength(45);
    expect(new Set(DISTRACTOR_NAMES).size).toBe(45);
    expect(DISTRACTOR_NAMES).not.toContain("Ukrinform");
    expect(fixtures.some((f) => f.mutation?.of.startsWith("Ukrinform"))).toBe(false);
  });

  it("probe the posts probed longest ago first, never-probed before all", () => {
    const fx = [{ id: "a" }, { id: "b" }, { id: "c" }] as ProbeFixture[];
    const last = new Map([
      ["a", "2026-12-10T00:00:00Z"],
      ["c", "2026-12-01T00:00:00Z"],
    ]);
    expect(pickProbes(fx, last, 2).map((f) => f.id)).toEqual(["b", "c"]);
  });

  it("grade the posts through the pipeline and write nothing but their results", async () => {
    const { recorded, writes } = fakes();
    const r = await runProbes({
      extraction: heuristicExtraction(),
      fixtures: fixtures.slice(0, 8),
      limit: 8,
    });
    expect(writes).toEqual([]);
    expect(r).toMatchObject({ ran: true, probed: 8, failed: 0 });
    expect(r.checks).toBe(recorded.length);
    expect(recorded.length).toBeGreaterThan(0);
    expect(new Set(recorded.map((x) => x.runId)).size).toBe(1);
    expect(recorded.every((x) => x.route === "heuristic")).toBe(true);
  });

  it("run one at a time: a second run started meanwhile reads nothing", async () => {
    const { recorded } = fakes();
    const opts = { extraction: heuristicExtraction(), fixtures: fixtures.slice(0, 3), limit: 3 };
    const [a, b] = await Promise.all([runProbes(opts), runProbes(opts)]);
    expect(a).toMatchObject({ ran: true, probed: 3 });
    expect(b).toMatchObject({ ran: false, reason: "a probe run is already under way" });
    expect(new Set(recorded.map((x) => x.runId)).size).toBe(1);
    expect((await runProbes(opts)).ran).toBe(true);
  });

  it("stop at the probes' own daily token ceiling", async () => {
    const { recorded } = fakes({ used: { input: 0, output: 80_000 } });
    const r = await runProbes({
      extraction: heuristicExtraction(),
      fixtures: fixtures.slice(0, 3),
    });
    expect(r.reason).toContain("daily token ceiling reached");
    expect(r.probed).toBe(0);
    expect(recorded).toEqual([]);
  });

  it("stop at a provider outage instead of grading a degraded reading", async () => {
    fakes();
    const down: IntelExtractor = {
      tier: 2,
      label: "down",
      extract: async () => {
        throw new ProviderOutageError("429 rate limited");
      },
    };
    const extraction = { ...heuristicExtraction(down), escalationThreshold: 1.1 };
    const r = await runProbes({ extraction, fixtures: fixtures.slice(0, 3) });
    expect(r.reason).toMatch(/^provider outage/);
    expect(r.probed).toBe(0);
  });

  it("record a post the chain failed on as probed, without a check, so it does not go first again", async () => {
    const { recorded } = fakes();
    const bug: IntelExtractor = {
      tier: 1,
      label: "bug",
      extract: async () => {
        throw new Error("parser bug");
      },
    };
    const broken = { ...heuristicExtraction(bug), tier1: bug, heuristic: bug, fallback: bug };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runProbes({ extraction: broken, fixtures: fixtures.slice(0, 2) });
    expect(r.failed).toBe(2);
    expect(r.checks).toBe(0);
    expect(recorded.map((x) => [x.kind, x.result])).toEqual([
      ["error", "error"],
      ["error", "error"],
    ]);
    expect(recorded[0]!.detail).toContain("parser bug");
  });

  it("stop starting probes after the run's time budget", async () => {
    fakes();
    let t = 0;
    const clock = vi.fn(() => (t += 6 * 60_000));
    const r = await runProbes({
      extraction: heuristicExtraction(),
      fixtures: fixtures.slice(0, 10),
      clock,
    });
    expect(r.reason).toMatch(/^stopped after 20 minutes/);
    expect(r.probed).toBeLessThan(10);
  });

  it("do nothing without a database", async () => {
    setServerServices({
      backend: { kind: "none", capabilities: { revisions: false, sql: false } } as StorageBackend,
    });
    expect(await runProbes({ extraction: heuristicExtraction() })).toMatchObject({
      ran: false,
      reason: "no database configured",
    });
  });
});
