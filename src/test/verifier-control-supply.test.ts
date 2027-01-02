import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  recordAutonomyEvent: vi.fn(async () => {}),
  chatCompletionOnce: vi.fn(),
}));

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
vi.mock("@/shared/infra/ai-proxy.server", () => ({
  chatCompletionOnce: hoisted.chatCompletionOnce,
}));
vi.mock("@/shared/infra/ai-providers", () => ({
  getAvailableProviders: () => [{ name: "groq" }],
  getProviderModel: () => "reader-model",
}));

import { ENTAILMENT_VERSION } from "@/entities/drone/entailment";
import { stampReaderVotes } from "@/entities/drone/reader-vote";
import { REAL_ERROR_KINDS, type RealErrorKind } from "@/entities/drone/real-error-controls";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import {
  controlCandidates,
  controlNeeds,
  controlStrata,
  decidedStillNeeded,
  planControls,
  STRATUM_MIN,
  supportedCandidates,
  waitingByStratum,
  type ControlAnswer,
  type ControlCandidate,
  type ControlKind,
} from "@/entities/drone/verifier-controls";
import { errorRateUpperBound, AUDIT_BUDGET } from "@/entities/drone/audit";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type {
  ControlRecord,
  PostTextRow,
  VerificationRepo,
} from "@/shared/contracts/verification-repo";
import { setServerServices } from "@/shared/infra/server-services.server";
import { runVerifierControls } from "@/shared/infra/verification/controls.server";

const claim = (over: Record<string, unknown> = {}): SpecClaim =>
  ({
    id: "c1",
    value: 40,
    raw: "40 km",
    source: "Reuters",
    sourceId: "p1",
    date: "2026-11-01",
    evidence: "range of 40 km",
    verification: { state: "verified", checks: [{ kind: "unit_dimension", verdict: "pass" }] },
    ...over,
  }) as unknown as SpecClaim;

const system = (id: string, name: string, claims: SpecClaim[] = []): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "air",
    specs: [{ key: "range", label: "Range", unit: "km", discoveredBy: "ai", claims }],
  }) as unknown as Drone;

const KINDS: ControlKind[] = ["altered", "wrong_system", "true"];
const none = () => ({
  altered: new Set<string>(),
  wrong_system: new Set<string>(),
  true: new Set<string>(),
});

/** One candidate per id, each on its own post, in the stratum `family|language`. */
const candidate = (id: string, post = `post-${id}`, family = "range"): ControlCandidate => ({
  drone: system("d", "D"),
  spec: { key: family, label: family, unit: "km", discoveredBy: "ai", claims: [] },
  claim: claim({ id, sourceId: post }) as ControlCandidate["claim"],
  family,
  language: "en",
});

const rows = (
  n: number,
  verdict: ControlAnswer["verdict"],
  kind: ControlKind,
  family = "range",
): ControlAnswer[] => Array.from({ length: n }, () => ({ verdict, kind, family, language: "en" }));

describe("how far a stratum is from a decision", () => {
  it("needs STRATUM_MIN decided answers and a bound inside the budget, and nothing once it has them", () => {
    const needed = decidedStillNeeded(0, 0);
    // Zero errors in 59 is the first count whose 95 % bound is within 5 %: the budget is not eased.
    expect(needed).toBeGreaterThanOrEqual(STRATUM_MIN);
    expect(errorRateUpperBound(needed, 0)).toBeLessThanOrEqual(AUDIT_BUDGET);
    expect(errorRateUpperBound(needed - 1, 0)).toBeGreaterThan(AUDIT_BUDGET);
    expect(decidedStillNeeded(needed, 0)).toBe(0);
    expect(decidedStillNeeded(95, 0)).toBe(0);
  });

  it("asks for more answers once an error is in the record, and never for fewer", () => {
    const clean = decidedStillNeeded(30, 0);
    const oneWrong = decidedStillNeeded(30, 1);
    expect(oneWrong).toBeGreaterThan(clean);
    expect(errorRateUpperBound(30 + oneWrong, 1)).toBeLessThanOrEqual(AUDIT_BUDGET);
  });

  it("measures each kind of one stratum on its own answers", () => {
    const needs = controlNeeds([
      ...rows(70, "contradicted", "altered"),
      ...rows(5, "supported", "true"),
    ]);
    const n = needs.get("range|en")!;
    expect(n.altered).toBe(0);
    expect(n.true).toBe(decidedStillNeeded(5, 0));
    expect(n.wrong_system).toBe(decidedStillNeeded(0, 0));
  });
});

