import { expect, it } from "vitest";
import { signals, weekSeries, type FleetRow } from "@/entities/ops/ai-performance";
import { DAY_MS } from "@/entities/ops/ai-budget";
import { breakDown } from "@/features/autonomy/performance/traffic-data";
import type { PerformanceReport, TrafficRow } from "@/shared/contracts/ai-performance";

const start = Date.parse("2026-12-12T22:00:00Z");
function provider(): FleetRow {
  const daily = { allowance: 100, weeklyRemaining: 500, remaining: 50, untracked: 0 };
  return {
    provider: "alpha",
    active: true,
    account: "shared",
    weekly: { input: 1000, output: null },
    raw: { input: null, output: 500 },
    reservePercent: 10,
    free: false,
    pauses: [],
    status: {
      provider: "alpha",
      account: "shared",
      estimated: false,
      incomplete: 0,
      nextDay: new Date(start + 3 * DAY_MS).toISOString(),
      nextWeek: new Date(start + 7 * DAY_MS).toISOString(),
      limits: { input: { daily, rawRemaining: null }, output: { daily: null, rawRemaining: 140 } },
    },
  };
}
it("uses the account clock and projects weighted spend separately from its reserve", () => {
  const row = provider();
  const history = [
    { account: "shared", day: 0, input: 100, output: 5 },
    { account: "shared", day: 1, input: 300, output: 10 },
    { account: "other", day: 0, input: 500, output: 10 },
  ];
  const series = weekSeries(row, history, start + 2 * DAY_MS, "input")!;
  expect(series).toMatchObject({
    used: 400,
    remaining: 500,
    reserve: 100,
    limit: 900,
    forecast: 1400,
    over: true,
  });
  expect(series.points.map((p) => p.actual)).toEqual([0, 100, 400, null]);
  expect(weekSeries(row, history, start + 2 * DAY_MS, "output")).toBeNull();
  expect(weekSeries(row, [], start, "input")!.forecast).toBeNull();
});
it("only projects from covered time and includes a correction once", () => {
  const row = provider();
  row.status!.trackedFrom = start + 3 * DAY_MS;
  row.status!.limits.input.daily!.untracked = 300;
  row.status!.limits.input.correction = 20;
  const history = [{ account: "shared", day: 3, input: 25, output: 0 }];
  const series = weekSeries(row, history, start + 3.5 * DAY_MS, "input")!;
  expect(series.points[0]?.day).toBe(3);
  expect(series).toMatchObject({ forecast: 200, limit: 620, untracked: 300, correction: 20 });
});
it("flags a budget already exceeded when no projected spend remains", () => {
  const row = provider();
  row.status!.limits.input.daily!.weeklyRemaining = 0;
  const history = [{ account: "shared", day: 6, input: 950, output: 0 }];
  expect(weekSeries(row, history, start + 7 * DAY_MS, "input")).toMatchObject({
    forecast: 950,
    limit: 900,
    over: true,
  });
});
it("combines operational signals with free, estimated and exhausted states", () => {
  const row = provider();
  expect(signals(row)).toEqual(["Healthy"]);
  row.status!.limits.output.rawRemaining = 100;
  expect(signals(row)).toEqual(["Warning"]);
  row.status!.limits.input.daily!.remaining = 0;
  row.status!.incomplete = 1;
  expect(signals(row)).toEqual(["Exhausted", "Estimated"]);
  delete row.status;
  row.free = true;
  row.throttledUntil = "2026-12-14T22:00:00Z";
  row.pauses = [{ model: "m", until: row.throttledUntil, reason: "timeout" }];
  expect(signals(row)).toEqual(["Free", "Cooldown", "Throttled"]);
  expect(signals({ ...row, error: "Invalid configuration" })).toContain("Paused");
});
it("does not count the model summary twice, merge providers or lose smaller series", () => {
  const traffic: TrafficRow[] = [];
  for (let i = 0; i < 7; i++) {
    const r = {
      provider: "p" + i,
      model: "same",
      day: null,
      purpose: null,
      sent: 2,
      successes: 1,
      timeouts: 1,
      transport: 0,
      http: 0,
      unusable: 0,
      incomplete: 0,
      input: 10,
      output: 5,
      weightedInput: 0,
      weightedOutput: i * 5,
      p50: 10,
      p95: 10,
    };
    traffic.push(r, { ...r, day: "2026-12-12", purpose: "purpose" + i });
  }
  const report: PerformanceReport = {
    days: 7,
    asOf: start,
    week: [],
    traffic,
    available: true,
    fleet: [],
  };
  const data = breakDown(report, "", "raw", "both");
  expect(data.total).toBe(105);
  expect(data.days[6]?.values).toEqual([15, 15, 15, 15, 15, 30]);
  expect(data.slices.at(-1)).toEqual({ name: "Other purposes", value: 30 });
  expect(data.sent).toBe(14);
  expect(breakDown(report, "p0", "weighted", "output").total).toBe(0);
  expect(breakDown(report, "p2", "weighted", "output").total).toBe(10);
  expect(breakDown(report, "p2", "raw", "input").total).toBe(10);
});
