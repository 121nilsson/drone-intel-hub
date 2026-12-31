import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { Drone } from "@/entities/drone/types";
import type { Check, CheckId } from "@/entities/radar/checks";
import { standingOf } from "@/entities/radar/most-reported";
import type { OptionalRead, RadarResult } from "@/entities/radar/result";
import { readRadarResult } from "@/entities/radar/stored-result";
import type { MonitoredSource } from "@/entities/source/types";
import { RADAR_SCAN_TIME, needsNight } from "@/shared/contracts/radar";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";
import { nullRadarRepo } from "@/shared/infra/null-repos/radar";
import { radarAnswer } from "@/shared/infra/radar/page.server";
import { runRadarScan } from "@/shared/infra/radar/scan.server";
import { serverServices, setServerServices } from "@/shared/infra/server-services.server";
import { radarOutcome } from "@/shared/infra/task-runs.server";
import { memoryRadar, type Archive } from "./radar-helpers";

/**
 * Constructed archives through the whole nightly job: what a post, an entry or the Queue does to
 * the archive must land in the right number of the night's result.
 */

const DAY = 86_400_000;
const NOW = Date.parse("2027-03-31T03:21:00Z");
const END = Date.parse("2027-03-29T00:00:00Z");
/** Noon of a day of a week; 0 is the week's last day. */
const at = (week: number, day = 0) =>
  new Date(END - (week * 7 + day) * DAY - DAY / 2).toISOString();
const LONG_AGO = "2026-10-01T00:00:00.000Z";

let n = 0;
const post = (outlet: string, week: number, over: Partial<RawDispatch> = {}): RawDispatch => {
  const id = `${outlet}|${n++}`;
  const when = over.createdAt ?? at(week);
  return {
    id,
    sourceId: outlet,
    sourceName: outlet,
    externalId: id,
    url: `https://example.com/${id}`,
    text: "text",
    publishedAt: when,
    processedAt: when,
    status: "processed",
    outcome: "auto-merged",
    droneIds: ["x"],
    ...over,
    createdAt: when,
  };
};
const { cyrillic: _, ...base } = SEED_DRONES[0]!;
const entry = (id: string, over: Partial<Drone> = {}): Drone => ({
  ...base,
  id,
  name: id,
  aliases: [],
  specs: [],
  evolution: [],
  createdAt: LONG_AGO,
  ...over,
});
const source = (id: string, over: Partial<MonitoredSource> = {}): MonitoredSource => ({
  id,
  name: id,
  platform: "RSS",
  handle: `https://${id}.example`,
  domain: "Multi",
  notes: "",
  ...over,
});

let archive: Archive;
let radar: ReturnType<typeof memoryRadar>;
let drones: Drone[];
let load: (collection: string) => Promise<unknown>;
function start(posts: RawDispatch[], catalogue: Drone[], more: Partial<Archive> = {}) {
  drones = catalogue;
  const sources = [...new Set(posts.map((p) => p.sourceId))].map((id) => source(id));
  archive = { posts, candidates: [], sources, ...more };
  radar = memoryRadar(archive);
  load = async (collection) =>
    (collection === "drones" ? drones : collection === "sources" ? archive.sources : []).map(
      (doc) => ({ doc, rev: 1 }),
    );
  const documents = { load: (c: string) => load(c) };
  setServerServices({
    radar: radar.repo,
    evaluation: { externalAnswers: async () => [] },
    ledger: { byActions: async () => [] },
    backend: { capabilities: { sql: true }, documents: async () => documents },
  } as never);
}
/** A failed read is tried again at once. */
const waits = [0, 0];
async function scan(now = NOW): Promise<RadarResult> {
  const r = await runRadarScan({ now, waits });
  expect(r.alert).toBeUndefined();
  const stored = (await radar.repo.nights(1))[0]!;
  // As the page gets it: through JSON.
  return readRadarResult(JSON.parse(JSON.stringify(stored.result)))!;
}
const check = (checks: readonly Check[], id: CheckId) => checks.find((c) => c.id === id);
const reported = (r: RadarResult, id = "x") => r.mostReported.rows.find((x) => x.id === id);
/** Posts of outlets a, b and c on `x`, and whatever else. */
const three = (week: number, over: Partial<RawDispatch> = {}) =>
  ["a", "b", "c"].map((o) => post(o, week, over));