describe("which controls a run draws", () => {
  const input = (candidates: ControlCandidate[], over = {}) => ({
    candidates,
    asked: none(),
    answered: new Map<string, number>(),
    needs: new Map(),
    postAt: () => 0,
    feasible: () => true,
    limit: 50,
    ...over,
  });

  it("draws a claim already asked as an altered figure again, as another kind", () => {
    const asked = { ...none(), altered: new Set(["a"]) };
    const [pick] = planControls(input([candidate("a")], { asked }));
    expect(pick!.candidate.claim.id).toBe("a");
    expect(pick!.kind).not.toBe("altered");
  });

  it("never draws a claim twice as the same kind, whatever else is asked", () => {
    const asked = { altered: new Set(["a"]), wrong_system: new Set(["a"]), true: new Set(["a"]) };
    expect(planControls(input([candidate("a")], { asked }))).toEqual([]);
    // Over many runs a claim is drawn exactly once per kind: three kinds, three draws, then none.
    const record = none();
    const seen: string[] = [];
    for (let run = 0; run < 5; run++) {
      const picks = planControls(input([candidate("a")], { asked: record }));
      for (const p of picks) {
        seen.push(p.kind);
        record[p.kind].add("a");
      }
    }
    expect(seen.sort()).toEqual([...KINDS].sort());
  });

  it("takes at most one control per post and stops at the limit", () => {
    const sameDay = [candidate("a", "p1"), candidate("b", "p1"), candidate("c", "p2")];
    expect(
      planControls(input(sameDay))
        .map((p) => p.candidate.claim.sourceId)
        .sort(),
    ).toEqual(["p1", "p2"]);
    const many = Array.from({ length: 30 }, (_, i) => candidate(`m${i}`));
    expect(planControls(input(many, { limit: 20 }))).toHaveLength(20);
  });

  it("asks a kind that cannot be built for a claim as the next kind it can", () => {
    const picks = planControls(
      input([candidate("a")], {
        feasible: (_c: unknown, kind: ControlKind) => kind === "true",
      }),
    );
    expect(picks.map((p) => p.kind)).toEqual(["true"]);
  });

  const many = (family: string, n: number) =>
    Array.from({ length: n }, (_, i) => candidate(`${family}-${i}`, `p-${family}-${i}`, family));
  const needs = () =>
    controlNeeds([
      ...rows(80, "contradicted", "altered", "decided"),
      ...rows(80, "supported", "true", "decided"),
      ...rows(80, "contradicted", "wrong_system", "decided"),
      ...rows(30, "contradicted", "altered", "midway"),
      ...rows(30, "supported", "true", "midway"),
      ...rows(30, "contradicted", "wrong_system", "midway"),
    ]);
  const pool = () => [
    ...many("decided", 5),
    ...many("midway", 40),
    ...many("empty", 70),
    // Three verified claims can never carry a stratum to a decision.
    ...many("dust", 3),
  ];

  it("starts with the stratum furthest from a decision that its claims can still carry there", () => {
    const [first] = planControls(input(pool(), { needs: needs(), limit: 1 }));
    expect(first!.candidate.family).toBe("empty");
  });

  it("draws a stratum that cannot be carried to a decision after the ones that can, and one that already holds it last", () => {
    const order = planControls(input(pool(), { needs: needs(), limit: 500 })).map(
      (p) => p.candidate.family,
    );
    // A run's first slots go to strata an answer can still move.
    expect(order.slice(0, 40)).not.toContain("dust");
    expect(order.slice(0, 40)).not.toContain("decided");
    // Every stratum that holds a decision is drawn after every one that does not.
    expect(order.indexOf("decided")).toBeGreaterThan(order.lastIndexOf("dust"));
    expect(order.indexOf("decided")).toBeGreaterThan(order.lastIndexOf("empty"));
    expect(order.indexOf("decided")).toBeGreaterThan(order.lastIndexOf("midway"));
  });

  it("draws where the most uncertain claims wait, among strata equally able to reach a decision", () => {
    const candidates = [...many("a", 70), ...many("b", 70)];
    const waiting = new Map([
      ["a|en", 3],
      ["b|en", 40],
    ]);
    const picks = planControls(input(candidates, { limit: 10, waiting }));
    expect(picks.map((p) => p.candidate.family)).toEqual(Array(10).fill("b"));
    // A stratum that already holds its decision stays last, however many claims wait in it.
    const settled = planControls(
      input([...many("decided", 70), ...many("empty", 70)], {
        needs: needs(),
        limit: 5,
        waiting: new Map([["decided|en", 500]]),
      }),
    );
    expect(settled.map((p) => p.candidate.family)).toEqual(Array(5).fill("empty"));
  });

  it("counts the claims a vote would confirm, and no other uncertain one", () => {
    const read = { verdict: "supported", independence: "checked", version: ENTAILMENT_VERSION };
    const uncertain = (id: string, over: Record<string, unknown> = {}) =>
      claim({
        id,
        sourceId: `p-${id}`,
        verification: { state: "uncertain", checks: [] },
        entailment: read,
        ...over,
      });
    const d = system("d", "D", [
      uncertain("u1"),
      uncertain("u2"),
      uncertain("reviewed", { review: { verdict: "confirmed", at: "2026-11-02", by: "analyst" } }),
      uncertain("unread", { entailment: undefined }),
      uncertain("opposed", { entailment: { ...read, verdict: "not_found" } }),
      uncertain("extractor unknown", { entailment: { ...read, independence: "unknown" } }),
      uncertain("already voted", { entailment: { ...read, vote: true } }),
      claim({ id: "v1", entailment: read }),
    ]);
    expect(waitingByStratum([d])).toEqual(new Map([["range|en", 2]]));
  });

  /** The kinds a stratum is asked, in order, until its altered-figure record can carry a vote. */
  const untilVote = (altered: number, wrong: number, wrongErrors = 0) => {
    const answers = [
      ...rows(altered, "contradicted", "altered", "near"),
      ...rows(wrong - wrongErrors, "contradicted", "wrong_system", "near"),
      ...rows(wrongErrors, "supported", "wrong_system", "near"),
    ];
    const picks = planControls(
      input(many("near", 150), {
        limit: 150,
        needs: controlNeeds(answers),
        answered: new Map([
          ["near|en|altered", altered],
          ["near|en|wrong_system", wrong],
        ]),
        waiting: new Map([["near|en", 9]]),
      }),
    ).map((p) => p.kind);
    let left = decidedStillNeeded(altered, 0);
    return picks.slice(0, picks.findIndex((k) => k === "altered" && --left === 0) + 1);
  };

  it("asks the two kinds a support vote rests on in step, so neither record is short when it is earned", () => {
    const fresh = untilVote(0, 0);
    expect(fresh).not.toContain("true");
    // As many as there are altered figures, less the one that earns the vote - as when all three
    // kinds took turns. With STRATUM_MIN a reader that confuses systems was let through.
    expect(fresh.filter((k) => k === "wrong_system")).toHaveLength(decidedStillNeeded(0, 0) - 1);
    // One that has fallen behind is caught up before the next altered figure.
    const behind = untilVote(47, 15);
    expect(behind.slice(0, 32)).toEqual(Array(32).fill("wrong_system"));
    expect(behind.filter((k) => k === "altered")).toHaveLength(decidedStillNeeded(47, 0));
  });

  it.each([0, 5, 12])(
    "has as many wrong-system answers behind each altered one as a stratum nobody waits for (one error in %i)",
    (every) => {
      // A stratum asked first must not reach its vote on a shorter record than any other would.
      const behindEach = (waiting: Map<string, number>) => {
        const asked = none();
        const answers: ReturnType<typeof rows> = [];
        const wrongAt: number[] = [];
        const wrong = () => answers.filter((r) => r.kind === "wrong_system").length;
        while (wrongAt.length < 59) {
          const picks = planControls(
            input(many("a", 80), {
              asked,
              waiting,
              needs: controlNeeds(answers),
              answered: new Map(
                KINDS.map((k) => [`a|en|${k}`, answers.filter((r) => r.kind === k).length]),
              ),
            }),
          );
          expect(picks.length).toBeGreaterThan(0);
          for (const { candidate: c, kind } of picks) {
            asked[kind].add(c.claim.id);
            const err = kind === "wrong_system" && every && (wrong() + 1) % every === 0;
            answers.push(
              ...rows(1, err || kind === "true" ? "supported" : "contradicted", kind, "a"),
            );
            if (kind === "altered") wrongAt.push(wrong());
          }
        }
        return wrongAt.slice(0, 59);
      };
      const alone = behindEach(new Map());
      behindEach(new Map([["a|en", 9]])).forEach((n, i) =>
        expect(n).toBeGreaterThanOrEqual(alone[i]! - 1),
      );
    },
  );

  it("goes first where a vote confirms the most claims per missing answer, never where it cannot be reached", () => {
    const picks = planControls(
      input([...many("near", 60), ...many("far", 90), ...many("dust", 3)], {
        limit: 20,
        needs: controlNeeds([
          ...rows(50, "contradicted", "altered", "near"),
          ...rows(59, "contradicted", "wrong_system", "near"),
        ]),
        answered: new Map([
          ["near|en|altered", 50],
          ["near|en|wrong_system", 59],
        ]),
        waiting: new Map([
          ["near|en", 10],
          ["far|en", 40],
          ["dust|en", 500],
        ]),
      }),
    ).map((p) => p.candidate.family);
    expect(picks.slice(0, 9)).toEqual(Array(9).fill("near"));
    expect(picks.slice(9)).toEqual(Array(11).fill("far"));
  });

  it("asks the same claims of a stratum in the same sequence, however many claims wait there", () => {
    // The order between strata may follow what waits; the answers a stratum's rate is made of may not.
    const pool = [...many("a", 70), ...many("b", 70)];
    const at = (post: string) => Number(post.split("-").pop());
    const sequence = (waiting: Map<string, number>) =>
      planControls(input(pool, { limit: 140, waiting, postAt: at }))
        .filter((p) => p.candidate.family === "a" && p.kind === "altered")
        .map((p) => p.candidate.claim.id);
    const first = sequence(
      new Map([
        ["a|en", 90],
        ["b|en", 1],
      ]),
    );
    const last = sequence(
      new Map([
        ["a|en", 1],
        ["b|en", 90],
      ]),
    );
    expect(first.length).toBeGreaterThan(20);
    expect(last.slice(0, 40)).toEqual(first.slice(0, 40));
  });

  it("goes on with altered figures when no claim can be asked about another system", () => {
    const picks = planControls(
      input(many("a", 60), {
        limit: 5,
        waiting: new Map([["a|en", 9]]),
        feasible: (_c: unknown, kind: ControlKind) => kind !== "wrong_system",
      }),
    );
    expect(picks.map((p) => p.kind)).toEqual(Array(5).fill("altered"));
  });

  it("counts what the run has drawn, so two equally distant strata share the slots", () => {
    const picks = planControls(input([...many("a", 70), ...many("b", 70)], { limit: 10 }));
    const share = picks.filter((p) => p.candidate.family === "a").length;
    expect(Math.abs(share - (picks.length - share))).toBeLessThanOrEqual(2);
  });

  it("is given only claims a control may be built from", () => {
    const unverified = system("u", "U", [
      claim({ verification: { state: "uncertain", checks: [] } }),
    ]);
    expect(controlCandidates([unverified], new Set())).toEqual([]);
  });
});

