import { afterEach, describe, expect, it, vi } from "vitest";
import catalog from "./fixtures/eval-catalog.json";
import type { Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ProbeRepo, ProbeRow } from "@/shared/contracts/probe-repo";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { answersInForce, questionDigest } from "@/shared/infra/evaluation/probe-answers.server";
import { gradedDigest } from "@/shared/infra/evaluation/probe-grade";
import { probeSentence, summarizeProbes } from "@/shared/infra/evaluation/probe-strata";
import { probeReport } from "@/shared/infra/evaluation/probes-report.server";
import {
  loadProbeFixtures,
  runProbes,
  type ProbeFixture,
} from "@/shared/infra/evaluation/probes.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { DEFAULT_SETTINGS } from "@/shared/infra/settings-defaults";

const NOW = new Date("2026-12-28T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const post = (over: Partial<ProbeFixture> = {}): ProbeFixture => ({
  id: "shadowfin",
  source: "test",
  text: "The Shadowfin is 7 meters long.",
  expect: [{ semantic: "dimension.length", value: 7, unit: "m" }],
  expectNames: ["Shadowfin"],
  kind: "positive",
  ...over,
});
/** The post as it stood while its answer named the wrong system. */
const before = post({ expectNames: ["Shadowfin Enhanced"] });

/** A stored check of `fx`, stamped as probes.server.ts stamps it. */
const read = (fx: ProbeFixture, over: Partial<ProbeRow> = {}): ProbeRow => {
  const check = {
    kind: "figure" as const,
    family: "dimension",
    semantic: "dimension.length",
    expected: "dimension.length = 7 m",
  };
  return {
    ...check,
    runId: "r",
    probedAt: daysAgo(3),
    fixtureId: fx.id,
    fixtureKind: fx.kind,
    language: "en",
    route: "deepseek",
    outcome: "queued",
    result: "ok",
    checkDigest: gradedDigest(questionDigest(fx, check)),
    ...over,
  };
};
const failed = (fx: ProbeFixture, probedAt: string): ProbeRow => {
  const { checkDigest: _none, semantic: _no, ...row } = read(fx, { probedAt });
  void _none;
  void _no;
  return { ...row, kind: "error", family: "error", expected: "reads", result: "error" };
};

describe("a reading of an answer that was corrected since", () => {
  const { counts, unread } = answersInForce([post()]);

  it("is not counted, whether it came out right or wrong", () => {
    expect(counts(read(before, { result: "wrong" }))).toBe(false);
    expect(counts(read(before, { result: "ok" }))).toBe(false);
    expect(counts(read(post(), { result: "wrong" }))).toBe(true);
    expect(counts(read(post(), { result: "ok" }))).toBe(true);
  });

  it("is not counted when the post's text was changed or the post was taken out", () => {
    expect(counts(read(post({ text: "The Shadowfin is 7 m long." })))).toBe(false);
    expect(counts(read(post({ id: "gone" })))).toBe(false);
  });

  it("is told by the question alone: a grader change does not make an answer outdated", () => {
    const digest = questionDigest(post(), read(post()));
    expect(counts(read(post(), { checkDigest: digest }))).toBe(true);
    expect(counts(read(post(), { checkDigest: `g1:${digest}` }))).toBe(true);
  });

  it("cannot be told from a check stored without a digest, so that one is not counted", () => {
    const { checkDigest: _none, ...undigested } = read(post());
    void _none;
    expect(counts(undigested)).toBe(false);
  });

  it("does not take out the seed set's checks, which carry no digest, or a failed probe", () => {
    const { checkDigest: _none, ...seed } = read(post({ id: "seed-1" }), { fixtureKind: "seed" });
    void _none;
    expect(counts(seed)).toBe(true);
    expect(counts(failed(post(), daysAgo(1)))).toBe(true);
  });

  it("leaves its post unread, until it is read with the answer in force", () => {
    const old = read(before, { probedAt: daysAgo(3) });
    expect([...unread([old])]).toEqual(["shadowfin"]);
    expect([...unread([old, read(post(), { probedAt: daysAgo(1) })])]).toEqual([]);
    // A post the chain throws on was probed all the same: it must not take a slot every night.
    expect([...unread([old, failed(post(), daysAgo(1))])]).toEqual([]);
  });
});

const fakes = (rows: ProbeRow[]) => {
  const recorded: ProbeRow[] = [];
  const probes: ProbeRepo = {
    record: async (r) => void recorded.push(...r),
    since: async () => rows,
    graded: async () => rows.filter((r) => r.fixtureKind !== "seed"),
    lastProbed: async () => {
      const last = new Map<string, string>();
      for (const r of rows)
        if ((last.get(r.fixtureId) ?? "") < r.probedAt) last.set(r.fixtureId, r.probedAt);
      return last;
    },
    prune: async () => 0,
  };
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => ({
      load: async (c: string) =>
        c === "drones" ? (catalog as Drone[]).map((doc) => ({ doc, rev: 1 })) : [],
    }),
  } as unknown as StorageBackend;
  const verification = {
    usedToday: async () => ({ input: 0, output: 0 }),
    recordUsage: async () => {},
  } as unknown as VerificationRepo;
  const evaluation = { externalAnswers: async () => [] };
  setServerServices({ backend, probes, verification, evaluation } as never);
  return recorded;
};

