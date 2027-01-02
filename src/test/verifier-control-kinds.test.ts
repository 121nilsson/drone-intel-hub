import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  db: vi.fn(() => {
    throw new Error("the database driver must not be touched");
  }),
  recordAutonomyEvent: vi.fn(async () => {}),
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

import { ENTAILMENT_VERSION } from "@/entities/drone/entailment";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import {
  controlCandidates,
  controlStrata,
  postNamesSystem,
  STRATUM_MIN,
  summarizeControls,
  summarizeTrueControls,
  summarizeWrongSystemControls,
  wrongSystemFor,
  type ControlAnswer,
  type ControlKind,
} from "@/entities/drone/verifier-controls";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type {
  ControlRecord,
  PostTextRow,
  VerificationRepo,
} from "@/shared/contracts/verification-repo";
import { setServerServices } from "@/shared/infra/server-services.server";
import {
  runVerifierControls,
  verifierControlsStatus,
} from "@/shared/infra/verification/controls.server";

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

const system = (id: string, name: string, over: Record<string, unknown> = {}): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "air",
    specs: [{ key: "range", label: "Range", unit: "km", discoveredBy: "ai", claims: [] }],
    ...over,
  }) as unknown as Drone;

const withClaim = (d: Drone, c: SpecClaim = claim()): Drone =>
  ({ ...d, specs: [{ ...d.specs[0]!, claims: [c] }] }) as Drone;

const rows = (n: number, verdict: ControlAnswer["verdict"], kind: ControlKind): ControlAnswer[] =>
  Array.from({ length: n }, () => ({ verdict, kind, family: "range", language: "en" }));

describe("the three kinds of control are counted apart", () => {
  it("counts a contradicted true control as a false objection, and a not_found as a miss", () => {
    const s = summarizeTrueControls([
      ...rows(3, "supported", "true"),
      ...rows(2, "contradicted", "true"),
      ...rows(4, "not_found", "true"),
      ...rows(1, "uncertain", "true"),
      ...rows(1, "unsupported", "true"),
    ]);
    expect(s).toMatchObject({ asked: 11, supported: 3, falseObjections: 2, missed: 6 });
    // The bound is over the decided answers only: supported and contradicted.
    expect(s.falseObjectionBound).toBeGreaterThan(2 / 5);
  });

  it("counts a supported wrong-system control as a false support of the identity kind", () => {
    const s = summarizeWrongSystemControls([
      ...rows(1, "supported", "wrong_system"),
      ...rows(3, "contradicted", "wrong_system"),
      ...rows(2, "not_found", "wrong_system"),
      ...rows(1, "uncertain", "wrong_system"),
    ]);
    expect(s).toMatchObject({ asked: 7, supported: 1, unsupported: 5, uncertain: 1 });
  });

  it("keeps each kind out of the other kinds' records, and a row without a kind is altered", () => {
    const all: ControlAnswer[] = [
      ...rows(2, "supported", "wrong_system"),
      ...rows(2, "contradicted", "true"),
      { verdict: "supported" },
      { verdict: "contradicted", kind: null },
    ];
    expect(summarizeControls(all)).toMatchObject({ asked: 2, supported: 1, unsupported: 1 });
    expect(summarizeWrongSystemControls(all).asked).toBe(2);
    expect(summarizeTrueControls(all).asked).toBe(2);
  });
});