describe("uncertain claims the reader supported", () => {
  const read = (over: Record<string, unknown> = {}, claimOver: Record<string, unknown> = {}) =>
    claim({
      id: "u1",
      verification: { state: "uncertain", checks: [{ kind: "unit_dimension", verdict: "pass" }] },
      entailment: {
        verdict: "supported",
        independence: "checked",
        version: ENTAILMENT_VERSION,
        ...over,
      },
      ...claimOver,
    });
  const drawn = (c: SpecClaim) => supportedCandidates([system("d", "D", [c])], new Set());

  it("may be asked with an altered figure, and never as a control that is right as asked", () => {
    const [c] = drawn(read());
    expect(c!.only).toBe("altered");
    const input = {
      candidates: [c!],
      answered: new Map<string, number>(),
      needs: new Map(),
      postAt: () => 0,
      limit: 5,
    };
    // Even where an altered figure cannot be built, it is not asked as another kind.
    expect(
      planControls({ ...input, asked: none(), feasible: (_c, kind) => kind !== "altered" }),
    ).toEqual([]);
    expect(planControls({ ...input, asked: none(), feasible: () => true })[0]!.kind).toBe(
      "altered",
    );
    const asked = { ...none(), altered: new Set(["u1"]) };
    expect(planControls({ ...input, asked, feasible: () => true })).toEqual([]);
  });

  it("are left out when the reader did not support them itself, now and independently", () => {
    expect(drawn(read({ verdict: "uncertain" }))).toEqual([]);
    expect(drawn(read({ verdict: "contradicted" }))).toEqual([]);
    expect(drawn(read({ independence: "unknown" }))).toEqual([]);
    expect(drawn(read({ version: "entailment-1" }))).toEqual([]);
    expect(drawn(read({}, { entailment: undefined }))).toEqual([]);
    // Neither a rejected claim nor a verified one, which controlCandidates already gives.
    for (const state of ["rejected", "verified"])
      expect(
        drawn(
          read(
            {},
            {
              verification: { state, checks: [{ kind: "unit_dimension", verdict: "pass" }] },
            },
          ),
        ),
      ).toEqual([]);
  });

  it("are not given to those who need a claim that is right", () => {
    expect(controlCandidates([system("d", "D", [read()])], new Set())).toEqual([]);
  });
});

