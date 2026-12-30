import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone, ReportedEvent } from "@/entities/drone/types";
import type { Incident } from "@/entities/incident/types";
import { entryResolver } from "@/entities/briefing/briefing-data";
import { outletName } from "@/entities/briefing/outlets";
import { eventRows, incidentsBefore, unplacedReasons } from "@/features/briefing/week-events";
import type { FigureChange } from "@/entities/briefing/week-figures";
import { weekReports } from "@/features/briefing/week-reports";
import { tallyWeek } from "@/entities/briefing/week-tally";
import { whyReported } from "@/features/briefing/why-reported";

/** The Briefing's week: what was reported, how it compares, and in which order it is told. */

const NOW = Date.parse("2026-12-22T12:00:00Z");
const DAY = 86_400_000;
const FROM = NOW - 7 * DAY;
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

const drone = (id: string, over: Partial<Drone> = {}) =>
  ({ id, name: id, specs: [], evolution: [], ...over }) as unknown as Drone;
const post = (id: string, outlet: string, over: Partial<RawDispatch> = {}): RawDispatch => ({
  id,
  sourceId: outlet,
  sourceName: outlet,
  externalId: id,
  url: `https://example.com/${id}`,
  text: `The report ${id} is about the drones that were seen over the city.`,
  createdAt: at(1),
  publishedAt: at(1),
  status: "processed",
  droneIds: ["a"],
  ...over,
});
const incident = (over: Partial<Incident>): Incident => ({
  id: "i",
  kind: "strike",
  weapons: ["drone"],
  reportedOn: "2026-12-21",
  systems: [],
  reports: [],
  outlets: 1,
  ...over,
});
const event = (over: Partial<ReportedEvent>): ReportedEvent =>
  ({ id: "e", kind: "test", sources: [{ source: "Outlet A", date: at(1) }], ...over }) as never;

describe("the week's tally", () => {
  const resolve = (id: string) => (id === "gone" ? undefined : id);
  it("counts two weeks apart and two feeds of one outlet once", () => {
    const posts = [
      post("1", "Ukrinform (War)"),
      post("2", "Ukrinform"),
      post("3", "Rybar", { publishedAt: at(9) }),
      post("4", "Rybar", { droneIds: ["gone"] }),
    ];
    const week = tallyWeek(posts, { from: FROM, to: Infinity }, resolve);
    expect(week).toMatchObject({ posts: 3, outlets: 2, linked: 2 });
    expect(week.systems.get("a")).toEqual({ posts: 2, outlets: ["Ukrinform (War)"] });
    expect(tallyWeek(posts, { from: FROM - 7 * DAY, to: FROM }, resolve).posts).toBe(1);
  });

  it("counts a post under the entry its system was merged into", () => {
    const into = drone("into");
    const merged = drone("old", { mergedInto: "into" } as Partial<Drone>);
    const today = entryResolver([into], [into, merged]);
    expect(today("into")).toBe("into");
    expect(today("unknown")).toBeUndefined();
  });
});

