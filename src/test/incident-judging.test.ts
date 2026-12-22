import { afterEach, describe, expect, it } from "vitest";
import {
  FIRST_VERSION_WITH_EVENTS,
  tallyCoverage,
  unreadDays,
  type CoveragePost,
} from "@/entities/incident/coverage";
import { statedDate } from "@/entities/incident/stated-day";
import { systemRole } from "@/entities/incident/system-role";
import type { ReadIncident } from "@/entities/incident/types";
import { weaponsIn } from "@/entities/incident/weapon";
import type { ReadingInForce } from "@/shared/contracts/incidents";
import {
  computedIncidents,
  incidentOverview,
  incidentsChanged,
} from "@/shared/infra/incidents/incidents.server";
import { setServerServices } from "@/shared/infra/server-services.server";

describe("statedDate", () => {
  const PUBLISHED = "2026-12-10T09:00:00Z";
  it.each([
    ["Червень 2026 року", "2026-06"],
    ["a day earlier", "2026-12-09"],
    ["накануне", "2026-12-09"],
    ["on Monday", "2026-12-07"],
    ["a year earlier", "2025"],
    ["the day before the attack", undefined],
    ["the day before yesterday", undefined],
    ["since 5 December", undefined],
  ])("%s", (wording, want) => {
    expect(statedDate(wording, PUBLISHED, "2026-12-10")).toBe(want);
  });

  it("reads a post without a date only where three days more change nothing", () => {
    expect(statedDate("December 5", undefined, "2026-12-10")).toBe("2026-12-05");
    expect(statedDate("today", undefined, "2026-12-10")).toBeUndefined();
    expect(statedDate("a day earlier", undefined, "2026-12-10")).toBeUndefined();
  });
});

describe("systemRole", () => {
  const BUK = ["Buk-M3", "Бук-М3"];
  it.each([
    ["strike", "Forces struck a Russian Buk-M3 surface-to-air missile system", "hit"],
    ["strike", "a firing unit of the Buk-M3 air defense system was hit near Kuroshany", "hit"],
    ["strike", "Сили оборони уразили ЗРК «Бук-М3»", "hit"],
    ["strike", "Russian forces struck the town with a Buk-M3", undefined],
    ["strike", "A Buk-M3 struck the town", undefined],
    ["strike", "It hit three workshops, Buk-M3 parts among the stock", undefined],
    ["shootdown", "Pilots shot down a Buk-M3", "shot_down"],
    ["shootdown", "The drone was shot down by a Buk-M3", undefined],
    ["shootdown", "Buk-M3 crews downed two drones", undefined],
    ["sighting", "a Buk-M3 was hit", undefined],
  ] as const)("%s: %s", (kind, quote, want) => {
    expect(systemRole(kind, quote, BUK)).toBe(want);
  });

  it("a missile system that was hit is not the weapon", () => {
    expect(weaponsIn("struck a Buk-M3 surface-to-air missile system")).toEqual(["not_stated"]);
    expect(weaponsIn("a missile hit the depot")).toEqual(["missile"]);
  });
});

describe("unreadDays", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];
  const posts = (day: string, n: number, unasked = 0): CoveragePost[] =>
    Array.from({ length: n }, (_, i) => ({
      publishedAt: `${day}T08:00:00Z`,
      createdAt: "2026-12-05T08:00:00Z",
      ...(i < unasked ? { unaskedText: "Drones attacked Odesa" } : {}),
    }));

  it("marks a day nobody read and one hardly collected, not the two days still coming in", () => {
    const tally = tallyCoverage([
      ...posts(days[0]!, 20, 10),
      ...posts(days[1]!, 20, 1),
      ...posts(days[2]!, 1),
      ...posts(days[3]!, 20),
      ...posts(days[4]!, 1),
    ]);
    expect(unreadDays(days, tally)).toEqual([days[0], days[2]]);
  });

  it("does not count an unasked post that is not worded like an attack", () => {
    const tally = tallyCoverage(
      posts(days[3]!, 10).map((p) => ({ ...p, unaskedText: "A new engine was unveiled" })),
    );
    expect(tally.unread.size).toBe(0);
    expect(FIRST_VERSION_WITH_EVENTS).toBe(9);
  });
});

