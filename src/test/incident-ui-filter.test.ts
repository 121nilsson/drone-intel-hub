import { describe, expect, it } from "vitest";
import { UNPLACED_REASONS } from "@/entities/incident/types";
import {
  fromFeedParams,
  incidentsByPost,
  parseFeedSearchParams,
  toFeedSearch,
} from "@/features/dispatches/filters";
import {
  countPerDay,
  daysOf,
  filterIncidents,
  filterOptions,
  inDayRange,
  rangeOf,
  unplacedGroups,
} from "@/features/incidents/filter";
import { parseEventsSearch, withSearch } from "@/features/incidents/search";
import { buildBriefing } from "@/entities/briefing/briefing-data";
import { placeWords } from "@/entities/incident/place-words";
import {
  UNPLACED_LABEL,
  incidentDateText,
  incidentPlaceText,
  outletsText,
} from "@/shared/ui/event-labels";
import { incident, place } from "./incident-ui-fixtures";

describe("the address of the Events page", () => {
  it("keeps what it knows and drops the rest", () => {
    expect(
      parseEventsSearch({
        days: 30,
        kind: "strike",
        weapon: "not_stated",
        country: "ua",
        system: "geran-2",
        place: "k:crimean-bridge",
        incident: "inc_1",
        evil: "x",
      }),
    ).toEqual({
      days: 30,
      kind: "strike",
      weapon: "not_stated",
      country: "UA",
      system: "geran-2",
      place: "k:crimean-bridge",
      incident: "inc_1",
    });
    expect(
      parseEventsSearch({ days: 31, kind: "test", weapon: "laser", country: "Ukraine", place: {} }),
    ).toEqual({});
  });

  it("reads a place id the router took for a number, and leaves the default period out", () => {
    expect(parseEventsSearch({ place: 703448, days: "90" })).toEqual({ place: "703448", days: 90 });
    expect(parseEventsSearch({ days: 7 })).toEqual({});
    expect(parseEventsSearch({ outlets: "3" })).toEqual({ outlets: 3 });
    expect(parseEventsSearch({ outlets: 4 })).toEqual({});
  });

  it("changes one part and takes away what is emptied", () => {
    expect(withSearch({ kind: "strike", system: "x" }, { kind: undefined, country: "RU" })).toEqual(
      { system: "x", country: "RU" },
    );
    expect(withSearch({ weapon: "drone" }, { weapon: "" })).toEqual({});
  });
});

const list = [
  incident({ id: "a", place: place({ country: "UA" }), systems: [{ id: "g", name: "Geran" }] }),
  incident({ id: "b", kind: "shootdown", country: "RU", unplaced: "country_only" }),
  incident({ id: "c", weapons: ["missile", "drone"], place: place({ country: "RU" }) }),
  incident({ id: "d", weapons: ["not_stated"], place: place({ country: "" }), country: "UA" }),
];
const ids = (l: readonly { id: string }[]) => l.map((i) => i.id).join("");

describe("the days in the address", () => {
  it("are two real days in order, or none", () => {
    const days = (from: unknown, to: unknown) => parseEventsSearch({ from, to });
    expect(days("2026-12-16", "2026-12-18")).toEqual({ from: "2026-12-16", to: "2026-12-18" });
    expect(days("2026-12-16", "2026-12-16")).toEqual({ from: "2026-12-16", to: "2026-12-16" });
    for (const [from, to] of [
      ["2026-12-18", "2026-12-16"],
      ["2026-02-30", "2026-12-16"],
      ["2026-12-16", undefined],
      ["yesterday", "2026-12-16"],
      [20261216, 20261218],
    ])
      expect(days(from, to)).toEqual({});
  });

  it("become positions in the period, cut to it", () => {
    const days = daysOf(7, "2026-12-22T14:00:00Z");
    expect(rangeOf(days, "2026-12-16", "2026-12-18")).toEqual([1, 3]);
    expect(rangeOf(days, "2026-12-01", "2026-12-18")).toEqual([0, 3]);
    expect(rangeOf(days, "2026-12-20", "2027-01-02")).toEqual([5, 7]);
    expect(rangeOf(days, "2026-12-15", "2026-12-22")).toBeUndefined();
    expect(rangeOf(days, undefined, undefined)).toBeUndefined();
    expect(rangeOf([], "2026-12-16", "2026-12-18")).toBeUndefined();
  });

  it("are said to be outside when a link has grown too old", () => {
    const days = daysOf(7, "2026-12-22T14:00:00Z");
    expect(rangeOf(days, "2026-12-01", "2026-12-14")).toBe("outside");
    expect(rangeOf(days, "2026-12-23", "2026-12-24")).toBe("outside");
  });
});

describe("filters", () => {
  it("combine, and a weapon matches any of those stated", () => {
    expect(ids(filterIncidents(list, {}))).toBe("abcd");
    expect(ids(filterIncidents(list, { weapon: "drone" }))).toBe("abc");
    expect(ids(filterIncidents(list, { weapon: "drone", country: "RU" }))).toBe("bc");
    expect(ids(filterIncidents(list, { system: "g" }))).toBe("a");
    expect(ids(filterIncidents(list, { weapon: "not_stated" }))).toBe("d");
  });

  it("offer only what the other filters leave, and keep their own alternatives", () => {
    const o = filterOptions(list, { country: "RU" });
    expect(o.kinds).toEqual([
      { value: "shootdown", n: 1 },
      { value: "strike", n: 1 },
    ]);
    // Open water has no country, whatever the report says.
    expect(o.countries).toEqual([
      { value: "RU", n: 2 },
      { value: "UA", n: 1 },
    ]);
    expect(o.systems).toEqual([]);
  });
});