describe("the week's events", () => {
  it("puts the most widely reported first and what is only looked back on last", () => {
    const { rows } = eventRows(
      [],
      [
        incident({ id: "one", date: "2026-12-21" }),
        incident({ id: "three", date: "2026-12-20", outlets: 3 }),
        incident({ id: "history", date: "2026-08-01", outlets: 9 }),
        incident({ id: "month", date: "2026-12", outlets: 2 }),
      ],
      NOW,
    );
    expect(rows.map((r) => r.key)).toEqual(["three", "month", "one", "history"]);
  });

  it("does not list a planned delivery as something that happened, and counts it", () => {
    const filed = [
      { drone: drone("a"), event: event({ id: "d", kind: "delivery", date: "2027" }) },
      { drone: drone("a"), event: event({ id: "t", kind: "test", date: "2026-12-20" }) },
    ];
    const { rows, ahead } = eventRows(filed, [], NOW);
    expect(rows.map((r) => r.kind)).toEqual(["test"]);
    expect(ahead).toBe(1);
  });

  it("takes strikes from the incidents once, and from the systems only without them", () => {
    const filed = [
      { drone: drone("a"), event: event({ kind: "strike" }) },
      { drone: drone("b"), event: event({ kind: "strike" }) },
    ];
    const both = incident({ systems: ["a", "b"].map((id) => ({ id, name: id })) });
    expect(eventRows(filed, [both], NOW).rows).toHaveLength(1);
    expect(eventRows(filed, undefined, NOW).rows).toHaveLength(2);
  });

  it("says why events are not on the map, most common first", () => {
    const place = {} as NonNullable<Incident["place"]>;
    expect(
      unplacedReasons([
        incident({ place }),
        incident({}),
        incident({ unplaced: "ambiguous" }),
        incident({ unplaced: "ambiguous" }),
      ]),
    ).toEqual([
      { reason: "ambiguous", count: 2 },
      { reason: "no_place", count: 1 },
    ]);
  });

  it("compares with the week before only when both weeks were read", () => {
    const incidents = [
      incident({ date: "2026-12-20" }),
      incident({ date: "2026-12-12" }),
      incident({ date: "2026-12-01" }),
    ];
    const compare = (unreadDays: string[]) => incidentsBefore({ incidents, unreadDays }, NOW);
    expect(compare(["2026-12-01"])).toEqual({ before: 1 });
    expect(compare(["2026-12-12", "2026-12-18"])).toEqual({ unread: 2 });
  });
});

describe("the week's reports", () => {
  const run = (posts: RawDispatch[], events: Incident[] = []) =>
    weekReports({
      posts,
      from: FROM,
      resolve: (id) => id,
      drones: [drone("a")],
      figures: [],
      events: eventRows([], events, NOW).rows,
    });

  it("ranks by outlets, a repost counted under the post it repeats, before time", () => {
    const reports = run([
      post("newest", "A", { publishedAt: at(0) }),
      post("carried", "B", { publishedAt: at(5) }),
      post("copy", "C", { status: "duplicate", duplicateOf: "carried", text: "" }),
    ]);
    expect(reports.map((r) => [r.id, r.outlets.length])).toEqual([
      ["carried", 2],
      ["newest", 1],
    ]);
  });

  it("puts one that gave an event before one that only names a system, and tells it once", () => {
    const strike = incident({
      reports: ["x", "y"].map((postId) => ({
        postId,
        source: postId,
        quote: "",
        reportedOn: "2026-12-21",
        readBy: "extraction" as const,
      })),
    });
    const reports = run(
      [post("named", "A", { publishedAt: at(0) }), post("x", "x"), post("y", "y")],
      [strike],
    );
    expect(reports.map((r) => r.id)).toEqual(["x", "named"]);
  });

  it("gives a post in another language an English line from what was read", () => {
    const [report] = run([
      post("ru", "A", {
        text: "Российские войска нанесли удар по объектам, сообщили в ведомстве.",
      }),
    ]);
    expect(report).toMatchObject({ headline: "Names a", own: false });
    expect(run([post("en", "A")])[0]).toMatchObject({ own: true });
  });
});

describe("why a system was in the news", () => {
  const figure = (over: Partial<FigureChange>) =>
    ({ drone: drone("a"), spec: { label: "Range" }, ...over }) as FigureChange;
  const strikes = eventRows(
    [],
    ["1", "2"].map((id) => incident({ id, systems: [{ id: "a", name: "a" }] })),
    NOW,
  ).rows;

  it("says what happened, a purchase and a new figure, and nothing when it was only named", () => {
    const week = { events: strikes, figures: [figure({})], bought: new Set<string>() };
    expect(whyReported("a", week)).toBe("2 strikes, new figure: range");
    expect(whyReported("a", { ...week, bought: new Set(["a"]) })).toBe("2 strikes, purchase");
    expect(whyReported("b", week)).toBe("");
  });
});

it("names an outlet without its feed, and keeps a name that is nothing else", () => {
  expect(outletName("Defense Express (UA RSS) · https://example.com/a")).toBe("Defense Express");
  expect(outletName("militarnyi.com")).toBe("militarnyi.com");
  expect(outletName("(RSS)")).toBe("(RSS)");
});