describe("what a stratum earns from its controls", () => {
  const altered = (n: number, verdict: ControlAnswer["verdict"] = "contradicted") =>
    rows(n, verdict, "altered");

  it("gives no objection vote below STRATUM_MIN decided true controls", () => {
    const [s] = controlStrata([...altered(100), ...rows(STRATUM_MIN - 1, "supported", "true")]);
    expect(s!.trueControls.status).toBe("too_few");
    expect(s!.votes.objection).toBe(false);
    expect(s!.votes.objectionWhy).toContain("true controls");
    // Misses are not decided answers.
    const [m] = controlStrata([...altered(100), ...rows(200, "not_found", "true")]);
    expect(m!.votes.objection).toBe(false);
  });

  it("gives no objection vote over budget, and one within it", () => {
    const [over] = controlStrata([
      ...rows(STRATUM_MIN, "supported", "true"),
      ...rows(5, "contradicted", "true"),
    ]);
    expect(over!.trueControls.status).toBe("over");
    expect(over!.votes.objection).toBe(false);
    const [within] = controlStrata(rows(100, "supported", "true"));
    expect(within!.trueControls.falseObjectionBound).toBeLessThanOrEqual(0.05);
    expect(within!.votes.objection).toBe(true);
    // The objection does not depend on the altered-figure controls.
    expect(within!.votes.support).toBe(false);
  });

  it("holds the support vote back when the wrong-system false-support bound is over budget", () => {
    const [s] = controlStrata([
      ...altered(100),
      ...rows(STRATUM_MIN, "supported", "wrong_system"),
      ...rows(2, "contradicted", "wrong_system"),
    ]);
    expect(s!.status).toBe("within");
    expect(s!.wrongSystem.status).toBe("over");
    expect(s!.votes.support).toBe(false);
    expect(s!.votes.supportWhy).toContain("wrong-system");
  });

  it("does not take the support vote away for lack of wrong-system data, and says so", () => {
    const [s] = controlStrata([...altered(100), ...rows(3, "supported", "wrong_system")]);
    expect(s!.wrongSystem.status).toBe("too_few");
    expect(s!.votes.support).toBe(true);
    expect(s!.votes.supportWhy).toContain("not held back yet");
  });

  it("keeps the support vote through a clean wrong-system record that is too short for its bound", () => {
    // The live case of 2026-12-12: no error in 38 wrong-system controls put the bound at 7.6 %,
    // and three strata with no error of any kind lost a vote that 19 such controls had left alone.
    for (const n of [STRATUM_MIN - 1, STRATUM_MIN, 38, 58, 59]) {
      const [s] = controlStrata([...altered(100), ...rows(n, "not_found", "wrong_system")]);
      expect(s!.votes.support, `${n} clean wrong-system controls`).toBe(true);
    }
    const [short] = controlStrata([...altered(100), ...rows(38, "not_found", "wrong_system")]);
    expect(short!.wrongSystem.status).toBe("over");
    expect(short!.votes.supportWhy).toContain("so the vote is not held back");
    expect(short!.votes.supportWhy).toContain("21 more");
  });

  it("takes the support vote away when the wrong-system record's own error rate is over budget", () => {
    const at = (errors: number, clean: number) =>
      controlStrata([
        ...altered(100),
        ...rows(errors, "supported", "wrong_system"),
        ...rows(clean, "not_found", "wrong_system"),
      ])[0]!.votes;
    // 1 in 40 is within the 5 % budget; 3 in 40 is not.
    expect(at(1, 39).support).toBe(true);
    expect(at(3, 37).support).toBe(false);
    expect(at(3, 37).supportWhy).toContain("wrong-system false support bound");
  });

  it("keeps the support vote with wrong-system controls within budget", () => {
    const [s] = controlStrata([...altered(100), ...rows(100, "contradicted", "wrong_system")]);
    expect(s!.votes.support).toBe(true);
  });

  it("gives a stratum that only has true controls an entry of its own", () => {
    expect(controlStrata(rows(1, "supported", "true"))).toHaveLength(1);
    expect(controlStrata([])).toEqual([]);
  });
});

