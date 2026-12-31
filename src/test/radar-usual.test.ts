import { describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import type { RadarPost } from "@/entities/radar/record";
import { radarResult } from "@/entities/radar/result";
import { isMoreThanUsual } from "@/entities/radar/usual";
import { promiseText } from "@/features/radar/copy";
import { at, entry, everyDay, post, radarInput, type Post } from "./radar-input";

/**
 * "Reported more than usual" is a verdict, so it must not exist before eight recorded weeks do, must
 * appear by itself when they do, and must go, with its reason, when the filter changes.
 */

const OUTLETS = ["a", "b", "c", "d", "e", "f", "g", "h"];
/** So many outlets on a system in a week, all of them read in every week. */
const named = (id: string, week: number, outlets: number, over: Partial<RadarPost> = {}) =>
  OUTLETS.slice(0, outlets).map((o) => post(o, week, [id], over));
/** Every outlet, each week, so that none is new to the counts. */
const heard = (weeks: number) =>
  Array.from({ length: weeks }, (_, w) => OUTLETS.map((o) => post(o, w))).flat();
/** Levels of a system, the newest week first. */
const levels = (id: string, ...counts: number[]) => counts.flatMap((c, w) => named(id, w, c));

const night = (posts: Post[], stored: Drone[]) => radarResult(radarInput(posts, stored));
const waiting = (r: ReturnType<typeof night>) => r.promises.find((p) => p.id === "more_than_usual");

describe("reported more than usual", () => {
  const archive = (weeks: number) => [...everyDay(weeks), ...heard(weeks)];
  const burst = levels("burst", 6, 2, 3, 1, 2, 0, 2, 1, 2);

  it("appears by itself once eight recorded weeks lie before this one", () => {
    const since = [6, 5].map((day) => post("daily", -1, [], { day }));
    const eight = night([...archive(8), ...since, ...burst.slice(0, 17)], [entry("burst")]);
    expect(eight.moreThanUsual).toBeUndefined();
    expect(waiting(eight)).toMatchObject({ have: 7, need: 8, thisWeek: true, ready: "2027-04-07" });

    const nine = night([...archive(9), ...burst], [entry("burst")]);
    expect(waiting(nine)).toBeUndefined();
    expect(nine.moreThanUsual).toMatchObject({
      weeks: 8,
      over: 1,
      rows: [{ id: "burst", steady: 6, usual: { weeks: 8, min: 0, max: 3, median: 2 } }],
    });
  });

  it("needs more than every week compared, twice their median and three outlets", () => {
    const usual = { weeks: 8, min: 0, max: 4, median: 3 };
    expect(isMoreThanUsual(6, usual)).toBe(true);
    expect(isMoreThanUsual(5, usual)).toBe(false);
    expect(isMoreThanUsual(6, { ...usual, max: 6 })).toBe(false);
    expect(isMoreThanUsual(2, { weeks: 8, min: 0, max: 0, median: 0 })).toBe(false);
    expect(isMoreThanUsual(3, { weeks: 8, min: 0, max: 0, median: 0 })).toBe(true);
  });

  it("leaves out outlets new to the counts, which are more reading and not more reporting", () => {
    const fresh = ["x", "y", "z"].map((o) => post(o, 0, ["s"]));
    const r = night([...archive(9), ...named("s", 0, 2), ...fresh], [entry("s")]);
    expect(r.moreThanUsual!.over).toBe(0);
  });

  it("is taken back when the filter changes inside the weeks, and the page says why", () => {
    const old = (week: number) => (week >= 3 ? { gateVersion: "gate/1" } : {});
    const r = night([...everyDay(9, old), ...heard(3), ...burst], [entry("burst")]);
    expect(r.moreThanUsual).toBeUndefined();
    const promise = waiting(r)!;
    // This week and the two before it are under the filter in force.
    expect(promise).toMatchObject({ have: 2, otherFilter: 6 });
    expect(promiseText(promise).progress).toMatch(
      /^2 of 8 recorded weeks under filter version 2 before the newest week\..* 6 weeks were judged wholly or in part under another version of the filter and cannot be compared with\./,
    );
  });

  it("never counts a week recorded from the archive, nor compares a week that was not recorded", () => {
    const from = (week: number) => (over: (w: number) => boolean) =>
      over(week) ? { backfilled: true } : {};
    const one = night(
      [...everyDay(9, (w) => from(w)((x) => x === 5)), ...heard(9), ...burst],
      [entry("burst")],
    );
    expect(one.moreThanUsual).toBeUndefined();
    expect(waiting(one)).toMatchObject({ have: 7, otherFilter: 0 });
    // With a tenth week there are eight again, and the one from the archive is not among them.
    const high = levels("burst", 6, 2, 2, 1, 2, 7, 2, 1, 2, 2);
    const ten = night(
      [...everyDay(10, (w) => from(w)((x) => x === 5)), ...heard(10), ...high],
      [entry("burst")],
    );
    expect(ten.moreThanUsual!.rows[0]!.usual).toEqual({ weeks: 8, min: 1, max: 2, median: 2 });

    const now = night(
      [...everyDay(9, (w) => from(w)((x) => x === 0)), ...heard(9), ...burst],
      [entry("burst")],
    );
    expect(now.moreThanUsual).toBeUndefined();
    expect(promiseText(waiting(now)!).progress).toContain(
      "The newest week was not recorded whole, so it is compared with nothing.",
    );
  });

  it("gives an entry too young for eight weeks no verdict and counts it", () => {
    const young = entry("burst", { createdAt: at(6) });
    const r = night([...archive(9), ...burst], [young]);
    expect(r.moreThanUsual).toMatchObject({ over: 0, tooNew: 1 });
  });

  it("says how many rows it gave in the earlier weeks it could judge", () => {
    const r = night([...archive(11), ...levels("was", 0, 5, 1, 1)], [entry("was")]);
    expect(r.moreThanUsual).toMatchObject({ weeks: 10, over: 0 });
    expect(r.moreThanUsual!.earlier).toEqual([
      { from: "2027-03-15", more: 1, silent: 0 },
      { from: "2027-03-08", more: 0, silent: 0 },
    ]);
  });
});

describe("fell silent", () => {
  const quiet = levels("quiet", 0, 3, 4, 3, 1, 5, 3, 3, 0);
  const silent = (posts: Post[]) =>
    night([...everyDay(9), ...posts, ...quiet], [entry("quiet")]).moreThanUsual!.silent;

  it("needs three outlets in most of the weeks compared and none this week", () => {
    expect(silent(heard(9))).toMatchObject([
      { id: "quiet", weeksReported: 6, usual: { weeks: 8, median: 3 }, outlets: 4, read: 4 },
    ]);
    const half = levels("half", 0, 3, 3, 3, 3, 0, 1, 1, 1);
    const spoken = levels("spoken", 1, 3, 3, 3, 3, 3, 3, 3, 3);
    const r = night(
      [...everyDay(9), ...heard(9), ...half, ...spoken],
      [entry("half"), entry("spoken")],
    );
    expect(r.moreThanUsual!.silent).toEqual([]);
  });

  it("says so when the outlets that usually name it were not read", () => {
    const [row] = silent(heard(9).filter((p) => p.collectedAt < at(0, 6) || p.outlet === "a"));
    expect(row).toMatchObject({ outlets: 4, read: 1 });
  });
});