describe("a reused claim does not buy a vote", () => {
  const vote = (answers: ControlAnswer[]) => controlStrata(answers)[0]!.votes;

  it("keeps a stratum over budget without its vote however clean the other kinds are", () => {
    // 3 false supports of 40 altered answers: over budget. The same claims, asked again as true
    // and wrong-system controls, answer cleanly; those rows are other kinds' evidence only.
    const answers = [
      ...rows(3, "supported", "altered"),
      ...rows(37, "contradicted", "altered"),
      ...rows(80, "supported", "true"),
      ...rows(80, "contradicted", "wrong_system"),
    ];
    const v = vote(answers);
    expect(v.support).toBe(false);
    expect(v.supportWhy).toContain("over budget");
    // The true controls are clean and earn the objection vote: each kind is judged on its own.
    expect(v.objection).toBe(true);
  });

  it("takes the support vote away when the claims' wrong-system answers run over budget", () => {
    const answers = [
      ...rows(100, "contradicted", "altered"),
      ...rows(STRATUM_MIN - 3, "contradicted", "wrong_system"),
      ...rows(3, "supported", "wrong_system"),
    ];
    expect(vote(answers).support).toBe(false);
  });

  it("does not stamp a vote on a claim in a stratum that lost it", () => {
    const strata = controlStrata([
      ...rows(3, "supported", "altered"),
      ...rows(37, "contradicted", "altered"),
    ]);
    const drone = system("d", "D", [
      claim({
        id: "u1",
        verification: { state: "uncertain", checks: [] },
        entailment: {
          verdict: "supported",
          independence: "checked",
          version: ENTAILMENT_VERSION,
          stratum: { family: "range", language: "en" },
        },
      }),
    ]);
    const { drone: out } = stampReaderVotes(drone, strata, true);
    expect(out.specs[0]!.claims[0]!.entailment?.vote).toBeFalsy();
  });
});

