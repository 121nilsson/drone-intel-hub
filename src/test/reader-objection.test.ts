import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  db: vi.fn(() => {
    throw new Error("the database driver must not be touched");
  }),
  recordAutonomyEvent: vi.fn(async (_e: unknown) => {}),
  chatCompletionOnce: vi.fn(),
}));

vi.mock("@/shared/infra/postgres/db.server", () => ({
  dbConfigured: () => false,
  db: hoisted.db,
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

import { claimCounts, claimGrade, readerObjects } from "@/entities/drone/claim-review";
import { consensus } from "@/entities/drone/consensus";
import { ENTAILMENT_VERSION, readEntailmentReply } from "@/entities/drone/entailment";
import { stampReaderVotes } from "@/entities/drone/reader-vote";
import type {
  ClaimEntailment,
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationState,
} from "@/entities/drone/types";
import {
  controlStrata,
  STRATUM_MIN,
  type ControlAnswer,
  type ControlKind,
} from "@/entities/drone/verifier-controls";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import { setServerServices } from "@/shared/infra/server-services.server";
import { runEntailment } from "@/shared/infra/verification/entailment.server";

const verification = (state: VerificationState): ClaimVerification => ({
  state,
  checks: [],
  confidence: 0.8,
  coverage: 1,
  independentSources: 1,
  verifierVersion: "test",
  at: "2026-10-01T00:00:00.000Z",
});

const reading = (over: Partial<ClaimEntailment> = {}): ClaimEntailment => ({
  verdict: "contradicted",
  span: "its range is 90 km",
  provider: "nvidia",
  model: "reader",
  independence: "checked",
  textHash: "h",
  version: ENTAILMENT_VERSION,
  at: "2026-10-01T00:00:00.000Z",
  stratum: { family: "range", language: "en" },
  ...over,
});

const claim = (
  id: string,
  value: number,
  state: VerificationState,
  entailment?: ClaimEntailment,
  over: Partial<SpecClaim> = {},
): SpecClaim => ({
  id,
  value,
  source: `outlet-${id}`,
  date: "2026-01-01T00:00:00.000Z",
  evidence: `range of ${value} km`,
  verification: verification(state),
  ...(entailment ? { entailment } : {}),
  ...over,
});

const spec = (...claims: SpecClaim[]): SpecAttribute => ({
  key: "range_max",
  label: "Range",
  unit: "km",
  discoveredBy: "ai",
  claims,
});

const drone = (s: SpecAttribute): Drone =>
  ({
    id: "lancet-3",
    name: "Lancet-3",
    aliases: [],
    domain: "air",
    specs: [s],
  }) as unknown as Drone;

const answers = (
  n: number,
  verdict: ControlAnswer["verdict"],
  kind: ControlKind,
): ControlAnswer[] =>
  Array.from({ length: n }, () => ({ verdict, kind, family: "range", language: "en" }));

/** A range/en stratum whose true controls are within budget, and one where they are not. */
const earned = controlStrata([...answers(100, "supported", "true")]);
const unearned = controlStrata([
  ...answers(STRATUM_MIN, "supported", "true"),
  ...answers(6, "contradicted", "true"),
]);

const stampOne = (c: SpecClaim, strata = earned, enabled = true) =>
  stampReaderVotes(drone(spec(c)), strata, enabled).drone.specs[0]!.claims[0]!;

describe("the second reader's objection", () => {
  it("removes an uncertain claim from the count when it contradicts it, quoting the post", () => {
    const stamped = stampOne(claim("a", 40, "uncertain", reading()));
    expect(stamped.entailment!.objection).toBe(true);
    expect(readerObjects(stamped)).toBe(true);
    expect(claimCounts(stamped)).toBe(false);
    // The claim is still on the record, with the passage the reader gave.
    expect(stamped.entailment!.span).toBe("its range is 90 km");
  });

  it("does not move consensus for a figure it removed", () => {
    const s = spec(claim("a", 40, "verified"), stampOne(claim("b", 90, "uncertain", reading())));
    expect(consensus(s)).toMatchObject({ sources: 1, disputed: false });
    const unstamped = spec(claim("a", 40, "verified"), claim("b", 90, "uncertain", reading()));
    expect(consensus(unstamped).display).toBe(consensus(s).display);
  });

  it("is carried only by contradicted: not_found, uncertain and supported never take a claim out", () => {
    for (const verdict of ["not_found", "uncertain", "supported", "unsupported"] as const) {
      const stamped = stampOne(claim("a", 40, "uncertain", reading({ verdict })));
      expect(stamped.entailment!.objection, verdict).toBeUndefined();
      expect(claimCounts(stamped), verdict).toBe(true);
    }
  });

  it("needs a passage the reader found in the post", () => {
    // The reader's reply is checked against the post: a passage that is not there is dropped.
    const post = "The Lancet-3 has a range of 40 km.";
    const bad = readEntailmentReply(
      { answers: [{ ref: "1", verdict: "contradicted", span: "its range is 90 km" }] },
      ["1"],
      post,
    ).get("1")!;
    expect(bad).toEqual({ verdict: "contradicted" });
    const stamped = stampOne(
      claim("a", 40, "uncertain", { ...reading(), verdict: bad.verdict, span: "" }),
    );
    const { span: _gone, ...noSpan } = reading();
    const without = stampOne(claim("a", 40, "uncertain", noSpan));
    expect(stamped.entailment!.objection).toBeUndefined();
    expect(without.entailment!.objection).toBeUndefined();
    expect(claimCounts(without)).toBe(true);
    const good = readEntailmentReply(
      { answers: [{ ref: "1", verdict: "contradicted", span: "range of 40 km" }] },
      ["1"],
      post,
    ).get("1")!;
    expect(good.span).toBe("range of 40 km");
  });

  it("gives none where the stratum has not earned it, or the reader may be the extractor", () => {
    const c = claim("a", 40, "uncertain", reading());
    expect(stampOne(c, unearned).entailment!.objection).toBeUndefined();
    expect(stampOne(c, controlStrata([])).entailment!.objection).toBeUndefined();
    expect(
      stampOne(claim("a", 40, "uncertain", reading({ independence: "unknown" }))).entailment,
    ).not.toHaveProperty("objection");
    expect(claimCounts(stampOne(c, unearned))).toBe(true);
  });

  it("leaves a claim the checks verified or rejected, and an analyst's, alone", () => {
    const verified = stampOne(claim("a", 40, "verified", reading()));
    expect(claimCounts(verified)).toBe(true);
    expect(readerObjects(verified)).toBe(false);
    const rejected = stampOne(claim("a", 40, "rejected", reading()));
    expect(claimCounts(rejected)).toBe(false); // by the check, as before
    expect(readerObjects(rejected)).toBe(false);
    const confirmed = stampOne(
      claim("a", 40, "uncertain", reading(), {
        review: { verdict: "confirmed", at: "2026-10-02", by: "analyst" },
      }),
    );
    expect(claimCounts(confirmed)).toBe(true);
    expect(claimGrade(confirmed)).toBe("confirmed");
    const rejectedByAnalyst = stampOne(
      claim("a", 40, "uncertain", reading(), {
        review: { verdict: "rejected", at: "2026-10-02", by: "analyst" },
      }),
    );
    expect(readerObjects(rejectedByAnalyst)).toBe(false);
  });

  it("leaves a corrected claim and an analyst's, seed or reference entry alone", () => {
    const corrected = stampOne(
      claim("a", 40, "uncertain", reading(), {
        autoCorrection: { applied: true, kind: "unit" } as NonNullable<SpecClaim["autoCorrection"]>,
      }),
    );
    expect(readerObjects(corrected)).toBe(false);
    expect(claimCounts(corrected)).toBe(true);
    for (const extra of [
      { source: "Analyst" },
      { extractionEngine: "analyst" },
      { extractionEngine: "reference" },
    ]) {
      const c = stampOne(claim("a", 40, "uncertain", reading(), extra));
      expect(readerObjects(c), JSON.stringify(extra)).toBe(false);
      expect(claimCounts(c), JSON.stringify(extra)).toBe(true);
    }
  });

  it("reports the claim whose count it moved, once, and nothing on a second run", () => {
    const d = drone(spec(claim("a", 40, "uncertain", reading())));
    const first = stampReaderVotes(d, earned, true);
    expect(first.changes).toMatchObject([
      {
        vote: "objection",
        action: "applied",
        claimId: "a",
        span: "its range is 90 km",
        stratum: { family: "range", language: "en" },
      },
    ]);
    const again = stampReaderVotes(first.drone, earned, true);
    expect(again.drone).toBe(first.drone);
    expect(again.changes).toEqual([]);
  });

  it("is taken back when the stratum drifts over budget, and by the switch", () => {
    const stamped = drone(spec(stampOne(claim("a", 40, "uncertain", reading()))));
    for (const [strata, enabled] of [
      [unearned, true],
      [earned, false],
    ] as const) {
      const { drone: next, changes } = stampReaderVotes(stamped, strata, enabled);
      const c = next.specs[0]!.claims[0]!;
      expect(c.entailment!.objection).toBeUndefined();
      expect(claimCounts(c)).toBe(true);
      expect(changes).toMatchObject([{ vote: "objection", action: "unapplied", claimId: "a" }]);
    }
  });

  it("does not report a verified claim's flag, since nothing about it moves", () => {
    const { changes, drone: next } = stampReaderVotes(
      drone(spec(claim("a", 40, "verified", reading()))),
      earned,
      true,
    );
    expect(changes).toEqual([]);
    expect(next.specs[0]!.claims[0]!.entailment!.objection).toBe(true);
  });
});

describe("the vote and the objection on the server: ledger and switch", () => {
  const backendWith = (d: Drone, puts: Drone[]): StorageBackend => ({
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () =>
      ({
        load: async (c: string) => (c === "drones" ? [{ doc: d, rev: 0 }] : null),
        seed: async () => {},
        put: async (_c: string, doc: Drone) => {
          puts.push(doc);
          return 1;
        },
        remove: async () => {},
      }) as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  });

  const repo = (rows: ControlAnswer[]): VerificationRepo => ({
    postsForVerification: async () => [],
    postTexts: async () => [],
    postsMentioning: async () => [],
    postsFiledUnder: async () => [],
    postsNeverLookedAt: async () => [],
    duplicatesNeverLookedAt: async () => [],
    pageDates: async () => [],
    askedClaimIds: async () => [],
    realErrorVerdicts: async () => [],
    knownAnswerRows: async () => [],
    challengerVerdicts: async () => [],
    recordControl: async () => {},
    controlVerdicts: async () =>
      rows.map((r) => ({
        kind: r.kind ?? "altered",
        verdict: r.verdict,
        family: r.family ?? null,
        language: r.language ?? null,
      })),
    usedToday: async () => ({ input: 0, output: 0 }),
    recordUsage: async () => {},
    emptyExpiredIrrelevantText: async () => 0,
  });

  const events = () =>
    hoisted.recordAutonomyEvent.mock.calls.map((c) => c[0] as { action: string });

  beforeEach(() => {
    // The reader's own switch is off, so the run only re-stamps the votes.
    vi.stubEnv("AI_VERIFIER", "off");
  });
  afterEach(() => {
    setServerServices(null);
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  const run = async (d: Drone, rows: ControlAnswer[]) => {
    const puts: Drone[] = [];
    setServerServices({
      backend: backendWith(d, puts),
      verification: repo(rows),
      audit: { auditedClaimIdsExceptControls: async () => [] } as never,
    });
    await runEntailment();
    return puts;
  };

  const objected = drone(spec(claim("a", 40, "uncertain", reading())));
  const trueControls = answers(100, "supported", "true");

  it("writes entailment_objection_applied with the passage when a stratum earns the objection", async () => {
    const puts = await run(objected, trueControls);
    expect(puts).toHaveLength(1);
    expect(puts[0]!.specs[0]!.claims[0]!.entailment!.objection).toBe(true);
    expect(events()).toMatchObject([
      {
        action: "entailment_objection_applied",
        targetId: "lancet-3/range_max/a",
        category: "range:en",
        after: { counted: false, span: "its range is 90 km" },
        reversible: true,
      },
    ]);
  });

  it("takes the objection back and writes entailment_objection_unapplied when AI_VERIFIER_VOTE is off", async () => {
    const stamped = stampReaderVotes(objected, earned, true).drone;
    vi.stubEnv("AI_VERIFIER_VOTE", "off");
    const puts = await run(stamped, trueControls);
    expect(puts[0]!.specs[0]!.claims[0]!.entailment!.objection).toBeUndefined();
    expect(events()).toMatchObject([
      {
        action: "entailment_objection_unapplied",
        before: { counted: false },
        after: { counted: true },
      },
    ]);
  });

  it("takes it back when the true controls drift over budget", async () => {
    const stamped = stampReaderVotes(objected, earned, true).drone;
    await run(stamped, [
      ...answers(20, "supported", "true"),
      ...answers(6, "contradicted", "true"),
    ]);
    expect(events().map((e) => e.action)).toEqual(["entailment_objection_unapplied"]);
  });

  it("writes nothing for a stratum with too few true controls", async () => {
    const puts = await run(objected, answers(STRATUM_MIN - 1, "supported", "true"));
    expect(puts).toEqual([]);
    expect(events()).toEqual([]);
  });
});
