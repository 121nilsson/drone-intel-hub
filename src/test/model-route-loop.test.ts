import type { RouteAttempt } from "@/entities/ops/route-performance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelRoute } from "@/shared/contracts/model-route-repo";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { WITHDRAWAL_OF } from "@/shared/contracts/verification";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { setServerServices } from "@/shared/infra/server-services.server";
import { gradedDigest } from "@/shared/infra/evaluation/probe-grade";
import { probeBarred, runModelRouting } from "@/shared/infra/autonomy/model-route-loop.server";
import { resetModelRoutes } from "@/shared/infra/model-route.server";
import { BUILTIN_PROVIDERS } from "@/shared/infra/ai-providers";

const NOW = new Date("2026-12-11T04:40:00Z");
// The shipped default, so the test follows the provider when NVIDIA retires a model.
const NVIDIA = {
  provider: "nvidia",
  model: BUILTIN_PROVIDERS.find((p) => p.name === "nvidia")!.defaultModel,
};
const GROQ = { provider: "groq", model: "openai/gpt-oss-20b" };
const DAY = 86_400_000;

type Claim = { model: string; verification: { state: string; at: string } };
const claimsOf = (model: string, verified: number, other: number): Claim[] => [
  ...Array.from({ length: verified }, () => ({
    model,
    verification: { state: "verified", at: "2026-12-05T00:00:00Z" },
  })),
  ...Array.from({ length: other }, () => ({
    model,
    verification: { state: "uncertain", at: "2026-12-05T00:00:00Z" },
  })),
];

let measured: RouteAttempt[] | undefined;
let claims: Claim[];
let usage: {
  day: string;
  purpose: string;
  provider: string;
  model: string;
  calls: number;
  unmetered: number;
  input: number;
  output: number;
}[];
let routes: ModelRoute[];
let events: Record<string, unknown>[];
let ledgerRows: AutonomyEvent[];
let ledgerFails: boolean;
let probeRows: ProbeRow[];

const spend = (p: { provider: string; model: string }, tokens: number) => ({
  day: "2026-12-05",
  purpose: "extraction_tier1",
  ...p,
  calls: 100,
  unmetered: 0,
  input: tokens,
  output: 0,
});

/** Incumbent nvidia: 70 % over 400 claims at 1000 tokens per verified claim; groq 75 % at 800. */
function cheaperChallenger() {
  claims = [...claimsOf(NVIDIA.model, 280, 120), ...claimsOf(GROQ.model, 300, 100)];
  usage = [spend(NVIDIA, 280_000), spend(GROQ, 240_000)];
}