describe("the days", () => {
  const days = daysOf(7, "2026-12-22T14:00:00Z");
  it("are the server's window, today included", () => {
    expect([days.length, days[0], days.at(-1)]).toEqual([8, "2026-12-15", "2026-12-22"]);
  });

  it("count an incident on the day it happened, else the day it was reported", () => {
    const l = [
      incident({ id: "a", date: "2026-12-20", reportedOn: "2026-12-21" }),
      incident({ id: "b", reportedOn: "2026-12-21" }),
      incident({ id: "c", date: "2027-01-05", reportedOn: "2026-12-21" }),
    ];
    expect(countPerDay(l, days)).toEqual([0, 0, 0, 0, 0, 1, 1, 1]);
    expect(ids(inDayRange(l, days, [5, 6]))).toBe("ab");
    expect(ids(inDayRange(l, days, [7, 7]))).toBe("c");
    expect(ids(inDayRange(l, days, undefined))).toBe("abc");
  });
});

describe("what is not placed", () => {
  it("is grouped by reason, the most common first", () => {
    const l = [
      incident({ id: "a", unplaced: "ambiguous" }),
      incident({ id: "b", unplaced: "launch_site" }),
      incident({ id: "c", unplaced: "launch_site" }),
      incident({ id: "d", place: place() }),
    ];
    expect(unplacedGroups(l).map((g) => [g.reason, ids(g.incidents)])).toEqual([
      ["launch_site", "bc"],
      ["ambiguous", "a"],
    ]);
  });

  it("has a plain reason for each", () => {
    for (const r of UNPLACED_REASONS) expect(UNPLACED_LABEL[r]).toMatch(/^[A-Z][^_]+$/);
    expect(UNPLACED_LABEL.launch_site).toBe("Names the launch site, not where it hit");
  });
});

describe("the words for an incident", () => {
  it("say how exact the place is", () => {
    const words = (
      name: string,
      precision: "town" | "near" | "region" | "district",
      country = "UA",
    ) => placeWords({ name, precision, country });
    expect(words("Bakhmut", "town")).toBe("Bakhmut");
    expect(words("Robotyne", "near")).toBe("near Robotyne");
    expect(words("Lyman sector", "near")).toBe("Lyman sector");
    expect(words("Kharkiv", "region")).toBe("Kharkiv region");
    expect(words("Krasnodar Krai", "region", "RU")).toBe("Krasnodar Krai");
    expect(words("Crimea", "region")).toBe("Crimea");
    expect(words("Black Sea", "region", "")).toBe("Black Sea");
    expect(words("Pokrovsk", "district")).toBe("Pokrovsk district");
  });

  it("fall back on the report's wording, the country, and nothing", () => {
    expect(incidentPlaceText({ placeText: "the depot", country: "RU" })).toBe("the depot");
    expect(incidentPlaceText({ country: "RU" })).toBe("Russia");
    expect(incidentPlaceText({})).toBe("Place not stated");
  });

  it("never pass the day of the report off as the day it happened", () => {
    expect(incidentDateText({ date: "2026-12-20", reportedOn: "2026-12-21" })).toBe("20 Dec 2026");
    expect(incidentDateText({ date: "2026-12", reportedOn: "2026-12-21" })).toBe("Dec 2026");
    expect(incidentDateText({ reportedOn: "2026-12-21" })).toBe("reported 21 Dec 2026");
  });

  it("count outlets and claim nothing more", () => {
    expect([outletsText(1), outletsText(3)]).toEqual(["1 outlet", "3 outlets"]);
  });
});

describe("the feed", () => {
  it("knows which incidents a post reports, each once", () => {
    const r = incident().reports[0]!;
    const map = incidentsByPost([
      incident({ id: "a", reports: [r, { ...r, quote: "Another passage." }] }),
      incident({ id: "b", reports: [r, { ...r, postId: "other" }] }),
    ]);
    expect(ids(map.get("rybar|1")!)).toBe("ab");
    expect(ids(map.get("other")!)).toBe("b");
  });

  it("keeps the filter for such posts in its address", () => {
    expect(toFeedSearch(fromFeedParams({ gave: "event" }))).toEqual({ gave: "event" });
    // The address it had before the filter could ask for a figure too.
    expect(parseFeedSearchParams({ events: 1 })).toEqual({ gave: "event" });
    expect(fromFeedParams({}).gave).toBeUndefined();
  });
});

describe("the briefing", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const named = incident({ id: "n", systems: [{ id: "g", name: "Geran" }] });
  const unlinked = incident({
    id: "u",
    date: "2026-12-20",
    country: "UA",
    weapons: ["not_stated"],
    place: place({ name: "Robotyne", precision: "near" }),
  });

  it("tells the summary of incidents not linked to a system, and only of those", () => {
    const b = buildBriefing([], [], now, [named, unlinked]);
    expect(ids(b.unlinked)).toBe("u");
    // Such a report can name a system all the same.
    expect(b.context).toContain("not linked to a catalogued system");
    expect(b.context).not.toMatch(/without naming/);
    expect(b.context).toContain(
      "strike - weapon not stated, near Robotyne (UA), 2026-12-20, 1 outlet",
    );
    expect(b.context.match(/strike - /g)).toHaveLength(1);
  });

  it("does not tell a launch site as the place that was hit", () => {
    const b = buildBriefing([], [], now, [
      incident({ placeText: "Hvardiyske", unplaced: "launch_site" }),
    ]);
    expect(b.context).toContain("only the launch site is stated");
    expect(b.context).not.toContain("Hvardiyske");
  });

  it("leaves the context as it was when there are none", () => {
    expect(buildBriefing([], [], now, [named]).context).toBe(buildBriefing([], [], now).context);
  });
});
