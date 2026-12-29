import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  recordAutonomyEvent: vi.fn(async (_e: unknown) => "event"),
  cap: { value: 10 },
  external: [] as unknown[],
  ask: vi.fn(),
}));

vi.mock("@/shared/infra/ai-proxy.server", () => ({ chatCompletionOnce: hoisted.ask }));
vi.mock("@/shared/infra/loop-budget.server", () => ({ outputStop: async () => undefined }));

vi.mock("@/shared/infra/postgres/db.server", () => ({
  dbConfigured: () => false,
  db: () => {
    throw new Error("the database driver must not be touched");
  },
}));
vi.mock("@/shared/infra/autonomy/ledger.server", () => ({
  recordAutonomyEvent: hoisted.recordAutonomyEvent,
  recordVerificationRunEvent: vi.fn(async () => {}),
}));
vi.mock("@/shared/infra/autonomy/loop-cap.server", () => ({
  readLoopCap: async () => ({
    cap: hoisted.cap.value,
    survived: 0,
    reversalRate: null,
    reason: "",
  }),
}));
vi.mock("@/shared/infra/evaluation/external-answers.server", () => ({
  externalProbeFixtures: async () => hoisted.external,
}));

import { claimCounts, claimGrade, readerHolds } from "@/entities/drone/claim-review";
import { consensus } from "@/entities/drone/consensus";
import { ENTAILMENT_VERSION } from "@/entities/drone/entailment";
import {
  KNOWN_ANSWERS_ENOUGH,
  knownAnswers,
  knownControlId,
  knownStandings,
  planKnownAnswers,
  type KnownAnswerRow,
  type KnownPost,
  type KnownStanding,
} from "@/entities/drone/known-answers";
import { applyHolds, planHolds, releaseHold } from "@/entities/drone/reader-hold";
import type { ClaimEntailment, Drone, SpecClaim, VerificationState } from "@/entities/drone/types";
import { claimReason } from "@/entities/drone/unconfirmed-reason";
import { groundAgainst, pickStands } from "@/entities/drone/contradiction-grounds";
import { controlCandidates } from "@/entities/drone/verifier-controls";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { loadProbeFixtures } from "@/shared/infra/evaluation/probe-fixtures.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import {
  askKnownAnswers,
  KNOWN_ANSWERS_PER_RUN,
  stampHolds,
  undoReaderHold,
} from "@/shared/infra/verification/reader-hold.server";
import type { ControlRecord } from "@/shared/contracts/verification-repo";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

const AT = "2026-12-29T00:00:00.000Z";

const reading = (over: Partial<ClaimEntailment> = {}): ClaimEntailment => ({
  verdict: "contradicted",
  span: "its range is 90 km",
  provider: "nvidia",
  model: "nvidia/nemotron-3.5",
  independence: "checked",
  textHash: "h",
  claimFingerprint: "f1",
  version: ENTAILMENT_VERSION,
  at: AT,
  ...over,
});

const claim = (
  id: string,
  over: Partial<SpecClaim> = {},
  state: VerificationState = "verified",
): SpecClaim => ({
  id,
  value: 40,
  source: `outlet-${id}`,
  sourceId: `post-${id}`,
  date: AT,
  evidence: "range of 40 km",
  verification: {
    state,
    checks: [
      {
        id: "u",
        kind: "unit_dimension",
        verdict: "pass",
        applicable: true,
        verifierVersion: "test",
        at: AT,
      },
    ],
    confidence: 0.8,
    coverage: 1,
    independentSources: 1,
    verifierVersion: "test",
    at: AT,
  },
  entailment: reading(),
  ...over,
});

const drone = (...claims: SpecClaim[]): Drone =>
  ({
    id: "lancet-3",
    name: "Lancet-3",
    aliases: [],
    domain: "air",
    specs: [{ key: "range_max", label: "Range", unit: "km", discoveredBy: "ai", claims }],
  }) as unknown as Drone;

const standing = (status: KnownStanding["status"], family = "nemotron"): KnownStanding => ({
  family,
  asked: 70,
  supported: 70,
  falseObjections: 0,
  missed: 0,
  bound: 0.04,
  status,
});

const hold = (d: Drone, status: KnownStanding["status"] = "earned", cap = 10, enabled = true) => {
  const plan = planHolds([d], [standing(status)], { enabled, cap });
  return { plan, d: applyHolds(d, new Map(plan.changes.map((c) => [c.claimId, c])), AT) };
};
const first = (d: Drone) => d.specs[0]!.claims[0]!;