beforeEach(() => {
  process.env["NVIDIA_API_KEY"] = "k1";
  process.env["GROQ_API_KEY"] = "k2";
  delete process.env["MODEL_ROUTE"];
  routes = [];
  events = [];
  ledgerRows = [];
  ledgerFails = false;
  probeRows = [];
  delete process.env["PROBE_BRAKE"];
  measured = undefined;
  resetModelRoutes();
  cheaperChallenger();
  setServerServices({
    backend: {
      capabilities: { sql: true },
      documents: async () => ({
        load: async () => [{ doc: { id: "d1", specs: [{ key: "range", claims }] }, rev: 1 }],
      }),
    } as never,
    aiUsage: {
      record: async () => {},
      since: async () => usage,
      get routeAttempts() {
        return measured ? async () => measured! : undefined;
      },
    } as import("@/shared/contracts/ai-usage-repo").AiUsageRepo,
    probes: {
      record: async () => {},
      since: async () => {
        throw new Error("a loop read the ungraded probe rows");
      },
      graded: async () => probeRows,
      lastProbed: async () => new Map(),
      prune: async () => 0,
    },
    modelRoutes: {
      all: async () => routes,
      put: async (r) => void (routes = [r]),
      remove: async () => void (routes = []),
    },
    ledger: {
      append: async (e: object) => {
        events.push(e as Record<string, unknown>);
        return `e${events.length}`;
      },
      markReversed: vi.fn(async () => {}),
      page: async () => ({ events: [], nextCursor: null }),
      countsByAction: async () => ({}),
      byActions: async () => {
        if (ledgerFails) throw new Error("down");
        return ledgerRows;
      },
      recent: async () => [],
      pruneHeartbeats: async () => {},
    },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
  delete process.env["MODEL_ROUTE"];
  delete process.env["PROBE_BRAKE"];
});

const kinds = () => events.map((e) => e["action"]);
const event = (action: string, at: Date, targetId = "tier1"): AutonomyEvent => ({
  id: `x-${action}`,
  at: at.toISOString(),
  action: action as never,
  actor: "evaluation:routes",
  actorKind: "system",
  targetCollection: "model_routes",
  targetId,
  reversible: true,
});

describe("the model route loop", () => {
  it("routes tier 1 to a cheaper challenger that verifies no worse, and writes the ledger event", async () => {
    const r = await runModelRouting({ now: NOW });
    expect(r.applied).toEqual([`tier1: groq/${GROQ.model}`]);
    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({ tier: "tier1", provider: "groq", model: GROQ.model });
    expect(routes[0]!.basis.incumbent.rate).toBeCloseTo(0.7);
    expect(routes[0]!.previous).toMatchObject({ provider: "nvidia", rate: 0.7, n: 400 });
    expect(kinds()).toEqual(["model_route_applied"]);
  });

  it("changes nothing when the challenger is under 200 claims", async () => {
    claims = [...claimsOf(NVIDIA.model, 280, 120), ...claimsOf(GROQ.model, 100, 50)];
    const r = await runModelRouting({ now: NOW });
    expect(r.applied).toEqual([]);
    expect(routes).toEqual([]);
    expect(events).toEqual([]);
  });

  it("changes nothing for a worse challenger", async () => {
    claims = [...claimsOf(NVIDIA.model, 280, 120), ...claimsOf(GROQ.model, 200, 200)];
    await runModelRouting({ now: NOW });
    expect(routes).toEqual([]);
  });

  it("switch off: no route, no proposal, no event, and a stored route stays unread", async () => {
    process.env["MODEL_ROUTE"] = "off";
    const r = await runModelRouting({ now: NOW });
    expect(r.ran).toBe(false);
    expect(routes).toEqual([]);
    expect(events).toEqual([]);
  });

  it("changes a tier at most once a day", async () => {
    ledgerRows = [event("model_route_applied", new Date(NOW.getTime() - 3_600_000))];
    const r = await runModelRouting({ now: NOW });
    expect(r.applied).toEqual([]);
    expect(r.held[0]).toMatch(/within a day/);
    expect(routes).toEqual([]);
  });

  it("rests 7 days after a withdrawal, then may act again", async () => {
    ledgerRows = [event("model_route_unapplied", new Date(NOW.getTime() - 3 * DAY))];
    expect((await runModelRouting({ now: NOW })).held[0]).toMatch(/resting/);
    expect(routes).toEqual([]);
    ledgerRows = [event("model_route_unapplied", new Date(NOW.getTime() - 8 * DAY))];
    expect((await runModelRouting({ now: NOW })).applied).toHaveLength(1);
  });

  it("does not act on a ledger it cannot read", async () => {
    ledgerFails = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runModelRouting({ now: NOW });
    expect(r.applied).toEqual([]);
    expect(routes).toEqual([]);
  });
});

describe("withdrawal by the same run", () => {
  const stored = (over: Partial<ModelRoute> = {}): ModelRoute => ({
    tier: "tier1",
    ...GROQ,
    appliedAt: "2026-12-08T00:00:00Z",
    basis: {
      windowDays: 30,
      rule: "cheaper",
      challenger: { ...GROQ, n: 300, rate: 0.75, lower: 0.7, upper: 0.8, cost: null },
      incumbent: { ...NVIDIA, n: 400, rate: 0.7, lower: 0.65, upper: 0.75, cost: null },
    },
    previous: { ...NVIDIA, rate: 0.7, n: 400 },
    ...over,
  });
  const after = (model: string, verified: number, other: number): Claim[] =>
    claimsOf(model, verified, other).map((c) => ({
      ...c,
      verification: { ...c.verification, at: "2026-12-09T00:00:00Z" },
    }));

  it("takes a route back after a drop of more than 3 points over 200 new claims", async () => {
    routes = [stored()];
    claims = [...claimsOf(NVIDIA.model, 280, 120), ...after(GROQ.model, 130, 70)]; // 65 %
    const r = await runModelRouting({ now: NOW });
    expect(r.withdrawn[0]).toMatch(/tier1: .*3 points/);
    expect(routes).toEqual([]);
    expect(kinds()).toEqual(["model_route_unapplied"]);
    expect(WITHDRAWAL_OF["model_route_unapplied"]).toBe("model_route_applied");
  });

  it("keeps a route that holds, and does not stack a new route on the same day", async () => {
    routes = [stored()];
    claims = [...claimsOf(NVIDIA.model, 280, 120), ...after(GROQ.model, 150, 50)]; // 75 %
    ledgerRows = [event("model_route_applied", new Date(NOW.getTime() - 3_600_000))];
    const r = await runModelRouting({ now: NOW });
    expect(r.withdrawn).toEqual([]);
    expect(routes).toHaveLength(1);
  });

  it("takes a route back when its pair left the configured chain", async () => {
    routes = [stored()];
    delete process.env["GROQ_API_KEY"];
    const r = await runModelRouting({ now: NOW });
    expect(r.withdrawn[0]).toMatch(/no longer in the configured chain/);
    expect(routes).toEqual([]);
    expect(kinds()).toEqual(["model_route_unapplied"]);
  });
});
describe("withdrawal by the known-answer probes", () => {
  const APPLIED = "2026-12-08T00:00:00Z";
  const stored = (): ModelRoute => ({
    tier: "tier1",
    ...GROQ,
    appliedAt: APPLIED,
    basis: {
      windowDays: 30,
      rule: "cheaper",
      challenger: { ...GROQ, n: 300, rate: 0.75, lower: 0.7, upper: 0.8, cost: null },
      incumbent: { ...NVIDIA, n: 400, rate: 0.7, lower: 0.65, upper: 0.75, cost: null },
    },
    previous: { ...NVIDIA, rate: 0.7, n: 400 },
  });
  const probe = (i: number, at: string, ok: boolean, model: string): ProbeRow => ({
    kind: "figure",
    family: "range",
    expected: "40 km",
    result: ok ? "ok" : "wrong",
    pipeline: PIPELINE_VERSION,
    checkDigest: gradedDigest(`digest-${i}`),
    runId: `run-${at}`,
    probedAt: at,
    fixtureId: `fx-${i}`,
    fixtureKind: "positive",
    language: "en",
    route: model,
    outcome: "queued",
  });
  /** 30 posts right under nvidia before the route; `wrong` of them wrong under `model` after it. */
  const probed = (wrong: number, model = GROQ.model) =>
    Array.from({ length: 30 }, (_, i) => [
      probe(i, "2026-12-07T03:00:00Z", true, NVIDIA.model),
      probe(i, "2026-12-09T03:00:00Z", i >= wrong, model),
    ]).flat();
  // The route's own verified rate holds (75 %), so only the probes can speak against it.
  const holding = () => {
    claims = [
      ...claimsOf(NVIDIA.model, 280, 120),
      ...claimsOf(GROQ.model, 150, 50).map((c) => ({
        ...c,
        verification: { ...c.verification, at: "2026-12-09T00:00:00Z" },
      })),
    ];
    ledgerRows = [event("model_route_applied", new Date(APPLIED))];
  };

  it("takes a route back when the posts probed before and after it read worse, as the probes' finding", async () => {
    routes = [stored()];
    holding();
    probeRows = probed(10);
    const r = await runModelRouting({ now: NOW });
    expect(r.withdrawn[0]).toMatch(/tier1: known-answer probes read worse.*10 of 30/);
    expect(routes).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "model_route_unapplied",
      actor: "evaluation:probes",
      before: GROQ,
      after: { order: "configured", pipeline: PIPELINE_VERSION, paired: 30, worse: 10, better: 0 },
    });
  });

  it("keeps the route on a few misses, on too few posts, and on posts another model answered", async () => {
    holding();
    for (const rows of [probed(3), probed(10).slice(0, 2 * 19), probed(10, NVIDIA.model)]) {
      routes = [stored()];
      probeRows = rows;
      const r = await runModelRouting({ now: NOW });
      expect(r.withdrawn).toEqual([]);
      expect(routes).toHaveLength(1);
    }
    expect(events).toEqual([]);
  });

  it("counts a post the routed model could not read, where the heuristic's answer was kept", async () => {
    routes = [stored()];
    holding();
    probeRows = probed(10, "heuristic");
    expect((await runModelRouting({ now: NOW })).withdrawn[0]).toMatch(/known-answer probes/);
    expect(routes).toEqual([]);
  });

  it("compares within one pipeline version only", async () => {
    routes = [stored()];
    holding();
    probeRows = probed(10).map((r) =>
      r.probedAt < APPLIED ? { ...r, pipeline: "drone-osint-v9/2" } : r,
    );
    expect((await runModelRouting({ now: NOW })).withdrawn).toEqual([]);
    expect(routes).toHaveLength(1);
  });

  it("probe brake off: the same probes withdraw nothing", async () => {
    process.env["PROBE_BRAKE"] = "off";
    routes = [stored()];
    holding();
    probeRows = probed(10);
    expect((await runModelRouting({ now: NOW })).withdrawn).toEqual([]);
    expect(routes).toHaveLength(1);
    expect(events).toEqual([]);
  });

  it("does not choose a pair the probes withdrew again until the pipeline version changes", async () => {
    const withdrawn = (pipeline: string): AutonomyEvent => ({
      ...event("model_route_unapplied", new Date(NOW.getTime() - 8 * DAY)),
      actor: "evaluation:probes",
      before: GROQ,
      after: { order: "configured", pipeline },
    });
    // Past the 7-day rest, with the cheaper challenger's evidence as good as ever.
    ledgerRows = [withdrawn(PIPELINE_VERSION)];
    expect(probeBarred(ledgerRows, "tier1", PIPELINE_VERSION)).toEqual(
      new Set([GROQ.provider + "\n" + GROQ.model]),
    );
    expect(probeBarred(ledgerRows, "tier2", PIPELINE_VERSION).size).toBe(0);
    expect((await runModelRouting({ now: NOW })).applied).toEqual([]);
    expect(routes).toEqual([]);

    ledgerRows = [withdrawn("drone-osint-v9/2")];
    expect((await runModelRouting({ now: NOW })).applied).toEqual([`tier1: groq/${GROQ.model}`]);
  });

  it("a withdrawal the loop made itself bars nothing", () => {
    const own: AutonomyEvent = {
      ...event("model_route_unapplied", NOW),
      before: GROQ,
      after: { order: "configured", pipeline: PIPELINE_VERSION },
    };
    expect(probeBarred([own], "tier1", PIPELINE_VERSION).size).toBe(0);
  });
});