describe("the hourly job, with a claim that was already an altered control", () => {
  const POST = "The Lancet-3 has a range of 40 km, says the maker. The Orlan-10 is slower.";
  const post = (): PostTextRow => ({
    id: "p1",
    text: POST,
    created_at: new Date("2026-11-01T10:00:00Z"),
  });
  const backend = (drones: Drone[]): StorageBackend => ({
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () =>
      ({
        load: async (c: string) => (c === "drones" ? drones.map((doc) => ({ doc, rev: 0 })) : null),
        seed: async () => {},
        put: async () => 1,
        remove: async () => {},
      }) as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  });
  const repo = (seed: ControlRecord[]) => {
    const controls = [...seed];
    const r: VerificationRepo = {
      postsForVerification: async () => [],
      postTexts: async (ids) => [post()].filter((p) => ids.includes(p.id)),
      postsMentioning: async () => [],
      postsFiledUnder: async () => [],
      postsNeverLookedAt: async () => [],
      duplicatesNeverLookedAt: async () => [],
      pageDates: async () => [],
      askedClaimIds: async (v, kind) =>
        controls
          .filter((c) => c.entailmentVersion === v && (!kind || c.kind === kind))
          .map((c) => c.claimId),
      recordControl: async (c) => {
        if (!controls.some((x) => x.claimId === c.claimId && x.kind === c.kind)) controls.push(c);
      },
      controlVerdicts: async (v) =>
        controls
          .filter((c) => c.entailmentVersion === v && c.kind !== "challenger_true")
          .map(({ kind, verdict, family, language }) => ({
            kind: kind as ControlKind,
            verdict,
            family,
            language,
          })),
      realErrorVerdicts: async () =>
        controls.flatMap(({ kind, claimId, sourceId, verdict, model }) =>
          (REAL_ERROR_KINDS as readonly string[]).includes(kind)
            ? [{ kind: kind as RealErrorKind, claimId, sourceId, verdict, model }]
            : [],
        ),
      knownAnswerRows: async () => [],
      challengerVerdicts: async () => [],
      usedToday: async () => ({ input: 0, output: 0 }),
      recordUsage: async () => {},
      emptyExpiredIrrelevantText: async () => 0,
    };
    return { r, controls };
  };
  const asked = (kind: ControlKind): ControlRecord => ({
    kind,
    claimId: "c1",
    droneId: "lancet-3",
    specKey: "range",
    family: "range",
    language: "en",
    sourceId: "p1",
    trueValue: "40 km",
    alteredValue: "160 km",
    askedDroneId: null,
    verdict: "contradicted",
    span: null,
    provider: "groq",
    model: "reader-model",
    entailmentVersion: ENTAILMENT_VERSION,
  });
  const drones = () => [
    system("lancet-3", "Lancet-3", [claim()]),
    system("orlan-10", "Orlan-10"),
    system("shahed-136", "Shahed-136"),
  ];

  beforeEach(() => {
    vi.stubEnv("AI_VERIFIER", "on");
    // No known answer is asked: reader-hold.test.ts covers those.
    vi.stubEnv("READER_HOLD", "off");
    hoisted.chatCompletionOnce.mockResolvedValue({
      ok: true,
      content: JSON.stringify({ answers: [{ ref: "1", verdict: "supported", span: "40 km" }] }),
      usage: { input: 100, output: 10 },
    });
  });
  afterEach(() => {
    setServerServices(null);
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("asks a supported uncertain claim with an altered figure once, and nothing else", async () => {
    const fake = repo([]);
    const uncertain = claim({
      verification: { state: "uncertain", checks: [{ kind: "unit_dimension", verdict: "pass" }] },
      entailment: { verdict: "supported", independence: "checked", version: ENTAILMENT_VERSION },
    });
    setServerServices({
      backend: backend([system("lancet-3", "Lancet-3", [uncertain]), ...drones().slice(1)]),
      verification: fake.r,
    });
    expect((await runVerifierControls()).byKind).toEqual({ altered: 1, true: 0, wrong_system: 0 });
    await runVerifierControls();
    expect(fake.controls.map((c) => c.kind)).toEqual(["altered"]);
  });

  it("asks it again as a kind it has not been, and says there is nothing left once all three are", async () => {
    const fake = repo([asked("altered")]);
    setServerServices({ backend: backend(drones()), verification: fake.r });

    const first = await runVerifierControls();
    expect(first).toMatchObject({ ran: true, asked: 1 });
    expect(first.byKind.altered).toBe(0);

    // The post is one post: a second run in the same hour may ask the last kind.
    const second = await runVerifierControls();
    expect(second).toMatchObject({ ran: true, asked: 1 });
    expect(fake.controls.map((c) => c.kind).sort()).toEqual(["altered", "true", "wrong_system"]);

    // With the vote's controls all asked, the post is free for one shaped like a real error. It is
    // stored as its own kind and counted apart: nothing a vote is made of moves.
    const third = await runVerifierControls();
    expect(third).toMatchObject({
      ran: true,
      asked: 0,
      falseSupports: 0,
      byKind: { altered: 0, true: 0, wrong_system: 0 },
      realErrors: { asked: 1, supported: 1 },
    });
    expect(fake.controls[3]).toMatchObject({
      kind: "wrong_attribute",
      claimId: "c1",
      alteredValue: "40 km",
      askedAttribute: "Detection range",
      askedDroneId: null,
    });

    const fourth = await runVerifierControls();
    expect(fourth).toMatchObject({ ran: true, asked: 0, reason: "no claim to control" });
    expect(fake.controls).toHaveLength(4);
  });

  const allThree = () => [asked("altered"), asked("wrong_system"), asked("true")];

  it("loads no post for a real-error control until the vote's controls are asked", async () => {
    // The vote's order reads the languages of the posts at hand, so one loaded early would move it.
    const fake = repo(allThree());
    const loaded: string[][] = [];
    const events: string[] = [];
    const postTexts = fake.r.postTexts;
    fake.r.postTexts = async (ids) => {
      loaded.push([...ids]);
      events.push("load");
      return (await postTexts(["p1"])).flatMap((p) => ids.map((id) => ({ ...p, id })));
    };
    const record = fake.r.recordControl;
    fake.r.recordControl = async (c) => {
      events.push(c.kind);
      return record(c);
    };
    const other = claim({ id: "c2", sourceId: "p2" });
    setServerServices({
      backend: backend([system("lancet-3", "Lancet-3", [claim(), other]), ...drones().slice(1)]),
      verification: fake.r,
    });
    expect(await runVerifierControls()).toMatchObject({ asked: 1, realErrors: { asked: 1 } });
    expect(loaded[0]).toEqual(["p2"]);
    expect(events).toEqual([
      "load",
      expect.stringMatching(/altered|true|wrong_system/),
      "load",
      "wrong_attribute",
    ]);
  });

  it("leaves the second half of the day's tokens to the vote's controls", async () => {
    const fake = repo(allThree());
    fake.r.usedToday = async () => ({ input: 0, output: 480_000 });
    setServerServices({ backend: backend(drones()), verification: fake.r });
    const held = await runVerifierControls();
    expect(held).toMatchObject({ asked: 0, realErrors: { asked: 0 } });
    // The run says they were left, and why: "asked every control due" would hide it.
    expect(held.reason).toContain("1 real-error control(s) left for later: they stop at 50 % of");
    expect(held.reason).not.toContain("every control due");

    const fresh = repo([]);
    fresh.r.usedToday = fake.r.usedToday;
    setServerServices({ backend: backend(drones()), verification: fresh.r });
    const partly = await runVerifierControls();
    expect(partly).toMatchObject({ asked: 1, realErrors: { asked: 0 } });
    // The run's one post was asked for a vote, so no real-error control was due.
    expect(partly.reason).toContain("asked every control due");
  });

  it("goes on asking about another system in the post when every kind has 100 answers", async () => {
    const answered = (kind: ControlRecord["kind"], n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...asked("altered"),
        kind,
        claimId: `${kind}-${i}`,
        sourceId: `${kind}-${i}`,
      }));
    const run = async (named: number) => {
      const fake = repo([
        ...allThree(),
        ...answered("wrong_attribute", 100),
        ...answered("one_off", 100),
        ...answered("named_system", named),
      ]);
      fake.r.postTexts = async (ids) =>
        [
          {
            ...post(),
            text: "The Lancet-3 has a range of 40 km, says the maker. It was shown in May. The Orlan-10 is slower.",
          },
        ].filter((p) => ids.includes(p.id));
      const named40 = claim({ evidence: "The Lancet-3 has a range of 40 km" });
      setServerServices({
        backend: backend([system("lancet-3", "Lancet-3", [named40]), ...drones().slice(1)]),
        verification: fake.r,
      });
      const { realErrors } = await runVerifierControls();
      return { asked: realErrors.asked, last: fake.controls.at(-1)!.claimId };
    };
    expect(await run(100)).toEqual({ asked: 1, last: "c1" });
    expect(await run(300)).toEqual({ asked: 0, last: "named_system-299" });
  });

  it("counts only the real-error controls still left when the limit comes between two", async () => {
    const ids = ["c1", "c2", "c3"];
    const claims = ids.map((id) => claim({ id, sourceId: `p-${id}` }));
    const fake = repo(ids.flatMap((claimId) => allThree().map((a) => ({ ...a, claimId }))));
    const postTexts = fake.r.postTexts;
    fake.r.postTexts = async (wanted) =>
      (await postTexts(["p1"])).flatMap((p) => wanted.map((id) => ({ ...p, id })));
    const record = fake.r.recordControl;
    let answered = 0;
    fake.r.recordControl = async (c) => {
      answered++;
      return record(c);
    };
    fake.r.usedToday = async () => ({ input: 0, output: answered ? 480_000 : 0 });
    setServerServices({
      backend: backend([system("lancet-3", "Lancet-3", claims), ...drones().slice(1)]),
      verification: fake.r,
    });
    const run = await runVerifierControls();
    expect(run).toMatchObject({ asked: 0, realErrors: { asked: 1 } });
    expect(run.reason).toContain("; 2 real-error control(s) left for later");
  });
});