beforeEach(() => vi.stubEnv(AUTONOMY_SWITCHES.radar_scan.env, ""));
afterEach(() => {
  setServerServices(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Most reported", () => {
  it("gives this week's sources and days with their range in the weeks before", async () => {
    start(
      [
        ...three(0),
        post("d", 0, { createdAt: at(0, 2) }),
        post("a", 1),
        ...three(2),
        post("a", 4),
        post("a", 5),
      ],
      [entry("x")],
    );
    const row = reported(await scan())!;
    expect(row.level).toEqual({ sources: 4, outlets: 4, days: 2, posts: 4 });
    expect(row.before).toEqual({ weeks: 4, min: 0, max: 3 });
    expect(row.highestIn).toBe(4);
  });

  it("says nothing of a highest week when an earlier one was as high", async () => {
    start([...three(0), ...three(3), post("a", 5)], [entry("x")]);
    expect(reported(await scan())!.highestIn).toBeUndefined();
  });

  it("compares a young entry only with weeks it was there for", async () => {
    start([...three(0), post("a", 5)], [entry("x", { createdAt: at(1, 6) })]);
    const row = reported(await scan())!;
    expect(row.before).toEqual({ weeks: 0, min: 0, max: 0 });
    expect(check(row.checks, "new_in_catalogue")).toMatchObject({ value: "explains", n: 4, m: 4 });
    expect(check(row.checks, "more_volume")).toMatchObject({ value: "cannot_tell" });
  });

  it("lists the catalogue's subject only, fifteen at most, and says how many there were", async () => {
    const ids = Array.from({ length: 17 }, (_, i) => `s${i}`);
    start(
      [...three(0, { droneIds: ids }), ...three(0, { droneIds: ["jet"] })],
      [...ids.map((id) => entry(id)), entry("jet", { scope: "other" })],
    );
    const { mostReported } = await scan();
    expect(mostReported.rows).toHaveLength(15);
    expect(mostReported.over).toBe(17);
  });

  it("counts outlets that carry one text as one source, by the day and not over the week", async () => {
    start(
      [
        post("a", 0, { contentHash: "ffffffffffffffff" }),
        post("b", 0, { contentHash: "ffffffffffffffff" }),
        post("c", 0),
        post("d", 0),
        // The same outlet as on the other day: no fifth source, and it does not tie a and b to d.
        post("d", 0, { createdAt: at(0, 1) }),
      ],
      [entry("x")],
    );
    const row = reported(await scan())!;
    expect(row.level).toMatchObject({ sources: 3, outlets: 4, days: 2, posts: 5 });
    expect(check(row.checks, "one_voice")).toMatchObject({ value: "explains", n: 1, m: 4 });
  });

  it("gives copies as outlets that carried it, not as sources", async () => {
    const posts = three(0);
    const copy = (outlet: string) =>
      post(outlet, 0, { status: "duplicate", duplicateOf: posts[0]!.id, droneIds: [] });
    start([...posts, copy("e"), copy("f"), copy("b")], [entry("x")]);
    const row = reported(await scan())!;
    expect(row.level.sources).toBe(3);
    // b has a post of its own.
    expect(row.carriedBy).toBe(2);
  });
});

describe("the systems above the four weeks before", () => {
  const known = ["a", "b", "c", "d", "e", "f"];
  /** Every known outlet gives a post in each week before, on something else. */
  const background = [1, 2, 3, 4, 5].flatMap((week) =>
    known.map((o) => post(o, week, { droneIds: ["y"] })),
  );
  const on = (id: string, outlets: string[], week = 0) =>
    outlets.map((o) => post(o, week, { droneIds: [id] }));

  it("are found without the outlets new to the counts, over every system and not only those shown", async () => {
    const many = Array.from({ length: 16 }, (_, i) => `s${i}`);
    start(
      [
        ...background,
        ...on("risen", ["a", "b", "c", "d"]),
        ...on("risen", ["a"], 2),
        // Six outlets, of which four are new: two is not above the three of a week before.
        ...on("read", ["a", "b", "n1", "n2", "n3", "n4"]),
        ...on("read", ["a", "b", "c"], 1),
        ...on("same", ["a", "b", "c"]),
        ...on("same", ["a", "b", "c"], 4),
        ...on("young", ["a", "b", "c"]),
        ...many.flatMap((id) => [...on(id, known), ...on(id, known, 3)]),
      ],
      [
        ...["risen", "read", "same", "y", ...many].map((id) => entry(id)),
        entry("young", { createdAt: at(1) }),
      ],
    );
    const { mostReported } = await scan();
    // It has fewer outlets than fifteen others and has a row all the same, so that the summary names
    // nothing the list lacks. It stands first there too.
    const shown = mostReported.rows.map((r) => r.id);
    expect(shown[0]).toBe("risen");
    expect(shown).toHaveLength(16);
    expect(new Set(shown).size).toBe(16);
    expect(mostReported.above).toEqual({
      over: 1,
      rows: [
        {
          id: "risen",
          name: "risen",
          steady: 4,
          before: { weeks: 4, min: 0, max: 1 },
        },
      ],
    });
  });

  it("keep the outlets that remain grouped as the level groups them", async () => {
    const contentHash = "ffffffffffffffff";
    start(
      [
        ...background,
        post("a", 0, { contentHash }),
        post("b", 0, { contentHash }),
        post("c", 0),
        post("n1", 0),
      ],
      [entry("x"), entry("y")],
    );
    const row = reported(await scan())!;
    // Not three less one: a and b carry one text.
    expect([row.level.sources, row.steady]).toEqual([3, 2]);
    expect(row.weekly).toEqual([0, 0, 0, 0]);
  });

  it("stand in one of four groups", () => {
    const standing = (sources: number, steady: number, max: number, weeks = 4) =>
      standingOf({ level: { sources }, steady, before: { weeks, min: 0, max } });
    expect(standing(6, 4, 3)).toBe("above");
    expect(standing(6, 3, 3)).toBe("above_with_new");
    expect(standing(3, 3, 3)).toBe("not_above");
    expect(standing(9, 9, 0, 3)).toBe("too_new");
  });
});

describe("what happens to a post", () => {
  it("leaves one collected late, undated, or found by our own search beside the level", async () => {
    start(
      [
        ...three(0),
        post("late", 0, { publishedAt: at(1) }),
        { ...post("undated", 0), publishedAt: undefined } as unknown as RawDispatch,
        post("ours", 0, { collectedBy: { loop: "gap", target: "t", query: "q", at: at(0) } }),
      ],
      [entry("x")],
    );
    const row = reported(await scan())!;
    expect(row.level.sources).toBe(3);
    expect(row.beside).toEqual({ own_search: 1, no_date: 1, not_live: 1 });
  });

  it("keeps the week as it was when a re-read files a post elsewhere", async () => {
    start(three(0), [entry("x"), entry("y")]);
    await scan();
    for (const p of archive.posts) p.droneIds = ["y"];
    const next = await scan(NOW + DAY);
    expect(reported(next)!.level.sources).toBe(3);
    // The new tie is a late mention of a recorded post, and counts in the week it was collected.
    expect(reported(next, "y")!.level.sources).toBe(3);
  });

  it("counts one that waits when it has been judged, and shows it as waiting until then", async () => {
    const waits = post("d", 0, { status: "pending" });
    start([...three(0), waits], [entry("x")]);
    const first = await scan();
    expect(first.strip.waiting).toEqual({ pending: 1, failed: 0 });
    expect(reported(first)!.level.sources).toBe(3);
    waits.status = "processed";
    waits.processedAt = new Date(NOW + 1000).toISOString();
    const next = await scan(NOW + DAY);
    expect(next.strip.waiting.pending).toBe(0);
    expect(reported(next)!.level.sources).toBe(4);
  });

  it("says one that is only matched to an entry beside it, and counts it once the Queue files it", async () => {
    const queued = post("d", 0, { outcome: "queued" });
    start([...three(0), queued], [entry("x")]);
    const first = reported(await scan())!;
    expect([first.level.sources, first.matched]).toEqual([3, 1]);
    archive.candidates.push({
      id: "c",
      dispatchId: queued.id,
      status: "merged",
      resolvedInto: "x",
    });
    const next = reported(await scan(NOW + DAY))!;
    expect([next.level.sources, next.matched]).toEqual([4, 0]);
  });

  it("keeps one in its week that waited to be read again on the first night", async () => {
    const again = post("d", 3, { status: "pending", reanalyze: true });
    start([...three(0), ...three(3), again, post("a", 5)], [entry("x")]);
    await scan(NOW - DAY);
    Object.assign(again, { status: "processed", processedAt: new Date(NOW - 1000).toISOString() });
    expect(reported(await scan())!.before.max).toBe(4);
    expect(reported(await scan(NOW + DAY))!.before.max).toBe(4);
  });

  it("does not let an earlier week know more than the newest one can", async () => {
    // Recorded live from here on, so that a filing has a date.
    start([post("old", 9)], [entry("x")]);
    await scan(NOW - 60 * DAY);
    const queued = post("d", 1, { outcome: "queued" });
    archive.posts.push(...three(0), ...three(1), queued);
    await scan(NOW - DAY);
    archive.candidates.push({
      id: "c",
      dispatchId: queued.id,
      status: "merged",
      resolvedInto: "x",
    });
    // Filed nine days after the week ended: the newest week has had two.
    expect(reported(await scan())!.before.max).toBe(3);
  });

  it("gives a late filing on a backfilled post the same time as on one recorded live", async () => {
    // Recorded in the first run, so it does not say when it was read; its filing does.
    const queued = post("d", 1, { outcome: "queued" });
    start([...three(0), ...three(1), queued, post("a", 5)], [entry("x")]);
    await scan(NOW - DAY);
    archive.candidates.push({
      id: "c",
      dispatchId: queued.id,
      status: "merged",
      resolvedInto: "x",
    });
    expect(reported(await scan())!.before.max).toBe(3);
  });

  it("counts a post once that names two entries merged since", async () => {
    start(three(0, { droneIds: ["x", "y"] }), [entry("x"), entry("y")]);
    expect((await scan()).mostReported.rows).toHaveLength(2);
    drones = [entry("x"), entry("y", { mergedInto: "x" })];
    const { mostReported } = await scan(NOW + DAY);
    expect(mostReported.rows.map((r) => [r.id, r.level.posts])).toEqual([["x", 3]]);
  });
});

describe("other explanations", () => {
  it("say how much of the row outlets new to the counts explain", async () => {
    start([...three(0), post("d", 0), post("a", 1), post("b", 3), post("e", 6)], [entry("x")]);
    const { checks } = reported(await scan())!;
    expect(check(checks, "new_outlets")).toEqual({
      id: "new_outlets",
      value: "explains",
      n: 2,
      m: 4,
      unit: "outlets",
    });
  });

  /** A page of an outlet we follow on the Web, without a date as all were until 2026-12-31. */
  const page = (outlet: string, week: number, over: Partial<RawDispatch> = {}): RawDispatch => {
    const { publishedAt: _, ...rest } = post(`${outlet}-web`, week, { sourceName: outlet });
    return { ...rest, ...over };
  };
  const feed = (outlet: string, week: number, droneIds = ["x"]) =>
    post(`${outlet}-rss`, week, { sourceName: outlet, droneIds });

  it("judge an outlet over all its feeds, and by the posts of it that could count", async () => {
    const weeks = [1, 2, 3, 4, 5];
    start(
      [
        ...three(0),
        ...weeks.flatMap((w) => ["a", "b", "c"].map((o) => post(o, w, { droneIds: ["y"] }))),
        // A new feed of an outlet that counted before, on another system and in one of the weeks.
        feed("Counted", 0),
        post("counted-old", 4, { sourceName: "Counted", droneIds: ["y"] }),
        // Defense Express in December 2026: long read, without dates, and a new feed that has them.
        feed("Defense Express", 0),
        ...weeks.map((w) => page("Defense Express", w)),
      ],
      [entry("x"), entry("y")],
    );
    const row = reported(await scan())!;
    expect(row.level.sources).toBe(5);
    expect(check(row.checks, "new_outlets")).toMatchObject({ value: "explains", n: 1, m: 5 });
    expect(row.steady).toBe(4);
  });

  it("find an outlet whose pages begin to carry a date, which nobody else would call new", async () => {
    const weeks = [1, 2, 3, 4, 5];
    start(
      [
        ...["a", "b"].map((o) => post(o, 0)),
        ...weeks.flatMap((w) => ["a", "b"].map((o) => post(o, w))),
        ...weeks.map((w) => page("Dated", w)),
        page("Dated", 0, { publishedAt: at(0) }),
      ],
      [entry("x")],
    );
    const night = await scan();
    const row = reported(night)!;
    expect([row.level.sources, row.steady, row.before.max]).toEqual([3, 2, 2]);
    expect(standingOf(row)).toBe("above_with_new");
    expect(check(row.checks, "new_outlets")).toMatchObject({ value: "explains", n: 1, m: 3 });
    const source = night.strip.sources.find((s) => s.id === "Dated-web")!;
    expect(source.datesBegan).toBe(true);
    // It was read all along: no source that started.
    expect(source.change).toBeUndefined();
  });

  it("leave out our own search where it cannot explain anything", async () => {
    start(three(0), [entry("x")]);
    expect(check(reported(await scan())!.checks, "own_search")).toBeUndefined();
  });

  it("find more reading behind a rise only when the system's share did not rise", async () => {
    const other = (count: number, week: number) =>
      Array.from({ length: count }, () => post("a", week, { droneIds: ["y"] }));
    const volume = async (now: number) => {
      start(
        [...three(0), ...other(now, 0), post("a", 1), ...other(3, 1), post("a", 5)],
        [entry("x"), entry("y")],
      );
      return check(reported(await scan())!.checks, "more_volume");
    };
    // One post in four over the weeks before: three in twenty is less, three in six is more.
    expect(await volume(17)).toEqual({
      id: "more_volume",
      value: "explains",
      now: { posts: 3, of: 20 },
      before: { posts: 1, of: 4, weeks: 4 },
    });
    expect(await volume(3)).toMatchObject({ value: "not_seen" });
  });

  it("do not find it when one high week hides that the share rose, or when nothing rose", async () => {
    /** Posts on x and on y, a week each, the newest first. */
    const volume = async (x: number[], y: number[]) => {
      const on = (id: string, counts: number[]) =>
        counts.flatMap((count, week) =>
          Array.from({ length: count }, (_, i) => post("abc"[i % 3]!, week, { droneIds: [id] })),
        );
      start([...on("x", x), ...on("y", y), post("a", 5)], [entry("x"), entry("y")]);
      return check(reported(await scan())!.checks, "more_volume");
    };
    // FP-5 in the week of 22 December 2026: under its share of one week, over that of the others.
    expect(await volume([19, 15, 0, 2, 7], [400, 100, 300, 300, 300])).toMatchObject({
      value: "not_seen",
      now: { posts: 19, of: 419 },
      before: { posts: 24, of: 1024, weeks: 4 },
    });
    // Patriot: fewer posts than before though more was read.
    expect(await volume([21, 29, 41, 25, 21], [600, 300, 300, 300, 300])).toMatchObject({
      value: "not_seen",
      now: { posts: 21 },
      before: { posts: 116 },
    });
  });

  it("call the events past when every post that dates one looks back", async () => {
    const posts = three(0);
    const old = (id: string, date: string, i: number) => ({
      id,
      kind: "strike" as const,
      date,
      sources: [{ source: "s", sourceId: posts[i]!.id, evidence: "e", date }],
    });
    const reportedEvents = [old("1", "2026-05-01", 0), old("2", "2026-08-01", 0)];
    start(posts, [entry("x", { reportedEvents })]);
    expect(reported(await scan())!.events).toBe("past");
    drones = [entry("x", { reportedEvents: [...reportedEvents, old("3", "2027-03-27", 1)] })];
    expect(reported(await scan())!.events).toBe("several");
  });

  it("cannot tell a one-sided row from a mixed one while sides are unknown", async () => {
    const sided = async (sides: (string | undefined)[]) => {
      start(three(0), [entry("x")], {
        sources: ["a", "b", "c"].map((id, i) =>
          source(id, sides[i] ? { alignment: sides[i] } : {}),
        ),
      });
      return check(reported(await scan())!.checks, "one_side")!;
    };
    expect(await sided(["UA", "UA", undefined])).toMatchObject({
      value: "cannot_tell",
      n: 2,
      m: 3,
    });
    expect(await sided(["UA", "UA", "UA"])).toMatchObject({ value: "explains", n: 3, m: 3 });
    expect(await sided(["UA", "RU", undefined])).toMatchObject({ value: "not_seen" });
    expect(await sided(["independent", undefined, undefined])).toMatchObject({ value: "not_seen" });
  });

  it("find round-ups, and posts that look back", async () => {
    const posts = three(0);
    posts[0]!.droneIds = ["x", "1", "2", "3", "4"];
    const event = (id: string, date: string, of: RawDispatch) => ({
      id,
      kind: "strike" as const,
      date,
      sources: [{ source: "s", sourceId: of.id, evidence: "e", date }],
    });
    const reportedEvents = [
      event("1", "2026-05-01", posts[0]!),
      event("2", "2027-03-27", posts[1]!),
    ];
    start(posts, [entry("x", { reportedEvents })]);
    const row = reported(await scan())!;
    expect(check(row.checks, "roundup")).toMatchObject({ value: "explains", n: 1, m: 3 });
    expect(check(row.checks, "look_back")).toMatchObject({ value: "explains", n: 1, m: 2 });
    expect(row.events).toBe("several");
  });

  it("call the week one story at most as a possibility, and never tell what is not read", async () => {
    start(three(0), [entry("x")]);
    const row = reported(await scan())!;
    expect(row.events).toBe("maybe_one");
    for (const id of ["look_back", "identity_change", "handout"] as const)
      expect(check(row.checks, id)).toMatchObject({ value: "cannot_tell" });
  });
});

describe("New entries and new names", () => {
  const fresh = (id: string, over: Partial<Drone> = {}) => entry(id, { createdAt: at(0), ...over });

  it("lists entries made in the week that three outlets named, and counts the rest", async () => {
    const wikipedia = {
      date: at(0),
      kind: "other" as const,
      description: "Imported from Wikipedia (X)",
      source: "https://en.wikipedia.org/wiki/X",
    };
    start(
      [
        ...three(0, { droneIds: ["new", "imported", "old", "jet"] }),
        post("a", 0, { droneIds: ["thin"] }),
        post("b", 0, { droneIds: ["thin"] }),
      ],
      [
        fresh("new"),
        fresh("thin"),
        fresh("imported", { evolution: [wikipedia] }),
        fresh("jet", { scope: "other" }),
        entry("old"),
      ],
    );
    const { newEntries, rows } = await scan();
    expect(newEntries.entries.map((e) => e.id)).toEqual(["new"]);
    expect(newEntries).toMatchObject({ over: 1, outside: 1 });
    expect(rows[0]!.entries).toBe(1);
    expect(newEntries.entries[0]!.checks.map((c) => c.id)).not.toContain("more_volume");
  });

  it("says when our own search had it before anybody else", async () => {
    const collectedBy = { loop: "gap", target: "t", query: "q", at: at(0, 3) } as const;
    start(
      [...three(0), post("ours", 0, { createdAt: at(0, 3), collectedBy })],
      [entry("x", { createdAt: at(0, 3) })],
    );
    const { checks } = (await scan()).newEntries.entries[0]!;
    expect(check(checks, "own_search")).toMatchObject({ value: "explains", n: 1, m: 4 });
  });

  it("points at a known name that is spelled almost alike or shared, never at another number", async () => {
    const near = async (name: string, known: string) => {
      start(three(0, { droneIds: ["new"] }), [fresh("new", { name }), entry("k", { name: known })]);
      return (await scan()).newEntries.entries[0]!.near;
    };
    expect(await near("Skywalkar", "Skywalker")).toMatchObject({ id: "k", how: "spelling" });
    expect(await near("Shrike SELENA", "Shrike")).toMatchObject({ id: "k", how: "part_of" });
    expect(await near("Geran-2", "Geran-3")).toBeUndefined();
    expect(await near("ALPV", "ALPAY")).toBeUndefined();
  });

  it("lists queued names of any week that two outlets gave and no entry has", async () => {
    const posts = ["a", "b", "a", "b", "a"].map((o, i) =>
      post(o, i < 2 ? 3 : 0, { outcome: "queued", droneIds: [] }),
    );
    const names = ["Chorna", "Chorna", "Known", "Known", "Alone"];
    start(posts, [entry("k", { name: "Known" })], {
      candidates: posts.map((p, i) => ({
        id: `c${i}`,
        dispatchId: p.id,
        status: "pending" as const,
        name: names[i]!,
      })),
    });
    const { names: listed } = (await scan()).newEntries;
    expect(listed.map((x) => [x.name, x.level.outlets])).toEqual([["Chorna", 2]]);
  });
});

describe("Reported, but no confirmed figure", () => {
  it("lists the week's systems with what each search gave, one taken back apart", async () => {
    const ids = ["x", "y", "z"];
    const page = post("e", 0, { droneIds: [] });
    start(
      [...three(0, { droneIds: ids }), page],
      ids.map((id) => entry(id)),
    );
    const searched = (droneId: string, day: number, stored: string[], undone = false) => ({
      id: `${droneId}${day}`,
      at: at(0, day),
      action: "gap_searched",
      ...(undone ? { reversedBy: "undo" } : {}),
      after: {
        key: `figure:${droneId}:range`,
        kind: "missing_figure",
        droneId,
        name: droneId,
        query: `${droneId} range km`,
        figure: "range",
        stored,
      },
    });
    const made = [
      searched("y", 0, []),
      searched("y", 1, [page.id]),
      searched("z", 0, [page.id], true),
    ];
    setServerServices({
      radar: radar.repo,
      evaluation: { externalAnswers: async () => [] },
      backend: { capabilities: { sql: true }, documents: async () => ({ load }) },
      ledger: { byActions: async () => made },
      // What the search for y kept: read, linked to y, and without a figure.
      echo: {
        collectedPosts: async () => [
          {
            id: page.id,
            status: "processed",
            droneIds: ["y"],
            sourceName: "e",
            createdAt: at(0, 1),
            url: "https://example.org/y",
          },
        ],
      },
    } as never);
    const { gaps } = await scan();
    expect(gaps.over).toBe(3);
    const none = { noPage: 0, noFigure: 0, unread: 0, gave: 0, takenBack: 0 };
    const day = at(0).slice(0, 10);
    expect(gaps.rows.map((g) => [g.id, g.state, g.searches, g.searchedOn])).toEqual([
      ["x", "not_searched", none, undefined],
      ["y", "searched", { ...none, noPage: 1, noFigure: 1 }, day],
      ["z", "searched", { ...none, takenBack: 1 }, day],
    ]);
  });
});

describe("a connection that drops", () => {
  /** Fails the first `times` calls of a method. */
  const drops = <K extends string>(on: Record<K, unknown>, method: K, times: number) => {
    const real = on[method] as (...args: unknown[]) => Promise<unknown>;
    let calls = 0;
    on[method] = async (...args: unknown[]) => {
      if (++calls <= times) throw new Error("connection lost");
      return real(...args);
    };
  };
  const reads = ["recordingBegan", "unrecorded", "tiedSince", "waiting"] as const;
  const nightReads = ["recorded", "facts", "queuedNames", "saveNight"] as const;

  for (const method of [...reads, ...nightReads])
    it(`does not cost the night when it does so in ${method}`, async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      start(three(0), [entry("x")]);
      drops(radar.repo, method, 2);
      expect(reported(await scan())!.level.sources).toBe(3);
    });

  it("does not cost the night in a read of the catalogue, nor a post in a write", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    start(three(0), [entry("x")]);
    const real = load;
    let calls = 0;
    load = async (c) => (++calls <= 2 ? Promise.reject(new Error("connection lost")) : real(c));
    // The batch, and then the first row on its own.
    drops(radar.repo, "record", 2);
    expect(reported(await scan())!.level.sources).toBe(3);
  });
});