describe("the known-answer report", () => {
  afterEach(() => setServerServices(null));
  const shadowfin = loadProbeFixtures().find((f) => f.id.startsWith("0066f426"))!;

  it("leaves out what was read against the old answer, and says how many checks that is", async () => {
    // As stored on 2026-12-13, four days before the answer was corrected and digests were kept.
    const { checkDigest: _none, ...old } = read(shadowfin, {
      probedAt: daysAgo(15),
      result: "wrong",
      detail: "produced, but on Shadowfin",
    });
    void _none;
    fakes([
      read({ ...shadowfin, expectNames: ["Shadowfin Enhanced"] }, { expected: "another check" }),
      old,
    ]);
    const report = await probeReport(NOW);
    expect(report.summary.total).toMatchObject({ checks: 0, wrong: 0 });
    expect(report.problems).toEqual([]);
    expect(report.outdated).toBe(2);
  });

  it("counts a wrong reading of the answer in force, and no older one of the same check", async () => {
    fakes([
      read(shadowfin, { probedAt: daysAgo(1), result: "wrong" }),
      read({ ...shadowfin, expectNames: ["Shadowfin Enhanced"] }, { probedAt: daysAgo(9) }),
    ]);
    const report = await probeReport(NOW);
    expect(report.summary.total).toMatchObject({ checks: 1, wrong: 1 });
    expect(report.problems).toHaveLength(1);
    expect(report.outdated).toBe(0);
  });
});

describe("the known-answer report and the answers from Wikidata", () => {
  afterEach(() => setServerServices(null));

  it("keeps a wrong reading when a loop withdrew the answer: that is no correction", async () => {
    // No external answer is in force (`externalAnswers` is empty).
    fakes([read(post({ id: "ext-1", kind: "external" }), { result: "wrong" })]);
    const report = await probeReport(NOW);
    expect(report.summary.total).toMatchObject({ checks: 1, wrong: 1 });
    expect(report.outdated).toBe(0);
  });
});

describe("the known-answer report without the git corpus", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setServerServices(null);
  });

  it("counts every row: nothing says which answers are in force", async () => {
    vi.spyOn(process, "cwd").mockReturnValue("/nonexistent");
    fakes([read(before, { result: "wrong" })]);
    expect((await probeReport(NOW)).summary.total).toMatchObject({ checks: 1, wrong: 1 });
  });
});

describe("the trend beside readings that are left out", () => {
  it("is still not shown across a grader change that only they were read before", () => {
    const now = read(post(), { probedAt: daysAgo(1) });
    const seed: ProbeRow = { ...read(post({ id: "s" })), fixtureKind: "seed" };
    delete seed.checkDigest;
    seed.probedAt = daysAgo(10);
    const oldRules = read(before, { probedAt: daysAgo(9), checkDigest: "g1:x" });
    expect(summarizeProbes([now, seed], NOW).previous?.checks).toBe(1);
    expect(summarizeProbes([now, seed], NOW, [now, seed, oldRules]).previous).toBeUndefined();
  });

  it("does not say that no probe has run when every reading is left out", () => {
    const s = summarizeProbes([], NOW, [read(before)]);
    expect(s.lastProbedAt).toBe(daysAgo(3));
    expect(probeSentence(s)).toBe("No check of a known answer in force yet.");
  });
});

describe("a probe run", () => {
  afterEach(() => setServerServices(null));

  it("reads a post whose answer was corrected before one that was read longer ago", async () => {
    const other = post({ id: "other", text: "The Shadowfin is 7 meters long, they say." });
    const recorded = fakes([
      read(other, { probedAt: daysAgo(20) }),
      read(before, { probedAt: daysAgo(1), result: "wrong" }),
    ]);
    const h = new HeuristicExtractor(1);
    await runProbes({
      fixtures: [other, post()],
      limit: 1,
      extraction: {
        tier1: h,
        tier2: new HeuristicExtractor(2),
        heuristic: h,
        fallback: h,
        heuristicFirst: true,
        deferOnOutage: true,
        escalationThreshold: DEFAULT_SETTINGS.escalationThreshold,
        autoMergeThreshold: DEFAULT_SETTINGS.autoMergeThreshold,
        autoPromoteThreshold: DEFAULT_SETTINGS.autoPromoteThreshold,
        autoDiscardThreshold: DEFAULT_SETTINGS.autoDiscardThreshold,
      },
    });
    expect([...new Set(recorded.map((r) => r.fixtureId))]).toEqual(["shadowfin"]);
  });
});
