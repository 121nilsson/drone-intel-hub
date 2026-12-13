import { describe, expect, it } from "vitest";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import {
  latestChecks,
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
      row({ fixtureId: "a", probedAt: daysAgo(10), result: "wrong" }),
      row({ fixtureId: "a", probedAt: daysAgo(1), result: "ok" }),
    ];
    const s = summarizeProbes(rows, NOW);
    expect(s.previous?.wrong).toBe(1);
    expect(s.total.wrong).toBe(0);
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
