import { describe, expect, it } from "vitest";
import {
  eventRows,
  firstRows,
  groupEventRows,
  isAhead,
  postCount,
} from "@/entities/drone/event-rows";
import {
  eventTime,
  firstSeen,
  publishedOn,
  sameEvent,
  timeline,
} from "@/entities/drone/reported-events";
import type { ReportedEvent, ReportedEventSource } from "@/entities/drone/types";
import { eventWording, periodText } from "@/shared/ui/event-labels";

const RSS = "Tue, 22 Dec 2026 08:26:27 +0000";
let n = 0;
const src = (evidence: string, over: Partial<ReportedEventSource> = {}): ReportedEventSource => ({
  source: "Defence Weekly · https://dw.example/a",
  sourceId: "dw|1",
  evidence,
  date: "2026-12-22T09:00:00.000Z",
  publishedAt: RSS,
  ...over,
});
const event = (
  over: Partial<ReportedEvent> = {},
  sources: ReportedEventSource[] = [src("The contract was signed in Bern on 16 December.")],
): ReportedEvent => ({ id: `e${++n}`, kind: "other", ...over, sources });

describe("the day of a report from an RSS feed", () => {
  it("places an undated event among the dated ones instead of above them all", () => {
    const undated = event({ place: "Kyiv" });
    const rows = [event({ date: "2030" }), undated, event({ date: "2026-12-16" })];
    expect(eventTime(undated)).toBe("2026-12-22");
    expect(timeline(rows).map((e) => e.date)).toEqual(["2030", undefined, "2026-12-16"]);
  });

  it("is the same day whichever way the feed writes the time", () => {
    const iso = event({}, [src("a", { publishedAt: "2026-12-22T08:26:27.000Z" })]);
    expect(sameEvent(event({}, [src("a")]), iso)).toBe(true);
    // Same weekday and date in another year: cut to ten characters they read alike.
    const older = event({}, [src("a", { publishedAt: "Tue, 22 Dec 2020 08:26:27 +0000" })]);
    expect(sameEvent(event({}, [src("a")]), older)).toBe(false);
  });

  it.each([
    ["2026-12-22 00:30:00", "2026-12-22"],
    ["2026-12-22", "2026-12-22"],
    ["22 Dec 2026 00:30", "2026-12-22"],
    ["2026-12-22T00:30:00+02:00", "2026-12-21"],
    ["Tue, 22 Dec 2026 00:30:00 GMT", "2026-12-22"],
  ])("%s is the UTC day %s on any machine", (publishedAt, day) => {
    expect(publishedOn(src("a", { publishedAt }))).toBe(day);
  });

  it("can be the earliest a system is seen, and falls back to when the post was read", () => {
    const e = event({}, [src("a", { publishedAt: "Mon, 01 Dec 2025 08:00:00 +0000" })]);
    expect(firstSeen({ reportedEvents: [event({ date: "2026-12-16" }), e] })).toMatchObject({
      date: "2025-12-01",
      basis: "report",
    });
    expect(eventTime(event({}, [src("a", { publishedAt: "not a date" })]))).toBe("2026-12-22");
  });
});