describe("a read that one list alone needs", () => {
  const gone = async () => Promise.reject(new Error("connection lost"));
  const lost: [OptionalRead, () => void][] = [
    ["names", () => (radar.repo.queuedNames = gone)],
    ["users", () => (radar.repo.operatorReadings = gone)],
    ["proof", () => (radar.repo.shownFigures = gone)],
    [
      "terms",
      () => {
        const real = load;
        load = (c) => (c === "taxonomies" ? gone() : real(c));
      },
    ],
    ["wikidata", () => (serverServices().evaluation.externalAnswers = gone)],
    ["searches", () => (serverServices().ledger.byActions = gone)],
  ];
  for (const [what, lose] of lost)
    it(`costs its list and not the night: ${what}`, async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      start(three(0), [entry("x")]);
      lose();
      const r = await runRadarScan({ now: NOW, waits });
      expect(r.alert).toMatch(new RegExp(`could not be read \\(${what}\\)`));
      const stored = (await radar.repo.nights(1))[0]!;
      const result = readRadarResult(JSON.parse(JSON.stringify(stored.result)))!;
      expect(result.unread).toEqual([what]);
      expect(reported(result)!.level.sources).toBe(3);
      if (what === "searches") expect(result.gaps.rows).toEqual([]);
      if (what === "terms") expect(result.newTerms).toBeUndefined();
      if (what === "wikidata")
        expect(result.promises.find((p) => p.id === "wikidata")).not.toHaveProperty("matched");
    });
});

