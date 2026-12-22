import { afterEach, describe, expect, it, vi } from "vitest";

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
  getAvailableProviders: () => [{ name: "deeprelay" }],
  getProviderModel: (_p: unknown, tier: string) =>
    tier === "tier1" ? "deepseek-v4.1-flash" : "glm-5.3-flash",
}));

import {
  challengeAgrees,
  challengerFor,
  challengerStrata,
  needsChallenge,
  type ChallengerControlRow,
} from "@/entities/drone/challenger";
import { claimCounts, readerObjects } from "@/entities/drone/claim-review";
import { ENTAILMENT_VERSION } from "@/entities/drone/entailment";
import { stampReaderVotes } from "@/entities/drone/reader-vote";
import type {
  ClaimEntailment,
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationState,
} from "@/entities/drone/types";
import { controlStrata, STRATUM_MIN } from "@/entities/drone/verifier-controls";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { ControlRecord, VerificationRepo } from "@/shared/contracts/verification-repo";
import { setServerServices } from "@/shared/infra/server-services.server";
import { claimFingerprint } from "@/shared/infra/verification/audit-freeze.server";
import { runChallenger } from "@/shared/infra/verification/challenger.server";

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
  provider: "deeprelay",
  model: "deepseek-v4.1-flash",
  independence: "checked",
  textHash: "h",
  version: ENTAILMENT_VERSION,
  at: "2026-10-01T00:00:00.000Z",
  stratum: { family: "range", language: "en" },
  claimFingerprint: "fp",
  ...over,
});

