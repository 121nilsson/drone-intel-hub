import { describe, expect, it } from "vitest";
import {
  cronPeriodMs,
  describeMiss,
  overdueTasks,
  parseCron,
  previousCronTick,
} from "@/shared/contracts/catch-up";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";

const at = (s: string) => new Date(s);
const daily = { name: "d", cron: "30 2 * * *" };
const hourly = { name: "h", cron: "20 * * * *" };
const sixHourly = { name: "s", cron: "3 */6 * * *" };
const weekly = { name: "w", cron: "40 1 * * 1" };

describe("previousCronTick", () => {
  it("finds the latest tick at or before a time", () => {
    expect(previousCronTick("30 2 * * *", at("2026-12-10T22:15:00Z"))?.toISOString()).toBe(
      "2026-12-10T02:30:00.000Z",
    );
    expect(previousCronTick("30 2 * * *", at("2026-12-11T02:30:00Z"))?.toISOString()).toBe(
      "2026-12-11T02:30:00.000Z",
    );
    // across a day boundary
    expect(previousCronTick("30 2 * * *", at("2026-12-11T00:10:00Z"))?.toISOString()).toBe(
      "2026-12-10T02:30:00.000Z",
    );
    expect(previousCronTick("3 */6 * * *", at("2026-12-11T05:59:00Z"))?.toISOString()).toBe(
      "2026-12-11T00:03:00.000Z",
    );
    expect(previousCronTick("7,22,37,52 * * * *", at("2026-12-11T10:30:00Z"))?.toISOString()).toBe(
      "2026-12-11T10:22:00.000Z",
    );
  });

  it("finds the weekly tick (Monday 01:40; 2026-12-11 is a Friday)", () => {
    expect(previousCronTick("40 1 * * 1", at("2026-12-11T12:00:00Z"))?.toISOString()).toBe(
      "2026-12-07T01:40:00.000Z",
    );
    expect(previousCronTick("40 1 * * 1", at("2026-12-07T01:39:00Z"))?.toISOString()).toBe(
      "2026-11-30T01:40:00.000Z",
    );
  });

  it("supports ranges and rejects what it does not understand", () => {
    expect(previousCronTick("0 9-11 * * *", at("2026-12-11T12:00:00Z"))?.toISOString()).toBe(
      "2026-12-11T11:00:00.000Z",
    );
    for (const bad of [
      "* * * *",
      "L * * * *",
      "60 * * * *",
      "*/0 * * * *",
      "1 1 1 * 1",
      "5-1 * * * *",
    ]) {
      expect(() => parseCron(bad), bad).toThrow();
    }
  });

  it("understands every entry of SCHEDULED_TASKS", () => {
    const now = at("2026-12-11T12:00:00Z");
    for (const t of SCHEDULED_TASKS) {
      expect(() => parseCron(t.cron), t.name).not.toThrow();
      const tick = previousCronTick(t.cron, now);
      expect(tick, t.name).toBeDefined();
      expect(tick!.getTime()).toBeLessThanOrEqual(now.getTime());
      expect(cronPeriodMs(t.cron), t.name).toBeGreaterThan(0);
    }
  });
});

describe("overdueTasks", () => {
  const now = at("2026-12-11T10:00:00Z");

  it("a daily job whose tick passed while nothing ran is overdue; one that ran after it is not", () => {
    const last = new Map([["d", at("2026-12-10T02:30:05Z")]]);
    const o = overdueTasks([daily], last, now);
    expect(o).toHaveLength(1);
    expect(o[0]!.tick.toISOString()).toBe("2026-12-11T02:30:00.000Z");
    const ran = new Map([["d", at("2026-12-11T02:30:05Z")]]);
    expect(overdueTasks([daily], ran, now)).toEqual([]);
  });

  it("a job that never ran is overdue; an hourly job never is", () => {
    const o = overdueTasks([daily, hourly], new Map(), now);
    expect(o.map((x) => x.name)).toEqual(["d"]);
    expect(o[0]!.last).toBeUndefined();
  });

  it("a six-hourly and a weekly job are caught up", () => {
    const o = overdueTasks([sixHourly, weekly], new Map(), now);
    expect(o.map((x) => x.name).sort()).toEqual(["s", "w"]);
  });

  it("a run in progress (started after the tick) is not overdue", () => {
    const last = new Map([["d", at("2026-12-11T02:30:02Z")]]);
    expect(overdueTasks([daily], last, now)).toEqual([]);
  });

  it("waits 30 minutes after a tick", () => {
    const early = overdueTasks([daily], new Map(), at("2026-12-11T02:40:00Z"));
    expect(early[0]!.tick.toISOString()).toBe("2026-12-10T02:30:00.000Z");
    const justOver = overdueTasks([daily], new Map(), at("2026-12-11T03:00:00Z"));
    expect(justOver[0]!.tick.toISOString()).toBe("2026-12-11T02:30:00.000Z");
  });

  it("orders by the missed tick, oldest first", () => {
    const o = overdueTasks([daily, weekly, sixHourly], new Map(), now);
    expect(o.map((x) => x.name)).toEqual(["w", "d", "s"]);
  });

  it("describes a miss in one line", () => {
    const [o] = overdueTasks([daily], new Map(), now);
    expect(describeMiss(o!, now)).toBe("d: missed the 02:30 run, last ran never");
  });
});