it("says in the job's line that the server's start asked for the run", async () => {
  start(three(0), [entry("x")]);
  const atStart = radarOutcome(await runRadarScan({ now: NOW, waits, atStart: true }));
  expect(atStart).toMatchObject({ status: "ok" });
  expect(atStart.summary).toMatch(
    /^At the server's start, as no stored night could be shown: 3 post/,
  );
  expect(radarOutcome(await runRadarScan({ now: NOW, waits })).summary).toMatch(/^0 post/);
});

describe("a night that cannot be counted", () => {
  it("keeps the recording and is an alert that says why", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    start(three(0), [entry("x")]);
    load = async () => Promise.reject(new Error("the store is gone"));
    const r = await runRadarScan({ now: NOW, waits });
    expect(radar.posts.size).toBe(3);
    expect(await radar.repo.nights(1)).toEqual([]);
    const outcome = radarOutcome(r);
    expect(outcome.status).toBe("alert");
    expect(outcome.summary).toMatch(/^The rows were recorded, .*the store is gone.*3 post\(s\)/);
  });
});

describe("what the page is given", () => {
  it("says that there is no database, and that no night has been counted", async () => {
    setServerServices({ radar: nullRadarRepo });
    expect(await radarAnswer()).toEqual({ status: "no_db" });
    start([], []);
    const steers = { on: true, search: true, reader: true };
    expect(await radarAnswer()).toEqual({ status: "server", latest: null, scanning: true, steers });
    vi.stubEnv(AUTONOMY_SWITCHES.radar_scan.env, "off");
    expect(await radarAnswer()).toMatchObject({ scanning: false });
  });

  it("gives the newest night it can draw and names a newer one it cannot", async () => {
    start(three(0), [entry("x")]);
    await scan();
    const unknown = { night: "2027-04-01", computedAt: at(0), result: { version: 99 } };
    await radar.repo.saveNight(unknown);
    const answer = await radarAnswer();
    expect(answer).toMatchObject({ latest: { night: "2027-03-31" }, unreadable: "2027-04-01" });
  });

  it("asks for a night at the server's start only when none or only an unreadable one is newest", async () => {
    setServerServices({ radar: nullRadarRepo });
    expect(needsNight(await radarAnswer())).toBe(false);
    start(three(0), [entry("x")]);
    expect(needsNight(await radarAnswer())).toBe(true);
    await scan();
    expect(needsNight(await radarAnswer())).toBe(false);
    // What an update leaves: nights stored by the version before.
    const { result } = (await radar.repo.nights(1))[0]!;
    const before = { ...(result as RadarResult), version: 1 };
    await radar.repo.saveNight({ night: "2027-04-01", computedAt: at(0), result: before });
    expect(needsNight(await radarAnswer())).toBe(true);
    vi.stubEnv(AUTONOMY_SWITCHES.radar_scan.env, "off");
    expect(needsNight(await radarAnswer())).toBe(false);
  });

  it("names the time the job runs at", () => {
    const [minute, hour] = SCHEDULED_TASKS.find((t) => t.name === "radar:scan")!.cron.split(" ");
    expect(RADAR_SCAN_TIME).toBe(`${hour!.padStart(2, "0")}:${minute!.padStart(2, "0")} UTC`);
  });
});