describe("rows of the timeline", () => {
  const bern = { date: "2026-12-16", place: "Bern", country: "CH" };

  it("shows a sentence filed with and without a kind once, under the kind that was read", () => {
    const rows = eventRows([
      event({ ...bern, kind: "delivery" }),
      event(bern, [src("the contract was signed in Bern on 16 December")]),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.event.kind).toBe("delivery");
    expect(rows[0]!.passages.map((p) => p.evidence)).toEqual([
      "The contract was signed in Bern on 16 December.",
    ]);
  });

  it.each([
    ["dates", { date: "2028" }, { date: "2030" }],
    ["places", { place: "Kyiv" }, { place: "Odesa" }],
    ["countries", { country: "UA" }, { country: "PL" }],
    ["kinds", { kind: "strike" as const }, { kind: "shootdown" as const }],
    ["days in words", { place: "Samara", dateLabel: "on Monday" }, { dateLabel: "on Friday" }],
    [
      "halves of a year",
      { date: "2030", dateLabel: "early 2030" },
      { date: "2030", dateLabel: "late 2030" },
    ],
  ])("keeps two events of one sentence apart when it states two %s", (_what, a, b) => {
    expect(eventRows([event(a), event(b)])).toHaveLength(2);
  });

  it("does not let an event without a kind join a strike and a shootdown", () => {
    const rows = eventRows([
      event({ kind: "strike" }),
      event({ kind: "other" }),
      event({ kind: "shootdown" }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it("does not merge the same words of two posts, but counts both behind one event", () => {
    const other = src("The contract was signed in Bern on 16 December.", { sourceId: "dw|2" });
    expect(eventRows([event(), event({}, [other])])).toHaveLength(2);
    const [row] = eventRows([event({}, [src("The contract"), other])]);
    expect(row).toMatchObject({ posts: 2, outlets: 1 });
  });

  it("keeps the longest of a passage read twice from one post", () => {
    const rows = eventRows([event({}, [src("First units in 2028"), src("First units in 2028.")])]);
    expect(rows[0]!.passages.map((p) => p.evidence)).toEqual(["First units in 2028."]);
    expect(postCount(rows)).toBe(1);
  });

  it("compares passages at whole words", () => {
    const rows = eventRows([event({}, [src("hit 10")]), event({}, [src("hit 100")])]);
    expect(rows).toHaveLength(2);
    expect(eventRows([event({}, [src("Kyiv, hit")]), event({}, [src("Kyiv")])])).toHaveLength(1);
  });

  it("finds a passage at its second mention, and drops every passage a longer one holds", () => {
    expect(
      eventRows([event({}, [src("hit 100, then hit 10")]), event({}, [src("hit 10")])]),
    ).toHaveLength(1);
    const [row] = eventRows([
      event({}, [
        src("The contract"),
        src("signed in Bern"),
        src("The contract was signed in Bern"),
      ]),
    ]);
    expect(row!.passages.map((p) => p.evidence)).toEqual(["The contract was signed in Bern"]);
  });

  it("keeps the wording of the date whichever reading has it", () => {
    const rows = eventRows([event(), event({ dateLabel: "over the past 24 hours" })]);
    expect(rows.map((r) => r.event.dateLabel)).toEqual(["over the past 24 hours"]);
  });

  it("does not change what is stored", () => {
    const events = [event({ ...bern, kind: "delivery" }), event(bern)];
    const before = structuredClone(events);
    eventRows(events);
    expect(events).toEqual(before);
  });
});

describe("groups of the timeline", () => {
  const TODAY = "2026-12-22";
  const rows = eventRows(
    [
      event({ date: "2030" }),
      event({ date: "2028" }),
      event({ date: "2026-12-16" }),
      event({ date: "2026-12" }),
      event({ date: "2025" }),
      event({}),
    ].map((e, i) => ({ ...e, sources: [src(`sentence number ${i}`)] })),
  );
  const shape = (by: "month" | "day") =>
    groupEventRows(rows, TODAY, by).map((g) => [g.kind, g.period, g.rows.length]);

  it("puts what lies ahead first, then months, then what states no date", () => {
    expect(shape("month")).toEqual([
      ["ahead", "", 2],
      ["period", "2026-12", 2],
      ["period", "2025", 1],
      ["undated", "", 1],
    ]);
  });

  it("by day, places an undated event on the day it was reported", () => {
    expect(shape("day")).toEqual([
      ["ahead", "", 2],
      ["period", "2026-12-22", 1],
      ["period", "2026-12-16", 1],
      ["period", "2026-12", 1],
      ["period", "2025", 1],
    ]);
  });

  it("puts a month after the days that start with it", () => {
    const dates = ["2026-12", "2026-12-01", "2026"].map((date) => event({ date }));
    expect(timeline(dates).map((e) => e.date)).toEqual(["2026-12-01", "2026-12", "2026"]);
  });

  it("cut to the first rows, still says how many each group has", () => {
    const cut = firstRows(groupEventRows(rows, TODAY, "month"), 3);
    expect(cut.map((g) => [g.kind, g.rows.length, g.total])).toEqual([
      ["ahead", 2, 2],
      ["period", 1, 2],
    ]);
  });

  it("does not call today, this month or this year ahead", () => {
    for (const date of [TODAY, "2026-12", "2026"])
      expect(isAhead(event({ date }), TODAY)).toBe(false);
    expect(isAhead(event({ date: "2026-12-23" }), TODAY)).toBe(true);
    expect(isAhead(event({}), TODAY)).toBe(false);
  });
});

describe("dates in words", () => {
  it("heads a day, a month and a year", () => {
    expect(["2026-12-21", "2026-12", "2026"].map(periodText)).toEqual([
      "21 December 2026",
      "December 2026",
      "2026",
    ]);
  });

  it.each([
    ["2030", "first quarter of 2030", "first quarter of 2030"],
    [undefined, "over the past 24 hours", "over the past 24 hours"],
    ["2026-12", "early December 2026", "early December 2026"],
    ["2026-12", "in December 2026", undefined],
    ["2026-12-16", "16 December", undefined],
    ["2026-12-16", "on December 16, 2026", undefined],
    ["2025-12-10", "10th December", undefined],
    ["2026-12-04", "Dec. 4, 2026", undefined],
    ["2026-12-21", "21 грудня 2026", undefined],
    ["2026-12-12", "12 декабря", undefined],
    ["2026-12-11", "today", undefined],
    ["2026-12-16", "14-16 December", "14-16 December"],
    ["2027-12-31", "by 31 December 2027", "by 31 December 2027"],
    ["2026-12-09", "since 9 December", "since 9 December"],
    ["2026-03-12", "12 March 2025", "12 March 2025"],
    ["2027", "2027", undefined],
    ["2027", undefined, undefined],
  ])("%s with the wording %s shows %s", (date, dateLabel, shown) => {
    expect(eventWording({ ...(date ? { date } : {}), ...(dateLabel ? { dateLabel } : {}) })).toBe(
      shown,
    );
  });
});
