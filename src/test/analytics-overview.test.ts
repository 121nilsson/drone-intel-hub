import { describe, expect, it } from "vitest";
import { chart, point } from "@/entities/analytics/charts";
import { unfinishedShare, overviewAnswers } from "@/features/analytics/overview-answers";

const activity = (...points: ReturnType<typeof point>[]) =>
  chart(0, "Activity explorer", "line", "count", "", points, true);
const D1 = "2026-12-21";
const D2 = "2026-12-22";

describe("the share of job runs that did not finish", () => {
  it("is zero, not a gap, for a period with runs and no failure", () => {
    const c = unfinishedShare(
      activity(
        point(D1, 50, "Jobs"),
        point(D2, 40, "Jobs"),
        point(D2, 8, "Failed jobs"),
        point(D2, 2, "Interrupted jobs"),
      ),
    );
    expect(c.points.map((p) => [p.label, p.value])).toEqual([
      [D1, 0],
      [D2, 25],
    ]);
  });
});

describe("the overview's four answers", () => {
  const charts = [
    activity(
      point(D1, 100, "Reports"),
      point(D1, 25, "Duplicates"),
      point(D1, 50, "Jobs"),
      point(D1, 1, "Failed jobs"),
    ),
    chart(2, "Reporting volume", "column", "posts", "", [point(D1, 100)], true),
    chart(25, "Verification evolution", "area", "claims", "", [
      point("2026-12-21T01:00:00.000Z", 5, "verified"),
      point("2026-12-22T01:00:00.000Z", 30, "verified"),
      point("2026-12-22T01:00:00.000Z", 70, "uncertain"),
    ]),
    chart(66, "F1 over time", "line", "%", "", [
      point("2026-12-21T03:45:00.000Z", 35, "", { n: 100 }),
      point("2026-12-22T03:45:00.000Z", 42, "", { n: 90 }),
    ]),
  ];

  it("each have one chart and say what it comes to", () => {
    const [collects, knows, right, runs] = overviewAnswers(charts);
    expect(collects!.answer).toMatch(/^100 posts collected, 25\s?% of them copies/);
    expect(knows!.answer).toContain("30 of 100 claims verified after the last run, 2026-12-22");
    expect(right!.answer).toContain("F1 0.42 on 2026-12-22, from 90 reports");
    expect(runs!.answer).toBe("50 job runs, 1 failed and 0 were interrupted.");
    expect([collects, knows, right, runs].map((a) => a!.chart?.id)).toEqual([2, 25, 66, -2]);
  });

  it("say that there is nothing to answer from instead of showing a zero", () => {
    for (const a of overviewAnswers([])) expect(a.answer).toMatch(/^No .* in this range\.$/);
  });
});