describe("the system a wrong-system control asks about", () => {
  const own = withClaim(system("lancet-3", "Lancet-3"));
  const candidate = () => controlCandidates([own], new Set())[0]!;

  it("never picks a system the post names, by name, alias, Cyrillic spelling or case ending", () => {
    const named = system("orlan-10", "Orlan-10", {
      aliases: ["Orlan 10 UAV"],
      cyrillic: "Орлан-10",
    });
    const other = system("shahed-136", "Shahed-136");
    const posts = [
      "Lancet-3 flies 40 km, the same as the Orlan-10.",
      "Lancet-3 flies 40 km, the same as the Orlan 10 UAV.",
      "Lancet-3 летит на 40 км, как и Орлан-10.",
      "Lancet-3 летит на 40 км, как и Орлан-10ом.",
      "Lancet-3 летит на 40 км, дальше Орлана-10 не стоит.",
    ];
    for (const text of posts) {
      expect(postNamesSystem(text, named), text).toBe(true);
      expect(wrongSystemFor(candidate(), [own, named, other], text)?.id, text).toBe("shahed-136");
    }
    // With nothing else to ask about, no control is built.
    expect(wrongSystemFor(candidate(), [own, named], posts[0]!)).toBeUndefined();
  });

  it("does not take a Cyrillic case ending of the sibling's own name for another system", () => {
    const shahed = system("shahed-136", "Shahed-136", { cyrillic: "Шахед-136", aliases: [] });
    const lancet = system("lancet-1", "Ланцет", { aliases: [] });
    // "Ланцетом" is "Lancet" inflected: a post saying it names the entry called Ланцет.
    const text = "Lancet-3 летит на 40 км; Ланцетом управляют вручную.";
    expect(postNamesSystem(text, lancet)).toBe(true);
    expect(wrongSystemFor(candidate(), [own, lancet, shahed], text)?.id).toBe("shahed-136");
  });

  it("is never the claim's own entry, a variant, a merged entry or a name neighbour", () => {
    const variant = system("lancet-3m", "Lancet-3M", { variantOfId: "lancet-3" });
    const merged = system("old-lancet", "Old name", { mergedInto: "lancet-3" });
    const neighbour = system("lancet", "Lancet");
    const related = system("zala", "ZALA", {
      relations: [{ id: "r", targetSystemId: "lancet-3", kind: "variant_of", status: "verified" }],
    });
    const far = system("shahed-136", "Shahed-136");
    expect(wrongSystemFor(candidate(), [own, variant, merged, neighbour, related], "x")).toBe(
      undefined,
    );
    expect(
      wrongSystemFor(candidate(), [own, variant, merged, neighbour, related, far], "x")?.id,
    ).toBe("shahed-136");
  });

  it("prefers a sibling of the same domain, then one that carries the attribute", () => {
    const sea = system("sea-1", "Sea Baby", { domain: "sea" });
    const noRange = system("air-2", "Mohajer", { specs: [] });
    const sibling = system("air-3", "Shahed-136");
    expect(wrongSystemFor(candidate(), [own, sea, noRange, sibling], "x")?.id).toBe("air-3");
    expect(wrongSystemFor(candidate(), [own, sea, noRange], "x")?.id).toBe("air-2");
    // Stable for a claim: the same answer on a second look.
    expect(wrongSystemFor(candidate(), [own, sea, sibling], "x")?.id).toBe(
      wrongSystemFor(candidate(), [sibling, sea, own], "x")?.id,
    );
  });

  it("leaves out claims an analyst rejected or a unit correction replaced", () => {
    const rejected = withClaim(own, claim({ review: { verdict: "rejected" } }));
    const corrected = withClaim(own, claim({ autoCorrection: { applied: true, kind: "unit" } }));
    expect(controlCandidates([rejected], new Set())).toEqual([]);
    expect(controlCandidates([corrected], new Set())).toEqual([]);
  });
});

/** An in-memory repo applying the unique (claim_id, entailment_version, kind) of the table. */
function fakeRepo(posts: PostTextRow[], seed: ControlRecord[] = []) {
  const controls: ControlRecord[] = [...seed];
  const repo: VerificationRepo = {
    postsForVerification: async () => [],
    postTexts: async (ids) => posts.filter((p) => ids.includes(p.id)),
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
      if (
        !controls.some(
          (x) =>
            x.claimId === c.claimId &&
            x.kind === c.kind &&
            x.entailmentVersion === c.entailmentVersion,
        )
      )
        controls.push(c);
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
    realErrorVerdicts: async () => [],
    knownAnswerRows: async () => [],
    challengerVerdicts: async (v) =>
      controls
        .filter((c) => c.entailmentVersion === v && c.kind === "challenger_true")
        .map(({ verdict, family, language, model }) => ({ verdict, family, language, model })),
    usedToday: async () => ({ input: 0, output: 0 }),
    recordUsage: async () => {},
    emptyExpiredIrrelevantText: async () => 0,
  };
  return { repo, controls };
}

