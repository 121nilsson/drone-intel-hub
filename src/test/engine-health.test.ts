import { describe, expect, it } from "vitest";
import { headlineCount, headlineTrend } from "@/entities/drone/headline-count";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { ceilingSentence, ceilingUses, nearCeilings } from "@/features/autonomy/ceilings";
import { thingsToLookAt, type EngineReadings } from "@/features/autonomy/engine-view";
import { sourceStanding } from "@/features/autonomy/source-standing";
import type { CostCeiling } from "@/shared/contracts/cost-report";
import type { TaskStatus } from "@/shared/infra/task-runs.server";
import { jobBroken, needsAttention } from "@/shared/ui/use-job-status";
import type { MonitoredSource } from "@/entities/source/types";

const claim = (state: string, over: object = {}): SpecClaim =>
  ({
    value: 40,
    unit: "km",
    source: "Feed",
    date: "2026-12-01",
    verification: { state, checks: [] },
    ...over,
  }) as unknown as SpecClaim;
const system = (id: string, claims: SpecClaim[], over: Partial<Drone> = {}): Drone =>
  ({
    id,
    name: id,
    specs: [{ key: "range", label: "Range", claims }],
    ...over,
  }) as unknown as Drone;

describe("systems with a confirmed headline figure", () => {
  it("counts a rejected figure as none, and leaves out merged and unrelated systems", () => {
    expect(
      headlineCount([
        system("a", [claim("verified")]),
        system("b", [claim("uncertain")]),
        system("c", [claim("rejected")]),
        system("d", [claim("verified")], { scope: "other" }),
        system("e", [claim("verified")], { mergedInto: "a" }),
        system("f", [claim("verified")], { scope: "unmanned" }),
        system("g", [claim("uncertain")], { scope: "counter_uas" }),
      ]),
    ).toEqual({
      systems: 5,
      withFigure: 4,
      confirmed: 2,
      scoped: { systems: 2, confirmed: 1 },
    });
  });
});

describe("the count against an earlier one", () => {
  const at = Date.parse("2026-12-22T12:00:00Z");
  const point = (daysAgo: number, confirmed: number) => ({
    at: at - daysAgo * 86_400_000,
    confirmed,
    systems: 300,
  });
  const now = {
    systems: 310,
    withFigure: 60,
    confirmed: 40,
    scoped: { systems: 80, confirmed: 30 },
  };

  it("holds today against the last count a week old, not the newest or the oldest", () => {
    expect(headlineTrend(now, [point(20, 5), point(8, 30), point(1, 39)], at)).toBe(
      "10 more than on 2026-12-14, when it was 30 of 300.",
    );
  });

  it("takes the oldest while there is no week, and says so when there is not a day", () => {
    expect(headlineTrend(now, [point(3, 42), point(2, 41)], at)).toContain(
      "2 fewer than on 2026-12-19",
    );
    expect(headlineTrend(now, [point(0.1, 40)], at)).toContain(
      "first comparison shows after a day",
    );
  });
});

const ceiling = (id: string, used: number, of = 100): CostCeiling =>
  ({
    id,
    name: id,
    stops: `${id} stops`,
    counted: "UTC day",
    output: { used, ceiling: of, kind: "raw" },
  }) as unknown as CostCeiling;

describe("daily ceilings", () => {
  it("calls 80 % and more near, most used first", () => {
    const near = nearCeilings([ceiling("a", 80), ceiling("b", 120), ceiling("c", 79)]);
    expect(near.map((u) => u.id)).toEqual(["b:output", "a:output"]);
    expect(ceilingSentence(near[0]!)).toBe("b has used all of today's output tokens");
  });

  it("never rounds a ceiling that still has room up to all of it", () => {
    expect(ceilingSentence(ceilingUses([ceiling("a", 99.9)])[0]!)).toContain("99%");
  });

  it("leaves out a ceiling of 0, which is off", () => {
    expect(ceilingUses([ceiling("a", 5, 0)])).toEqual([]);
  });
});

describe("a job that is broken now", () => {
  const job = (over: Partial<TaskStatus>): TaskStatus => ({
    name: "j",
    label: "Job",
    every: "Every hour",
    does: "",
    recentMs: [],
    recentFailures: 0,
    ...over,
  });
  const last = (status: string) =>
    ({ status, trigger: "schedule", startedAt: "2026-12-22T00:00:00Z" }) as TaskStatus["last"] & {};

  it("is one whose latest run failed, was cut off or never came", () => {
    expect(jobBroken(job({ last: last("failed") }))).toBe(true);
    expect(jobBroken(job({ last: last("interrupted") }))).toBe(true);
    expect(jobBroken(job({ last: last("ok"), late: true }))).toBe(true);
  });

  it("is not one that failed earlier and has run well since", () => {
    expect(jobBroken(job({ last: last("ok"), recentFailures: 4 }))).toBe(false);
    expect(needsAttention(job({ last: last("ok"), recentFailures: 4 }))).toBe(false);
    expect(needsAttention(job({ last: last("alert") }))).toBe(true);
  });

  it("comes before warnings on Engine health, and what is merely off comes last", () => {
    const readings = {
      jobs: [job({ last: last("failed"), label: "Nightly backup" })],
      switches: { switches: [{ name: "probe", on: false }], settings: [] },
      cost: { ceilings: [ceiling("Second reader", 90)] },
      ops: null,
      notify: null,
      sources: sourceStanding([]),
    } as unknown as EngineReadings;
    expect(thingsToLookAt(readings).map((i) => [i.id, i.tone])).toEqual([
      ["jobs", "danger"],
      ["ceiling:Second reader:output", "warning"],
      ["switches", "muted"],
    ]);
  });
});

describe("how the sources stand", () => {
  it("counts a stored error only while the source is still fetched", () => {
    const s = (over: object) => ({ id: "s", name: "s", ...over }) as unknown as MonitoredSource;
    expect(
      sourceStanding([
        s({ autoSync: true, lastError: "timeout" }),
        s({ autoSync: false, lastError: "gone", disabledReason: "kept failing" }),
        s({ autoSync: false }),
        s({ autoSync: true }),
      ]),
    ).toEqual({ total: 4, failing: 1, off: 2, offBySystem: 1 });
  });
});
