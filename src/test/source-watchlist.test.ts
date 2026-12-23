import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { PAUSE_MS, healthAfterFetch } from "@/entities/source/health";
import type { MonitoredSource } from "@/entities/source/types";
import { restText } from "@/features/sources/discovery-text";
import {
  NOT_SET,
  confirmedBySource,
  filterSources,
  nextSort,
  sortSources,
  sourceFacts,
  valueCounts,
  weightsBySource,
} from "@/features/sources/source-facts";
import { standingOf } from "@/features/sources/source-status";
import { brokenText } from "@/features/sources/source-text";
import { NO_POSTS, loadedCounts, relevantOf, type Counts } from "@/features/sources/sources-yield";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

const source = (over: Partial<MonitoredSource> = {}): MonitoredSource => ({
  id: "s1",
  name: "Alpha Wire",
  platform: "RSS",
  handle: "https://alpha.example.net/feed",
  domain: "Air",
  notes: "",
  lastFetched: ago(0),
  ...over,
});
const posts = (recent: number, stored = recent) => ({ ...NO_POSTS, stored, recent });
const status = (s: MonitoredSource, y = posts(0), covers = true) =>
  standingOf(s, y, covers, NOW).status;

describe("whether a source works", () => {
  it("is active with a new post in the period and silent without, however old its last one", () => {
    expect(status(source(), posts(1))).toBe("active");
    expect(status(source(), posts(0, 500))).toBe("silent");
    expect(status(source())).toBe("silent");
  });

  it("is not called silent before its posts are counted, or when the posts do not reach back", () => {
    expect(standingOf(source(), undefined, false, NOW).status).toBe("unknown");
    expect(status(source(), posts(0), false)).toBe("unknown");
    expect(status(source(), posts(2), false)).toBe("active");
  });

  it("is new, not silent, until it was fetched once", () => {
    const { lastFetched: _, ...unread } = source();
    expect(status(unread)).toBe("new");
  });

  it("is broken from the pause on, and from the day the system switched it off", () => {
    // The records are written by the health rules themselves, so a change of theirs shows here.
    const fail = (s: MonitoredSource, at: number): MonitoredSource => ({
      ...s,
      lastFetched: new Date(at).toISOString(),
      lastError: "HTTP 403",
      ...healthAfterFetch(s, "HTTP 403", at),
    });
    const start = Date.parse("2026-12-20T00:00:00Z");
    let s = fail(source(), start);
    expect(standingOf(s, posts(9), true, start)).toMatchObject({
      status: "broken",
      since: "2026-12-20T00:00:00.000Z",
    });
    s = fail(s, start + 1);
    expect(standingOf(s, posts(9), true, start).since).toBeUndefined();
    s = fail(s, start + 2);
    const paused = standingOf(s, posts(9), true, start + 3);
    expect(paused.status).toBe("broken");
    expect(brokenText(paused)).toBe("HTTP 403, since 20 Dec 2026");

    const later = start + PAUSE_MS + 1000;
    for (let i = 0; i < 3; i++) s = fail(s, later + i);
    const off = standingOf(s, posts(9), true, later);
    expect(s.autoSync).toBe(false);
    expect(off.status).toBe("broken");
    expect(brokenText(off)).toBe("HTTP 403, since 27 Dec 2026");
  });

  it("is disabled, not broken, when a person or discovery switched it off, and on X", () => {
    expect(status(source({ autoSync: false, lastError: "HTTP 404" }), posts(3))).toBe("disabled");
    expect(status(source({ platform: "X" }))).toBe("disabled");
    const withdrawn = source({
      autoSync: false,
      discovered: {
        at: ago(40),
        citations: 3,
        citedBy: [],
        sample: [],
        probationUntil: ago(19),
        withdrawnAt: ago(19),
        withdrawnReason: "none of 12 posts relevant",
      },
    });
    expect(standingOf(withdrawn, posts(3), true, NOW)).toEqual({
      status: "disabled",
      reason: "Switched off by source discovery: none of 12 posts relevant",
    });
  });
});

const claim = (over: Partial<SpecClaim>): SpecClaim =>
  ({
    value: "50 km",
    source: "Alpha Wire · https://alpha.example.net/1",
    sourceId: "s1|1",
    date: "2026-12-01",
    verification: { state: "verified", checks: [] },
    ...over,
  }) as unknown as SpecClaim;
const system = (id: string, claims: SpecClaim[], key = "range", over: Partial<Drone> = {}) =>
  ({
    id,
    name: id,
    specs: [{ key, label: key === "range" ? "Range" : "Contract value", claims }],
    ...over,
  }) as unknown as Drone;

