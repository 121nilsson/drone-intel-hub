import { beforeEach, describe, expect, it, vi } from "vitest";
import { admitProposal, PROPOSAL_APPLIERS } from "@/shared/infra/proposals/admit";
import type { ModelRoute } from "@/shared/contracts/model-route-repo";
import { setServerServices } from "@/shared/infra/server-services.server";
import {
  applyModelRoute,
  withdrawModelRoute,
} from "@/shared/infra/proposals/model-route-apply.server";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { ModelRouteBasis } from "@/entities/drone/model-yield";
import { finderOf } from "@/shared/infra/autonomy/finders";

const NOW = new Date("2026-12-11T00:00:00Z");
const draft = (over: Record<string, unknown> = {}) => ({
  kind: "model_route",
  target: "tier1",
  payload: { tier: "tier1", provider: "groq", model: "openai/gpt-oss-20b" },
  rationale: "cheaper and not worse",
  evidence: [{ candidateId: "tier1:groq/x", source: "claims", span: "numbers" }],
  proposedBy: "heuristic",
  ...over,
});
const payload = (over: Record<string, unknown>) => ({
  tier: "tier1",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  ...over,
});

describe("model_route applier", () => {
  it("is registered, and assigns low risk whatever the proposer says", () => {
    expect(PROPOSAL_APPLIERS.model_route).toBeDefined();
    const r = admitProposal(draft({ risk: "high" }), NOW);
    expect(r.ok && r.proposal.risk).toBe("low");
  });

  it("refuses an unknown tier, an unknown provider and an unsafe model", () => {
    expect(
      admitProposal(draft({ target: "tier3", payload: payload({ tier: "tier3" }) }), NOW).ok,
    ).toBe(false);
    expect(admitProposal(draft({ payload: payload({ provider: "evil" }) }), NOW).ok).toBe(false);
    for (const model of [
      "x y",
      "a;rm -rf",
      "http://evil/x",
      "../x",
      "",
      "a".repeat(101),
      "m\u0000",
      5,
    ])
      expect(admitProposal(draft({ payload: payload({ model }) }), NOW).ok).toBe(false);
  });

  it("refuses extra or missing payload keys and a target that is not the tier", () => {
    expect(admitProposal(draft({ payload: payload({ baseUrl: "https://evil" }) }), NOW).ok).toBe(
      false,
    );
    expect(admitProposal(draft({ payload: { tier: "tier1", provider: "groq" } }), NOW).ok).toBe(
      false,
    );
    expect(admitProposal(draft({ target: "tier2" }), NOW).ok).toBe(false);
  });
});

const basis: ModelRouteBasis = {
  windowDays: 30,
  rule: "cheaper",
  challenger: {
    provider: "groq",
    model: "openai/gpt-oss-20b",
    n: 300,
    rate: 0.7,
    lower: 0.65,
    upper: 0.75,
    cost: null,
  },
  incumbent: {
    provider: "nvidia",
    model: "nvidia/nemotron-3-super-120b-a12b",
    n: 300,
    rate: 0.7,
    lower: 0.65,
    upper: 0.75,
    cost: null,
  },
};

describe("model route apply and withdrawal", () => {
  let rows: ModelRoute[];
  let events: Record<string, unknown>[];
  beforeEach(() => {
    rows = [];
    events = [];
    process.env["NVIDIA_API_KEY"] = "k1";
    process.env["GROQ_API_KEY"] = "k2";
    delete process.env["MODEL_ROUTE"];
    setServerServices({
      backend: { capabilities: { sql: true } } as never,
      modelRoutes: {
        all: async () => rows,
        put: async (r) => void (rows = [r]),
        remove: async () => void (rows = []),
      },
      ledger: {
        append: async (e: object) => (
          events.push(e as Record<string, unknown>),
          `e${events.length}`
        ),
        markReversed: vi.fn(async () => {}),
        byActions: async () => [] as AutonomyEvent[],
        recent: async () => [],
        page: async () => ({ events: [], nextCursor: null }),
        countsByAction: async () => ({}),
        pruneHeartbeats: async () => {},
      },
    });
  });

  const admitted = () => {
    const r = admitProposal(draft(), NOW);
    if (!r.ok) throw new Error(r.reason);
    return r.proposal;
  };

  it("writes the route with its basis and previous pair, and the ledger event", async () => {
    const r = await applyModelRoute(admitted(), {
      basis,
      previous: {
        provider: "nvidia",
        model: "nvidia/nemotron-3-super-120b-a12b",
        rate: 0.7,
        n: 300,
      },
      now: NOW,
    });
    expect(r.ok).toBe(true);
    expect(rows[0]).toMatchObject({
      tier: "tier1",
      provider: "groq",
      basis,
      appliedAt: NOW.toISOString(),
    });
    expect(rows[0]!.previous?.provider).toBe("nvidia");
    expect(events.map((e) => e["action"])).toEqual(["model_route_applied"]);
  });

  it("re-validates against the live chain: a pair the environment does not configure is refused", async () => {
    delete process.env["GROQ_API_KEY"];
    const r = await applyModelRoute(admitted(), { basis, previous: null, now: NOW });
    expect(r.ok).toBe(false);
    expect(rows).toEqual([]);
    expect(events).toEqual([]);
  });

  it("is refused with the switch off", async () => {
    process.env["MODEL_ROUTE"] = "off";
    const r = await applyModelRoute(admitted(), { basis, previous: null, now: NOW });
    expect(r.ok).toBe(false);
    expect(rows).toEqual([]);
    delete process.env["MODEL_ROUTE"];
  });

  it("a withdrawal deletes the row and writes its ledger event", async () => {
    await applyModelRoute(admitted(), { basis, previous: null, now: NOW });
    await withdrawModelRoute(rows[0]!, "its pair left the chain");
    expect(rows).toEqual([]);
    expect(events.map((e) => e["action"])).toEqual([
      "model_route_applied",
      "model_route_unapplied",
    ]);
    expect(events[1]).toMatchObject({ actor: "evaluation:routes", after: { order: "configured" } });
  });

  it("a withdrawal someone else found carries that finder and what it rested on", async () => {
    await applyModelRoute(admitted(), { basis, previous: null, now: NOW });
    await withdrawModelRoute(rows[0]!, "the probes read worse", {
      actor: "evaluation:probes",
      evidence: { pipeline: "v/1", paired: 30, worse: 9, better: 0, p: 0.002 },
    });
    expect(rows).toEqual([]);
    expect(events[1]).toMatchObject({
      action: "model_route_unapplied",
      actor: "evaluation:probes",
      before: { provider: "groq" },
      after: { order: "configured", pipeline: "v/1", paired: 30, worse: 9 },
    });
    expect(
      finderOf(events[1] as { actor: string; actorKind: "system" }, {
        actor: "evaluation:routes",
      }),
    ).toBe("probe");
  });
});