const backendOf = (drones: Drone[]): StorageBackend => ({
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

const post = (text: string): PostTextRow => ({
  id: "p1",
  text,
  created_at: new Date("2026-11-01T10:00:00Z"),
});

const asControl = (over: Partial<ControlRecord>): ControlRecord => ({
  kind: "altered",
  claimId: "seed",
  droneId: "lancet-3",
  specKey: "range",
  family: null,
  language: null,
  sourceId: "p0",
  trueValue: "40 km",
  alteredValue: "160 km",
  askedDroneId: null,
  verdict: "contradicted",
  span: null,
  provider: "groq",
  model: "reader-model",
  entailmentVersion: ENTAILMENT_VERSION,
  ...over,
});

beforeEach(() => {
  vi.stubEnv("AI_VERIFIER", "on");
  // No known answer is asked: reader-hold.test.ts covers those.
  vi.stubEnv("READER_HOLD", "off");
});
afterEach(() => {
  setServerServices(null);
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("the hourly controls job draws every kind through the real question", () => {
  const POST = "The Lancet-3 has a range of 40 km, says the maker. The Orlan-10 is slower.";
  const drones = () => [
    withClaim(system("lancet-3", "Lancet-3")),
    system("orlan-10", "Orlan-10", { aliases: ["Orlan"] }),
    system("shahed-136", "Shahed-136"),
  ];

  it("asks a wrong-system control about a system the post does not name, and counts a supported as a false support", async () => {
    const [d] = drones();
    const stratum = controlCandidates([d!], new Set())[0]!;
    // The stratum has altered answers already, so the least-asked kind is next.
    const seed = Array.from({ length: 3 }, (_, i) =>
      asControl({
        claimId: `a${i}`,
        kind: "altered",
        family: stratum.family,
        language: stratum.language,
      }),
    );
    const fake = fakeRepo([post(POST)], seed);
    setServerServices({ backend: backendOf(drones()), verification: fake.repo });
    hoisted.chatCompletionOnce.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        answers: [{ ref: "1", verdict: "supported", span: "range of 40 km" }],
      }),
      usage: { input: 100, output: 10 },
    });

    const r = await runVerifierControls();

    expect(r).toMatchObject({ ran: true, asked: 1, supported: 1 });
    expect(r.byKind).toEqual({ altered: 0, true: 0, wrong_system: 1 });
    const stored = fake.controls.at(-1)!;
    expect(stored).toMatchObject({ kind: "wrong_system", claimId: "c1", verdict: "supported" });
    // The post names Lancet-3 and Orlan-10 (and its alias); the control asks about neither.
    expect(stored.askedDroneId).toBe("shahed-136");
    const prompt = (hoisted.chatCompletionOnce.mock.calls[0]![0] as { prompt: string }).prompt;
    expect(prompt).toContain('system "Shahed-136"');
    expect(prompt).not.toContain('system "Lancet-3"');
    // The value is the claim's own reading, not an altered one.
    expect(stored.alteredValue).toBe(stored.trueValue);

    const status = await verifierControlsStatus();
    expect(status.wrongSystem).toMatchObject({ asked: 1, supported: 1 });
    expect(status.summary.asked).toBe(3);
  });

  it("asks a true control unaltered when its kind is the least asked", async () => {
    const [d] = drones();
    const stratum = controlCandidates([d!], new Set())[0]!;
    const seed = (["altered", "wrong_system"] as const).flatMap((kind) =>
      Array.from({ length: 3 }, (_, i) =>
        asControl({
          claimId: `${kind}${i}`,
          kind,
          family: stratum.family,
          language: stratum.language,
        }),
      ),
    );
    const fake = fakeRepo([post(POST)], seed);
    setServerServices({ backend: backendOf(drones()), verification: fake.repo });
    hoisted.chatCompletionOnce.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        answers: [{ ref: "1", verdict: "contradicted", span: "range of 40 km" }],
      }),
      usage: { input: 100, output: 10 },
    });

    const r = await runVerifierControls();

    expect(r.byKind).toEqual({ altered: 0, true: 1, wrong_system: 0 });
    const stored = fake.controls.at(-1)!;
    expect(stored).toMatchObject({ kind: "true", askedDroneId: null, verdict: "contradicted" });
    const prompt = (hoisted.chatCompletionOnce.mock.calls[0]![0] as { prompt: string }).prompt;
    expect(prompt).toContain('system "Lancet-3"');
    expect(prompt).toContain('value "40 km"');
    expect((await verifierControlsStatus()).trueControls).toMatchObject({
      asked: 1,
      falseObjections: 1,
    });
  });

  it("with the switch off asks nothing", async () => {
    vi.stubEnv("AI_VERIFIER", "off");
    const fake = fakeRepo([post(POST)]);
    setServerServices({ backend: backendOf(drones()), verification: fake.repo });
    expect(await runVerifierControls()).toMatchObject({ ran: false, asked: 0 });
    expect(hoisted.chatCompletionOnce).not.toHaveBeenCalled();
  });
});