describe("a hold on a verified value", () => {
  it("makes it unconfirmed and leaves it counted, with the verifier's verdict as it was", () => {
    const held = first(hold(drone(claim("a"))).d);
    expect(readerHolds(held)).toBe(true);
    expect(claimGrade(held)).toBe("unconfirmed");
    expect(claimCounts(held)).toBe(true);
    expect(held.verification!.state).toBe("verified");
    expect(claimReason(held)!.why).toContain("second reader");
  });

  it("lets a confirmed figure stand in its place", () => {
    const d = hold(
      drone(claim("a"), claim("b", { entailment: reading({ verdict: "supported" }) })),
    ).d;
    expect(consensus(d.specs[0]!)).toMatchObject({ unconfirmedClaims: 1 });
  });

  it("stays among the claims the reader's true controls are drawn from", () => {
    const { d } = hold(drone(claim("a")));
    expect(controlCandidates([d], new Set()).map((c) => c.claim.id)).toEqual(["a"]);
  });

  it.each([
    ["not found", claim("a", { entailment: reading({ verdict: "not_found" }) })],
    ["contradicted without a passage", claim("a", { entailment: reading({ span: "" }) })],
    ["read by its own extractor", claim("a", { entailment: reading({ independence: "unknown" }) })],
    [
      "confirmed by an analyst",
      claim("a", { review: { verdict: "confirmed", at: AT, by: "analyst" } }),
    ],
    ["uncertain already", claim("a", {}, "uncertain")],
    ["a reference's own entry", claim("a", { extractionEngine: "reference" })],
  ])("is not set on a claim that is %s", (_what, c) => {
    expect(hold(drone(c)).plan.changes).toEqual([]);
  });

  it("needs a reader that earned it on known answers", () => {
    for (const status of ["too_few", "over"] as const) {
      const { plan } = hold(drone(claim("a")), status);
      expect(plan).toMatchObject({ changes: [], unearned: 1 });
    }
  });

  it("holds no more than the cap allows, and says how many wait", () => {
    const { plan } = hold(drone(claim("a"), claim("b"), claim("c")), "earned", 2);
    expect(plan.changes).toHaveLength(2);
    expect(plan.capped).toBe(1);
  });

  it("is released when the reader proves over budget or the switch goes off, not for want of answers", () => {
    const { d } = hold(drone(claim("a")));
    expect(hold(d, "too_few").plan.changes).toEqual([]);
    for (const gone of [hold(d, "over"), hold(d, "earned", 10, false)]) {
      expect(gone.plan.changes).toMatchObject([{ action: "released" }]);
      expect(claimGrade(first(gone.d))).toBe("confirmed");
    }
  });

  it("stays through a new reading that contradicts it too, where that reader has earned it", () => {
    const held = first(hold(drone(claim("a"))).d);
    const again = drone({ ...held, entailment: reading({ claimFingerprint: "f2" }) });
    const moved = hold(again, "earned", 0);
    expect(moved.plan.changes).toMatchObject([{ action: "moved" }]);
    expect(claimGrade(first(moved.d))).toBe("unconfirmed");
    expect(hold(moved.d).plan.changes).toEqual([]);

    const other = drone({ ...held, entailment: reading({ model: "deeprelay/glm-5.3-flash" }) });
    const both = [standing("earned"), standing("too_few", "glm")];
    expect(planHolds([other], both, { enabled: true, cap: 10 }).changes).toMatchObject([
      { action: "released" },
    ]);
  });

  it("is no ground to set the report aside in a dispute, which would outlive it", () => {
    const confirmed = claim("b", { value: 90, entailment: reading({ verdict: "supported" }) });
    const d = hold(drone(claim("a"), confirmed)).d;
    const [held, picked] = d.specs[0]!.claims as [SpecClaim, SpecClaim];
    expect(groundAgainst(d.specs[0]!, picked, held, [picked, held])).toBeUndefined();
    expect(pickStands(held)).toBe(false);
  });

  it("ends at once when the reading behind it changes, and the marker goes at the next run", () => {
    const held = first(hold(drone(claim("a"))).d);
    const again = drone({ ...held, entailment: reading({ verdict: "supported" }) });
    expect(claimGrade(first(again))).toBe("confirmed");
    expect(first(hold(again).d).readerHold).toBeUndefined();
  });

  it("is not set again on what the owner released, unless the claim changes", () => {
    const { d } = hold(drone(claim("a")));
    const released = releaseHold(d, "a", AT);
    expect(claimGrade(first(released))).toBe("confirmed");
    expect(hold(released).plan.changes).toEqual([]);
    const changed = drone({ ...first(released), entailment: reading({ claimFingerprint: "f2" }) });
    expect(claimGrade(first(hold(changed).d))).toBe("unconfirmed");
  });
});