const claim = (over: Partial<SpecClaim> = {}): SpecClaim => ({
  id: "a",
  value: 40,
  source: "outlet",
  sourceId: "post-1",
  date: "2026-01-01T00:00:00.000Z",
  evidence: "range of 40 km",
  model: "mistral-large",
  verification: verification("uncertain"),
  entailment: reading(),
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

const controls = (n: number, verdict: "supported" | "contradicted", model = "glm-5.3-flash") =>
  Array.from({ length: n }, (): ChallengerControlRow => ({
    verdict,
    family: "range",
    language: "en",
    model,
  }));

/** The reader's own strata: true controls too few for an objection. */
const readerUnearned = controlStrata(
  Array.from({ length: 3 }, () => ({
    verdict: "supported" as const,
    kind: "true" as const,
    family: "range",
    language: "en",
  })),
);
const glmEarned = challengerStrata(controls(100, "supported"));

const challenged = (over: Partial<NonNullable<ClaimEntailment["challenge"]>> = {}) =>
  reading({
    challenge: {
      verdict: "contradicted",
      span: "its range is 90 km",
      provider: "deeprelay",
      model: "glm-5.3-flash",
      at: "2026-10-02T00:00:00.000Z",
      claimFingerprint: "fp",
      ...over,
    },
  });

const stampOne = (c: SpecClaim, strata = glmEarned, enabled = true) =>
  stampReaderVotes(drone(spec(c)), readerUnearned, true, { strata, enabled }).drone.specs[0]!
    .claims[0]!;

describe("which claims are challenged", () => {
  it("are uncertain claims the reader contradicted, quoting the post, without an objection", () => {
    expect(needsChallenge(claim())).toBe(true);
    expect(needsChallenge(claim({ verification: verification("verified") }))).toBe(false);
    expect(needsChallenge(claim({ entailment: reading({ verdict: "not_found" }) }))).toBe(false);
    const { span: _s, ...noSpan } = reading();
    expect(needsChallenge(claim({ entailment: noSpan }))).toBe(false);
    expect(
      needsChallenge(claim({ entailment: reading({ objection: true, objectionBy: "reader" }) })),
    ).toBe(false);
    expect(needsChallenge(claim({ entailment: reading({ independence: "unknown" }) }))).toBe(false);
    expect(
      needsChallenge(claim({ review: { verdict: "confirmed", at: "2026-10-02", by: "analyst" } })),
    ).toBe(false);
  });

  it("are not challenged twice on the same reading, but again when the reading changed", () => {
    expect(needsChallenge(claim({ entailment: challenged() }))).toBe(false);
    expect(needsChallenge(claim({ entailment: challenged({ claimFingerprint: "old" }) }))).toBe(
      true,
    );
  });
});

describe("who may challenge", () => {
  it("is the first model of a family that is neither the reader's nor an extractor's", () => {
    const options = [
      { provider: "deeprelay", model: "deepseek-v4.1-flash" },
      { provider: "nvidia", model: "mistral-small" },
      { provider: "deeprelay", model: "glm-5.3-flash" },
    ];
    expect(challengerFor(options, new Set(["deepseek", "mistral"]))).toEqual(options[2]);
    expect(challengerFor(options, new Set(["deepseek", "mistral", "glm"]))).toBeUndefined();
  });
});

describe("the challenger's weight", () => {
  it("takes the claim out of the count when it contradicts too and its controls earned it", () => {
    const c = stampOne(claim({ entailment: challenged() }));
    expect(c.entailment).toMatchObject({ objection: true, objectionBy: "challenger" });
    expect(readerObjects(c)).toBe(true);
    expect(claimCounts(c)).toBe(false);
  });

  it("changes nothing when it does not contradict, or its reading is stale", () => {
    for (const ch of [
      challenged({ verdict: "supported" }),
      challenged({ verdict: "not_found" }),
      challenged({ claimFingerprint: "old" }),
      challenged({ span: undefined as unknown as string }),
    ]) {
      const c = stampOne(claim({ entailment: ch }));
      expect(c.entailment!.objection).toBeUndefined();
      expect(claimCounts(c)).toBe(true);
    }
  });

  it("changes nothing where its own true controls have not earned it, or with the switch off", () => {
    const tooFew = challengerStrata(controls(STRATUM_MIN - 1, "supported"));
    const over = challengerStrata([
      ...controls(STRATUM_MIN, "supported"),
      ...controls(6, "contradicted"),
    ]);
    const otherFamily = challengerStrata(controls(100, "supported", "qwen-3"));
    for (const strata of [tooFew, over, otherFamily]) {
      expect(stampOne(claim({ entailment: challenged() }), strata).entailment!.objection).toBe(
        undefined,
      );
    }
    expect(
      stampOne(claim({ entailment: challenged() }), glmEarned, false).entailment!.objection,
    ).toBeUndefined();
  });

  it("is taken back with the second reader's own switch, since the objection is the reader's", () => {
    const backed = stampOne(claim({ entailment: challenged() }));
    expect(backed.entailment!.objectionBy).toBe("challenger");
    const off = stampReaderVotes(drone(spec(backed)), readerUnearned, false, {
      strata: glmEarned,
      enabled: true,
    }).drone.specs[0]!.claims[0]!;
    expect(off.entailment!.objection).toBeUndefined();
    expect(claimCounts(off)).toBe(true);
  });

  it("is reported to the ledger as the challenger's, and taken back when its record drifts", () => {
    const d = drone(spec(claim({ entailment: challenged() })));
    const first = stampReaderVotes(d, readerUnearned, true, { strata: glmEarned, enabled: true });
    expect(first.changes).toMatchObject([
      { vote: "objection", action: "applied", claimId: "a", by: "challenger" },
    ]);
    const later = stampReaderVotes(first.drone, readerUnearned, true, {
      strata: new Map(),
      enabled: true,
    });
    expect(later.changes).toMatchObject([{ vote: "objection", action: "unapplied" }]);
    expect(claimCounts(later.drone.specs[0]!.claims[0]!)).toBe(true);
  });

  it("checks that a challenge agrees only with the reading it was given on", () => {
    expect(challengeAgrees(challenged())).toBe(true);
    expect(challengeAgrees(challenged({ claimFingerprint: "x" }))).toBe(false);
  });
});

describe("the challenger's run", () => {
  const POST = "The Lancet-3 is a loitering munition. Its range is 90 km, the maker says.";

  afterEach(() => {
    setServerServices(null);
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  function setup(c: SpecClaim) {
    const d = drone(spec(c));
    const fp = claimFingerprint(d, d.specs[0]!, c as SpecClaim & { id: string }, POST);
    const withFp: SpecClaim = { ...c, entailment: { ...c.entailment!, claimFingerprint: fp } };
    const stored = drone(spec(withFp));
    const puts: Drone[] = [];
    const recorded: ControlRecord[] = [];
    const backend: StorageBackend = {
      kind: "postgres",
      capabilities: { revisions: true, sql: true },
      serverStorage: true,
      documents: async () =>
        ({
          load: async (col: string) =>
            col === "drones" ? [{ doc: puts.at(-1) ?? stored, rev: puts.length }] : null,
          seed: async () => {},
          put: async (_c: string, doc: Drone) => {
            puts.push(doc);
            return puts.length;
          },
          remove: async () => {},
        }) as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    };
    const verificationRepo = {
      postTexts: async (ids: string[]) =>
        ids.includes("post-1")
          ? [{ id: "post-1", text: POST, created_at: new Date("2026-10-01") }]
          : [],
      askedClaimIds: async () => [],
      recordControl: async (r: ControlRecord) => {
        recorded.push(r);
      },
      controlVerdicts: async () => [],
      realErrorVerdicts: async () => [],
      challengerVerdicts: async () => [],
      usedToday: async () => ({ input: 0, output: 0 }),
      recordUsage: async () => {},
    } as unknown as VerificationRepo;
    setServerServices({ backend, verification: verificationRepo });
    return { puts, recorded, fp };
  }

  it("reads the post blind with a model of another family and stores its reading", async () => {
    vi.stubEnv("VERIFIER_PROVIDERS", "deeprelay");
    hoisted.chatCompletionOnce.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        answers: [{ ref: "1", verdict: "contradicted", span: "Its range is 90 km" }],
      }),
    });
    const env = setup(claim());
    const r = await runChallenger();
    expect(r).toMatchObject({ ran: true, posts: 1, claims: 1, contradicted: 1 });
    const call = hoisted.chatCompletionOnce.mock.calls[0]![0] as {
      model: string;
      prompt: string;
      purpose: string;
    };
    // The reader is deepseek and the extractor mistral: the challenger is glm.
    expect(call.model).toBe("glm-5.3-flash");
    expect(call.purpose).toBe("challenge");
    // Blind: the reader's verdict and passage are not in what the challenger is shown.
    expect(call.prompt).not.toContain("contradicted");
    const saved = env.puts.flatMap((d) => d.specs[0]!.claims).find((c) => c.entailment?.challenge)!;
    expect(saved.entailment!.challenge).toMatchObject({
      verdict: "contradicted",
      model: "glm-5.3-flash",
      claimFingerprint: env.fp,
    });
  });

  it("does nothing with the switch off", async () => {
    vi.stubEnv("AI_CHALLENGER", "off");
    setup(claim());
    expect(await runChallenger()).toMatchObject({ ran: false, reason: "AI_CHALLENGER=off" });
    expect(hoisted.chatCompletionOnce).not.toHaveBeenCalled();
  });

  it("skips a post when every configured family is the reader's or an extractor's", async () => {
    vi.stubEnv("CHALLENGER_READERS", "deeprelay:deepseek-v4.1-flash");
    setup(claim());
    const r = await runChallenger();
    expect(r.noChallenger).toBe(1);
    expect(hoisted.chatCompletionOnce).not.toHaveBeenCalled();
  });
});