describe("the confirmed figures a source gave", () => {
  const sources = [source(), source({ id: "s2", name: "Beta Post" })];
  const count = (drones: Drone[]) => Object.fromEntries(confirmedBySource(drones, sources));

  it("counts by the post a claim names, over the systems", () => {
    expect(
      count([
        system("a", [claim({}), claim({ sourceId: "s1|2" }), claim({ sourceId: "s2|1" })]),
        system("b", [claim({ sourceId: "s1|3" })]),
      ]),
    ).toEqual({ s1: { figures: 3, systems: 2 }, s2: { figures: 1, systems: 1 } });
  });

  it("leaves out what is not confirmed, not a figure of the system, or nobody's", () => {
    const { sourceId: _, ...noPost } = claim({});
    expect(
      count([
        system("a", [
          claim({ verification: { state: "uncertain", checks: [] } as never }),
          claim({ verification: { state: "rejected", checks: [] } as never }),
          claim({ review: { verdict: "rejected", at: "2026-12-02" } as never }),
          claim({ value: "long" }),
          claim({ sourceId: "gone|1" }),
          noPost as SpecClaim,
        ]),
        system("b", [claim({ value: "12 million EUR" })], "contract_value"),
        system("c", [claim({})], "range", { mergedInto: "a" } as Partial<Drone>),
      ]),
    ).toEqual({});
  });
});

describe("the table of sources", () => {
  const sources = [
    source({ id: "a", name: "Alpha", kind: "media", alignment: "UA" }),
    source({ id: "b", name: "Beta" }),
    source({ id: "c", name: "Gamma", lastError: "HTTP 500" }),
  ];
  const counts: Counts = {
    basis: "archive",
    coversRecent: true,
    bySource: new Map([
      ["a", { ...posts(30, 100), analysed: 60, filtered: 20, duplicates: 20, lastAt: ago(1) }],
      ["b", { ...posts(3), analysed: 1, filtered: 1, waiting: 1, lastAt: ago(2) }],
    ]),
  };
  const facts = sourceFacts({
    sources,
    counts,
    confirmed: new Map([["b", { figures: 4, systems: 2 }]]),
    weights: weightsBySource(sources, [], []),
    networks: [{ id: "x", outlets: ["nobody"], links: [] }],
    now: NOW,
  });
  const ids = (key: Parameters<typeof nextSort>[1], direction: "asc" | "desc") =>
    sortSources(facts, { key, direction })
      .map((f) => f.s.id)
      .join("");

  it("measures relevance on the posts that were judged, and the rate on the last 30 days", () => {
    expect(relevantOf(facts[0]!.y!)).toEqual({ relevant: 60, decided: 80 });
    expect(facts[0]!.perWeek).toBe(7);
  });

  it("sorts either way with what has no value last", () => {
    expect(ids("confirmed", "desc")).toBe("bac");
    expect(ids("last", "desc")).toBe("abc");
    expect(ids("last", "asc")).toBe("bac");
    // Two judged posts are too few for a share, so Beta has none to sort by.
    expect(ids("relevant", "asc")).toBe("abc");
    expect(ids("speaksFor", "desc")).toBe("abc");
    expect(nextSort({ key: "name", direction: "asc" }, "confirmed").direction).toBe("desc");
    expect(nextSort({ key: "name", direction: "asc" }, "name").direction).toBe("desc");
  });

  it("finds the sources without a type or a stance", () => {
    const found = (f: object) =>
      filterSources(facts, { query: "", ...f })
        .map((x) => x.s.id)
        .join("");
    expect(found({ kind: NOT_SET })).toBe("bc");
    expect(found({ speaksFor: NOT_SET, status: "broken" })).toBe("c");
    expect(found({ query: "alpha.example" })).toBe("abc");
    expect(found({ echo: true })).toBe("");
    expect(valueCounts(sources.map((s) => s.kind))).toEqual([
      { value: NOT_SET, n: 2 },
      { value: "media", n: 1 },
    ]);
  });

  it("weighs a source without recent posts neutrally, and says so", () => {
    expect(facts[0]!.weight).toMatchObject({ value: 1, thin: true, sharedWith: [] });
  });

  it("knows nothing of the posts while they are counted", () => {
    const [f] = sourceFacts({
      sources,
      counts: null,
      confirmed: new Map(),
      weights: null,
      networks: [],
      now: NOW,
    });
    expect(f).toMatchObject({ y: undefined, perWeek: undefined, weight: undefined });
    expect(f!.standing.status).toBe("unknown");
  });
});

describe("counts from the loaded posts", () => {
  const post = (createdAt: string) =>
    ({ sourceId: "s1", status: "processed", createdAt }) as unknown as RawDispatch;

  it("say whether they reach back over the whole period", () => {
    expect(loadedCounts([post(ago(1))], NOW).coversRecent).toBe(false);
    const whole = loadedCounts([post(ago(1)), post(ago(31))], NOW);
    expect(whole.coversRecent).toBe(true);
    expect(whole.bySource.get("s1")).toMatchObject({ stored: 2, recent: 1, lastAt: ago(1) });
  });
});

describe("the proposals that are not listed", () => {
  const row = (state: string, headline = false) => ({ state, headline }) as never;

  it("are a number with its parts, or without them when the list is cut", () => {
    expect(restText({ rows: [row("meets_bar", true)], total: 1 })).toBe("");
    const rows = [row("on_probation", true), row("below_bar"), row("below_bar"), row("blocked")];
    expect(restText({ rows, total: 4 })).toBe("3 others: 2 below the bar, 1 blocked");
    expect(restText({ rows, total: 90 })).toBe("89 others, not above the bar or already decided");
  });
});