const post = (id: string, value = 40, system = "Lancet"): KnownPost => ({
  id,
  text: `${id}: The ${system} has a range of ${value} km.`,
  expect: [{ semantic: "range.max", value, unit: "km" }],
  expectNames: [system],
});
const posts = (n: number) => Array.from({ length: n }, (_, i) => post(`p${i}`));
const rows = (list: ReturnType<typeof knownAnswers>, objections = 0): KnownAnswerRow[] =>
  list.map((a, i) => ({
    claimId: knownControlId(a, "nvidia/nemotron-3.5"),
    verdict: i < objections ? "contradicted" : "supported",
    model: "nvidia/nemotron-3.5",
  }));

describe("the reader's record on known answers", () => {
  it("earns the hold at 59 clean answers and not at 58", () => {
    const of = (n: number) => {
      const list = knownAnswers(posts(n));
      return knownStandings(rows(list), list)[0]!.status;
    };
    expect(of(58)).toBe("too_few");
    expect(of(59)).toBe("earned");
  });

  it("is over budget when more than 5 % of its answers contradict a right one", () => {
    const list = knownAnswers(posts(60));
    expect(knownStandings(rows(list, 6), list)[0]).toMatchObject({
      status: "over",
      falseObjections: 6,
    });
  });

  it("forgets an answer that was corrected or taken back", () => {
    const list = knownAnswers(posts(60));
    const corrected = knownAnswers([post("p0", 55), ...posts(60).slice(1)]);
    expect(knownStandings(rows(list), corrected)[0]!.asked).toBe(59);
  });

  it("asks a family each answer once, one a post, and stops when it has enough", () => {
    const list = knownAnswers(posts(KNOWN_ANSWERS_ENOUGH + 20));
    const asked = new Set(rows(list.slice(0, KNOWN_ANSWERS_ENOUGH - 3)).map((r) => r.claimId));
    const plan = planKnownAnswers(list, asked, "nvidia/nemotron-3.5", 10, "earned");
    expect(plan).toHaveLength(3);
    expect(plan.some((a) => asked.has(knownControlId(a, "nvidia/nemotron-3.5")))).toBe(false);
    expect(planKnownAnswers(list, asked, "deeprelay/glm-5.3-flash", 10)).toHaveLength(10);
  });

  it("asks on past that where the record says neither", () => {
    const list = knownAnswers(posts(KNOWN_ANSWERS_ENOUGH + 20));
    const got = rows(list.slice(0, KNOWN_ANSWERS_ENOUGH), 3);
    const { status } = knownStandings(got, list)[0]!;
    expect(status).toBe("too_few");
    const asked = new Set(got.map((r) => r.claimId));
    expect(planKnownAnswers(list, asked, "nvidia/nemotron-3.5", 10, status)).toHaveLength(10);
    expect(planKnownAnswers(list, asked, "nvidia/nemotron-3.5", 10, "over")).toHaveLength(0);
  });

  it("has enough answers in the git corpus for a reader to earn it", () => {
    const list = knownAnswers(loadProbeFixtures().filter((f) => f.kind === "positive"));
    expect(list.length).toBeGreaterThan(KNOWN_ANSWERS_ENOUGH);
    expect(new Set(list.map((a) => a.id)).size).toBe(list.length);
  });
});