describe("the reader's word against the main extraction's", () => {
  const NOW = Date.parse("2026-12-20T12:00:00Z");
  const event = (postId: string, evidence: string, over: object = {}) => ({
    kind: "strike",
    country: "UA",
    sources: [{ sourceId: postId, source: "S · u", evidence, publishedAt: "2026-12-20T08:00:00Z" }],
    ...over,
  });
  const reading = (postId: string, items: ReadIncident[], cut = false): ReadingInForce => ({
    reading: { postId, run: "r", readAt: "", items, provider: "p", model: "m", promptVersion: "v" },
    post: {
      id: postId,
      sourceName: "S",
      url: "u",
      publishedAt: "2026-12-20T08:00:00Z",
      createdAt: "2026-12-20T08:00:00Z",
    },
    ...(cut ? { cut: true as const } : {}),
  });
  const world = (events: object[], readings: ReadingInForce[]) => {
    incidentsChanged();
    setServerServices({
      backend: {
        documents: async () => ({
          load: async () => [
            { doc: { id: "geran", name: "Geran", aliases: [], reportedEvents: events } },
          ],
        }),
      } as never,
      incidentReads: {
        available: true,
        inForce: async () => readings,
        raidPosts: async () => [],
        coverage: async () => [],
      } as never,
    });
    return computedIncidents(NOW);
  };
  afterEach(() => {
    incidentsChanged();
    setServerServices(null);
  });
  const ODESA: ReadIncident = {
    kind: "strike",
    weapon: "drone",
    place: "Odesa",
    country: "UA",
    quote: "Odesa was hit",
  };

  it("says nothing of an event without a place: the reader is told not to list those", async () => {
    const { incidents, agreement } = await world(
      [event("a", "Geran drones hit targets")],
      [reading("a", [])],
    );
    expect(incidents).toHaveLength(1);
    expect(incidents[0]!.readerFoundNone).toBeUndefined();
    expect(agreement).toEqual({ placed: 0, placedFound: 0 });
  });

  it("does not mark one it filed as another kind, nor one it may not have got to", async () => {
    const placed = event("a", "Geran drones hit Kharkiv", { place: "Kharkiv" });
    const other: ReadIncident = { ...ODESA, kind: "shootdown", quote: "Geran drones hit Kharkiv" };
    const marked = async (...r: Parameters<typeof reading>) =>
      (await world([placed], [reading(...r)])).incidents.some((i) => i.readerFoundNone);
    expect(await marked("a", [ODESA])).toBe(true);
    expect(await marked("a", [other])).toBe(false);
    expect(await marked("a", [], true)).toBe(false);
    expect(await marked("a", Array(8).fill(ODESA))).toBe(false);
  });

  it("joins the two readings of one sentence that neither gives a place to draw", async () => {
    const quote = "Omega struck a Geran launcher inside Russia";
    const { incidents } = await world(
      [event("a", `${quote} in an operation`)],
      [reading("a", [{ ...ODESA, place: "inside Russia", country: "RU", quote }])],
    );
    expect(incidents).toMatchObject([{ systems: [{ id: "geran" }] }]);
  });

  it("keeps one with a place and marks it", async () => {
    const placed = event("a", "Geran drones hit Kharkiv", { place: "Kharkiv" });
    const { incidents, agreement } = await world([placed], [reading("a", [])]);
    expect(incidents).toMatchObject([{ readerFoundNone: true, place: { name: "Kharkiv" } }]);
    expect(agreement).toEqual({ placed: 1, placedFound: 0 });
  });

  it("joins an event without a place to the one incident it found in the post", async () => {
    const usage = event("a", "Geran drones were used");
    const { incidents, agreement } = await world([usage], [reading("a", [ODESA])]);
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ place: { name: "Odesa" }, systems: [{ id: "geran" }] });
    expect(agreement).toEqual({ placed: 1, placedFound: 1 });
    const kherson = { ...ODESA, place: "Kherson", quote: "Kherson was hit" };
    const two = await world([usage], [reading("a", [ODESA, kherson])]);
    expect(two.incidents).toHaveLength(3);
  });

  it("counts what the period leaves out", async () => {
    await world(
      [
        event("a", "Geran drones hit targets"),
        event("b", "Geran hit Kyiv", { place: "Kyiv", date: "2026", dateLabel: "2026" }),
      ],
      [reading("a", [])],
    );
    expect(await incidentOverview(7, NOW)).toMatchObject({ incidents: [{}], yearOnly: 1 });
  });
});
