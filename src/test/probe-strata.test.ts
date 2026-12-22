import { describe, expect, it } from "vitest";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import { gradedDigest } from "@/shared/infra/evaluation/probe-grade";
import {
  latestChecks,
  probeProblems,
  probeSentence,
  summarizeProbes,
  tally,
} from "@/shared/infra/evaluation/probe-strata";

const NOW = new Date("2026-12-13T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

let n = 0;
const row = (over: Partial<ProbeRow> = {}): ProbeRow => ({
  runId: "r",
  probedAt: daysAgo(1),
  fixtureId: `fx-${++n}`,
  fixtureKind: "positive",
  language: "en",
  route: "deepseek",
  outcome: "queued",
  kind: "figure",
  family: "range",
  semantic: "range.max",
  expected: "range.max = 10 km",
  result: "ok",
  ...over,
});

describe("known-answer summary", () => {
  it("counts each check once, at its latest reading, inside the window", () => {
    const rows = [
      row({ fixtureId: "a", probedAt: daysAgo(5), result: "wrong" }),
      row({ fixtureId: "a", probedAt: daysAgo(1), result: "ok" }),
      row({ fixtureId: "b", probedAt: daysAgo(40), result: "wrong" }),
    ];
    const latest = latestChecks(rows, NOW);
    expect(latest).toHaveLength(1);
    expect(latest[0]!.result).toBe("ok");
  });

  it("says too few under twenty checks, whatever the rate", () => {
    const t = tally(Array.from({ length: 19 }, () => row()));
    expect(t.status).toBe("too_few");
    expect(t.stillNeeded).toBeGreaterThan(0);
  });

  it("puts a stratum whose wrong-rate bound is over 5 % first, and one under it within budget", () => {
    const clean = Array.from({ length: 80 }, () => row({ family: "speed" }));
    const bad = Array.from({ length: 30 }, (_, i) => row({ result: i < 6 ? "wrong" : "ok" }));
    const s = summarizeProbes([...clean, ...bad], NOW);
    expect(s.strata.map((x) => [x.family, x.status])).toEqual([
      ["range", "over"],
      ["speed", "within"],
    ]);
    expect(s.total.checks).toBe(110);
    expect(s.posts).toBe(110);
  });

  it("does not count a miss against the bound, but shows the share of figures found", () => {
    const rows = Array.from({ length: 60 }, (_, i) => row({ result: i < 15 ? "missed" : "ok" }));
    const t = summarizeProbes(rows, NOW).total;
    expect(t.wrong).toBe(0);
    expect(t.status).toBe("within");
    expect(t.figuresFound).toBe(45);
    expect(t.figures).toBe(60);
  });

  it("keeps the tally as it stood a week ago for the trend", () => {
    const rows = [
      row({
        fixtureId: "a",
        probedAt: daysAgo(10),
        result: "wrong",
        checkDigest: gradedDigest("a"),
      }),
      row({ fixtureId: "a", probedAt: daysAgo(1), result: "ok", checkDigest: gradedDigest("a") }),
    ];
    const s = summarizeProbes(rows, NOW);
    expect(s.previous?.wrong).toBe(1);
    expect(s.total.wrong).toBe(0);
  });

  it("shows no trend across a grader change, which would be the grader's", () => {
    const week = (checkDigest: string) =>
      summarizeProbes(
        [
          row({ fixtureId: "a", probedAt: daysAgo(10), result: "wrong", checkDigest }),
          row({ fixtureId: "a", probedAt: daysAgo(1), checkDigest: gradedDigest("a") }),
        ],
        NOW,
      );
    expect(week("a").previous).toBeUndefined();
    expect(week("a").total.checks).toBe(1);
    expect(week(gradedDigest("a")).previous?.wrong).toBe(1);
  });

  it("does not take a check with no digest for one graded by the rules in force", () => {
    const now = row({ fixtureId: "a", checkDigest: gradedDigest("a") });
    // Stored before checks had digests.
    const undigested = row({ fixtureId: "a", probedAt: daysAgo(9), result: "wrong" });
    expect(summarizeProbes([undigested, now], NOW).previous).toBeUndefined();
    // A seed check never has one: it counts from the last check graded by other rules on.
    const seed = row({ fixtureId: "s", fixtureKind: "seed", probedAt: daysAgo(10) });
    const other = row({ fixtureId: "b", probedAt: daysAgo(9.5), checkDigest: "b" });
    expect(summarizeProbes([seed, now], NOW).previous?.checks).toBe(1);
    expect(summarizeProbes([seed, other, now], NOW).previous).toBeUndefined();
  });

  it("reads in one sentence, without a percentage it cannot back", () => {
    expect(probeSentence(summarizeProbes([], NOW))).toBe("No known-answer probe has run yet.");
    const few = probeSentence(summarizeProbes([row({ result: "wrong" }), row()], NOW));
    expect(few).toContain("1 wrong of 2 checks (too few to bound)");
    expect(few).not.toContain("bound 9");
  });
});

describe("a clean record that is only short of checks", () => {
  it("is never counted as a stratum over budget", () => {
    const s = summarizeProbes(
      Array.from({ length: 30 }, () => row()),
      NOW,
    );
    expect(s.total.status).toBe("over");
    expect(s.total.short).toBe(true);
    expect(probeSentence(s)).toContain("within budget so far");
    expect(probeSentence(s)).not.toContain("over budget");
  });
});

describe("independent units behind the bound", () => {
  it("counts a check and the same check on the post's variants once, wrong when any is", () => {
    const posts = Array.from({ length: 20 }, (_, i) => `post-${i}`);
    const rows = posts.flatMap((p) => [
      row({ fixtureId: p }),
      row({ fixtureId: `${p}~unit` }),
      row({ fixtureId: `${p}~distractor` }),
    ]);
    rows[1] = { ...rows[1]!, result: "wrong" };
    const t = tally(rows);
    expect(t.checks).toBe(60);
    expect(t.units).toBe(20);
    expect(t.wrongUnits).toBe(1);
    // Twenty units with one wrong is over budget; sixty separate checks would have bounded lower.
    expect(t.bound).toBeGreaterThan(
      tally(rows.map((r, i) => ({ ...r, fixtureId: `x-${i}` }))).bound,
    );
  });

  it("says too few while the independent units are under twenty, however many checks", () => {
    const rows = Array.from({ length: 10 }, (_, i) => [
      row({ fixtureId: `p-${i}` }),
      row({ fixtureId: `p-${i}~unit` }),
      row({ fixtureId: `p-${i}~removal` }),
    ]).flat();
    expect(tally(rows)).toMatchObject({ checks: 30, units: 10, status: "too_few" });
  });

  it("leaves a probe the chain failed on out of every tally, and shows it while it is the latest", () => {
    const failed = row({
      fixtureId: "broken",
      kind: "error",
      family: "error",
      result: "error",
      expected: "the chain reads the post",
      probedAt: daysAgo(2),
    });
    const s = summarizeProbes([failed, row({ fixtureId: "fine" })], NOW);
    expect(s.total.checks).toBe(1);
    expect(s.posts).toBe(1);
    expect(s.strata.map((x) => x.family)).toEqual(["range"]);
    expect(probeProblems([failed], NOW).map((r) => r.kind)).toEqual(["error"]);
    // Once the post reads again, the old failure is not shown.
    const later = row({ fixtureId: "broken", probedAt: daysAgo(1) });
    expect(probeProblems([failed, later], NOW)).toEqual([]);
  });
});