describe("the hold on the server", () => {
  const puts: Drone[] = [];
  const recorded: ControlRecord[] = [];
  const answers = knownAnswers(posts(70));
  const start = async (d: Drone, known: KnownAnswerRow[]) => {
    puts.length = 0;
    recorded.length = 0;
    const store = {
      load: async (c: string) => (c === "drones" ? [{ doc: d, rev: 0 }] : null),
      seed: async () => {},
      put: async (_c: string, doc: Drone) => {
        puts.push(doc);
        return 1;
      },
      remove: async () => {},
    } as unknown as ServerDocumentStore;
    setServerServices({
      backend: {
        kind: "postgres",
        capabilities: { revisions: true, sql: true },
        serverStorage: true,
        documents: async () => store,
        archiveCounts: async () => null,
      } as StorageBackend,
      verification: {
        knownAnswerRows: async () => known,
        recordUsage: async () => {},
        recordControl: async (c: ControlRecord) => void recorded.push(c),
      } as never,
    });
    const drones = new LocalDroneRepository();
    await drones.attach(store);
    return drones;
  };
  const events = () =>
    hoisted.recordAutonomyEvent.mock.calls.map((c) => c[0] as Record<string, unknown>);

  beforeEach(() => {
    hoisted.external = posts(70);
    hoisted.cap.value = 10;
  });
  afterEach(() => {
    setServerServices(null);
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("writes the hold and one ledger row the owner can undo", async () => {
    await stampHolds(await start(drone(claim("a")), rows(answers)));
    expect(claimGrade(first(puts[0]!))).toBe("unconfirmed");
    expect(events()).toMatchObject([
      {
        action: "entailment_hold_applied",
        targetId: "lancet-3/range_max/a",
        before: { grade: "confirmed" },
        after: { grade: "unconfirmed", span: "its range is 90 km" },
        reversible: true,
      },
    ]);
  });

  it("holds nothing on too few known answers, under a cap of none, or with the switch off", async () => {
    await stampHolds(await start(drone(claim("a")), rows(answers.slice(0, 30))));
    hoisted.cap.value = 0;
    await stampHolds(await start(drone(claim("a")), rows(answers)));
    hoisted.cap.value = 10;
    vi.stubEnv("READER_HOLD", "off");
    await stampHolds(await start(drone(claim("a")), rows(answers)));
    expect(puts).toEqual([]);
    expect(events()).toEqual([]);
  });

  it("releases every hold with the switch off, whatever the cap", async () => {
    const { d } = hold(drone(claim("a"), claim("b")));
    hoisted.cap.value = 0;
    vi.stubEnv("READER_HOLD", "off");
    await stampHolds(await start(d, rows(answers)));
    expect(events().map((e) => e["action"])).toEqual([
      "entailment_hold_released",
      "entailment_hold_released",
    ]);
    expect(claimGrade(first(puts.at(-1)!))).toBe("confirmed");
  });

  it("asks the reader with contradictions waiting first, each answer as it is", async () => {
    hoisted.ask.mockResolvedValue({
      ok: true,
      content: JSON.stringify({ answers: [{ ref: "1", verdict: "not_found" }] }),
      usage: { input: 10, output: 5 },
    });
    const drones = await start(drone(claim("a")), []);
    const run = await askKnownAnswers(drones.list(), [
      { provider: "deeprelay", model: "deeprelay/glm-5.3-flash" },
      { provider: "nvidia", model: "nvidia/nemotron-3.5" },
    ]);
    expect(run).toMatchObject({ asked: KNOWN_ANSWERS_PER_RUN, contradicted: 0 });
    expect(new Set(recorded.map((c) => c.model))).toEqual(new Set(["nvidia/nemotron-3.5"]));
    for (const c of recorded) {
      expect(c).toMatchObject({ kind: "known_answer", askedDroneId: null });
      expect(c.claimId).toMatch(/^known:.+@nemotron$/);
      expect(c.alteredValue).toBe(c.trueValue);
    }
  });

  it("leaves a reader that fails for the next run and goes on with the other", async () => {
    hoisted.ask.mockImplementation(async (o: { provider: string }) =>
      o.provider === "nvidia"
        ? { ok: false, outage: true, error: "down" }
        : { ok: true, content: JSON.stringify({ answers: [] }), usage: { input: 1, output: 1 } },
    );
    const drones = await start(drone(claim("a")), []);
    await askKnownAnswers(drones.list(), [
      { provider: "nvidia", model: "nvidia/nemotron-3.5" },
      { provider: "deeprelay", model: "deeprelay/glm-5.3-flash" },
    ]);
    expect(recorded).toHaveLength(KNOWN_ANSWERS_PER_RUN);
    expect(hoisted.ask).toHaveBeenCalledTimes(KNOWN_ANSWERS_PER_RUN + 1);
  });

  it("goes past a question a reader fails on, and asks it last the next time", async () => {
    const good = { ok: true, content: "{}", usage: { input: 1, output: 1 } };
    hoisted.ask.mockResolvedValueOnce({ ok: false, outage: false, error: "stalled" });
    hoisted.ask.mockResolvedValue(good);
    const nemotron = [{ provider: "nvidia", model: "nvidia/nemotron-3.5" }];
    await askKnownAnswers((await start(drone(claim("a")), [])).list(), nemotron);
    expect(recorded).toHaveLength(KNOWN_ANSWERS_PER_RUN - 1);
    const failed = hoisted.ask.mock.calls[0]![0].prompt;
    hoisted.ask.mockClear();
    await askKnownAnswers((await start(drone(claim("a")), [])).list(), nemotron);
    expect(hoisted.ask.mock.calls.map(([o]) => o.prompt)).not.toContain(failed);
  });

  it("undoes one hold for the owner, and only a hold that stands", async () => {
    const { d } = hold(drone(claim("a")));
    await start(d, rows(answers));
    expect(await undoReaderHold("lancet-3/range_max/a")).toMatchObject({ withdrawn: true });
    expect(claimGrade(first(puts.at(-1)!))).toBe("confirmed");
    expect(events()).toMatchObject([
      {
        action: "entailment_hold_released",
        actorKind: "analyst",
        targetId: "lancet-3/range_max/a",
      },
    ]);
    await start(drone(claim("a")), rows(answers));
    expect(await undoReaderHold("lancet-3/range_max/a")).toMatchObject({ withdrawn: false });
    expect(await undoReaderHold("lancet-3/range_max/gone")).toMatchObject({ withdrawn: false });
  });
});