function sample(
  pair: typeof NVIDIA,
  durationMs: number,
  n: number,
  at = NOW.getTime() - DAY,
): RouteAttempt[] {
  return Array.from({ length: n }, () => ({
    ...pair,
    durationMs,
    at,
    account: pair.provider,
    tier: "tier1",
    kind: "first",
    band: "≤1k",
    outcome: "success",
    mismatch: false,
    input: 100,
    output: 10,
    weightedInput: 100,
    weightedOutput: 10,
  }));
}
it("switches between free routes on latency, then withdraws on fresh evidence", async () => {
  vi.stubEnv("AI_BUDGET_NVIDIA_TYPE", "free");
  vi.stubEnv("AI_BUDGET_GROQ_TYPE", "free");
  measured = [...sample(NVIDIA, 120000, 100), ...sample(GROQ, 30000, 100)];
  await runModelRouting({ now: NOW });
  expect(routes[0]?.basis).toMatchObject({
    rule: "faster",
    comparison: { faster: true },
    priorOrder: [NVIDIA, GROQ],
  });
  measured.push(
    ...sample(NVIDIA, 120000, 100, NOW.getTime() + 1),
    ...sample(GROQ, 115000, 100, NOW.getTime() + 1),
  );
  await runModelRouting({ now: new Date(NOW.getTime() + DAY) });
  expect(kinds()).toEqual(["model_route_applied", "model_route_unapplied"]);
  expect(routes).toHaveLength(0);
});
it("requires explicit factors on promotion and counts failed spend against a 12x route", async () => {
  for (const provider of ["GROQ", "NVIDIA"]) {
    vi.stubEnv("AI_BUDGET_" + provider + "_WEEKLY_INPUT_TOKENS", "125000000");
    vi.stubEnv("AI_BUDGET_" + provider + "_WEEKLY_OUTPUT_TOKENS", "12500000");
  }
  measured = [
    ...sample(NVIDIA, 120000, 100),
    ...sample(GROQ, 30000, 100).map((s) => ({
      ...s,
      input: 2,
      output: 0,
      weightedInput: 24,
      weightedOutput: 0,
    })),
  ];
  await runModelRouting({ now: NOW });
  expect(routes).toHaveLength(0);
  vi.stubEnv("GROQ_MODEL_MULTIPLIERS", JSON.stringify({ [GROQ.model]: 12 }));
  measured.push({ ...measured.at(-1)!, outcome: "unusable", output: 500, weightedOutput: 6000 });
  await runModelRouting({ now: NOW });
  expect(routes).toHaveLength(0);
  measured.pop();
  await runModelRouting({ now: NOW });
  expect(routes[0]?.basis.rule).toBe("cheaper");
  vi.stubEnv("GROQ_MODEL_MULTIPLIERS", "{}");
  await runModelRouting({ now: new Date(NOW.getTime() + DAY) });
  expect(routes).toHaveLength(0);
});
it("accepts up to 5% estimated calls and never treats missing costs as free", async () => {
  const seed = sample(NVIDIA, 1000, 100);
  const candidate = sample(GROQ, 1000, 100).map((s) => ({ ...s, input: 1 }));
  measured = [...seed, ...candidate];
  for (const row of seed.slice(0, 6)) Object.assign(row, { outcome: "timeout", estimated: true });
  await runModelRouting({ now: NOW });
  expect(routes).toHaveLength(0);
  Object.assign(seed[5]!, { estimated: false, outcome: "success" });
  Object.assign(seed[0]!, { input: null });
  await runModelRouting({ now: NOW });
  expect(routes).toHaveLength(0);
  Object.assign(seed[0]!, { input: 100 });
  await runModelRouting({ now: NOW });
  expect(routes[0]?.basis.incumbent.totals).toMatchObject({
    measured: 95,
    estimated: 5,
    coverage: 0.95,
  });
});
