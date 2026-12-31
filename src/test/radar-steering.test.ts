import { afterEach, describe, expect, it, vi } from "vitest";
import { missingFigureTargets } from "@/entities/drone/collection-gaps";
import { confirmedOrder } from "@/entities/drone/entailment";
import { radarResult, type RadarResult } from "@/entities/radar/result";
import { gapText, searchSteerText } from "@/features/radar/copy";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";
import { nullEchoRepo } from "@/shared/infra/null-repos/echo";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullRadarRepo } from "@/shared/infra/null-repos/radar";
import { radarSteering } from "@/shared/infra/radar/steering.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { runGapCollection } from "@/shared/infra/sources/gap-collection.server";
import { DAY, NOW, entry, post, radarInput, says, range } from "./radar-input";

/**
 * The radar orders two queues and decides nothing in them: nothing moves ahead of a higher class, an
 * old night orders nothing, and with the switch off both are as they were.
 */

/** A night whose week had so many outlets on each system, and that lists the claims as changed. */
function night(attention: Record<string, number>, claims: string[] = []): RadarResult {
  const old = post("a", 3, ["f"]);
  const now = post("b", 0, ["f"]);
  const r = radarResult(
    radarInput([old, now], [entry("f", { specs: [range(says(old, 50), says(now, 160))] })]),
  );
  r.gaps.attention = Object.entries(attention).map(([id, sources]) => ({ id, sources }));
  r.figures.rows = r.figures.rows.map((row) => ({ ...row, claims }));
  return r;
}
const radarOf = (result: unknown, hoursAgo = 1) => ({
  ...nullRadarRepo,
  available: true,
  nights: async () => [
    {
      night: "2027-03-31",
      computedAt: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
      result: JSON.parse(JSON.stringify(result)) as unknown,
    },
  ],
});

afterEach(() => {
  setServerServices(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("what the newest night says to the loops", () => {
  const read = async (result: unknown, hoursAgo = 1) => {
    setServerServices({ radar: radarOf(result, hoursAgo) });
    return await radarSteering(NOW);
  };

  it("is the week's attention and the claims of the figures it lists", async () => {
    const said = await read(night({ x: 4 }, ["c1", "c2"]));
    expect(said).toEqual({
      night: "2027-03-31",
      attention: new Map([["x", 4]]),
      claims: new Set(["c1", "c2"]),
    });
  });

  it("is nothing from an old night, one of another version, or with the switch off", async () => {
    expect(await read(night({ x: 4 }), 47)).toBeDefined();
    expect(await read(night({ x: 4 }), 49)).toBeUndefined();
    expect(await read({ ...night({ x: 4 }), version: 1 })).toBeUndefined();
    vi.stubEnv(AUTONOMY_SWITCHES.radar_steering.env, "off");
    expect(await read(night({ x: 4 }))).toBeUndefined();
  });

  it("is nothing when it cannot be read, and the loop goes on", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const nights = async () => {
      throw new Error("the connection dropped");
    };
    setServerServices({ radar: { ...nullRadarRepo, available: true, nights } });
    expect(await radarSteering(NOW)).toBeUndefined();
  });
});

describe("the order of the gap search", () => {
  const reports = new Map(
    ["known", "a", "b", "c", "word"].map((id, i) => [id, { posts: 9 - i, outlets: 9 - i }]),
  );
  const view = ["known", "a", "b", "c", "word"].map((id) => {
    const { scope: _, ...unclassed } = entry(id);
    return id === "word" ? unclassed : entry(id);
  });
  const searched = (daysAgo: number, hour = 0) => ({
    lastAt: Math.floor(NOW / DAY) * DAY - daysAgo * DAY + hour * 3_600_000,
    barren: 0,
  });
  const order = (attention?: Record<string, number>, memory = {}) =>
    missingFigureTargets(
      view,
      reports,
      new Map(Object.entries(memory)),
      NOW,
      attention && new Map(Object.entries(attention)),
    );
  const ids = (targets: ReturnType<typeof order>) => targets.map((t) => t.droneId);

  it("takes the most named of equals first, and says which came earlier for it", () => {
    expect(ids(order())).toEqual(["known", "a", "b", "c", "word"]);
    const steered = order({ c: 5, a: 2 });
    expect(ids(steered)).toEqual(["c", "a", "known", "b", "word"]);
    // `a` passed "known" and was passed by `c`: it is where it was, and nothing put it earlier.
    expect(steered.map((t) => t.attention)).toEqual([
      5,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(order({ b: 2 }).map((t) => t.attention)[0]).toBe(2);
  });

  it("does not call one earlier that passed another and still stands later than before", () => {
    // Merops on 31 December 2026: place 2, then 5, with one outlet that week.
    const steered = order({ a: 1, b: 5, c: 4 });
    expect(ids(steered)).toEqual(["b", "c", "a", "known", "word"]);
    expect(steered.map((t) => [t.place, t.attention])).toEqual([
      [{ with: 1, without: 3 }, 5],
      [{ with: 2, without: 4 }, 4],
      [{ with: 3, without: 2 }, undefined],
      [{ with: 4, without: 1 }, undefined],
      [{ with: 5, without: 5 }, undefined],
    ]);
  });

  it("counts a place among those the search may take, and gives a resting one none", () => {
    const memory = {
      "figure:a:range": searched(5),
      "figure:known:range": searched(20),
      "figure:b:range": searched(20),
      "figure:c:range": searched(20),
    };
    const steered = order({ c: 3 }, memory);
    expect(ids(steered)).toEqual(["c", "known", "b", "a", "word"]);
    expect(steered.map((t) => t.place)).toEqual([
      { with: 1, without: 3 },
      { with: 2, without: 1 },
      { with: 3, without: 2 },
      undefined,
      { with: 4, without: 4 },
    ]);
  });

  it("never lifts one over a higher class", () => {
    // An unclassed entry stays behind the known ones, and one searched later behind one searched before.
    expect(ids(order({ word: 40 })).at(-1)).toBe("word");
    const memory = { "figure:c:range": searched(20), "figure:b:range": searched(30) };
    expect(ids(order({ c: 40 }, memory))).toEqual(["known", "a", "b", "c", "word"]);
  });

  it("orders those searched for on the same day, whose times differ by the minutes of a run", () => {
    const memory = {
      "figure:a:range": searched(20, 1),
      "figure:b:range": searched(20, 2),
      "figure:c:range": searched(20, 3),
      "figure:known:range": searched(21, 23),
    };
    expect(ids(order(undefined, memory))).toEqual(["known", "a", "b", "c", "word"]);
    expect(ids(order({ c: 3 }, memory))).toEqual(["known", "c", "a", "b", "word"]);
  });

  /** One run of the loop over the same systems, with room for one search. */
  async function run() {
    const events: { after: Record<string, unknown>; reason: string }[] = [];
    const drones = ["a", "c"].map((id) => entry(id, { name: `Zephyr ${id.toUpperCase()}` }));
    const posts = [post("w", 0, ["a"]), post("v", 0, ["a"]), post("u", 0, ["c"])].map((p) => ({
      id: p.postId,
      status: "processed",
      droneIds: p.on,
      sourceName: p.outlet,
      createdAt: p.collectedAt,
      url: `https://example.com/${p.postId}`,
    }));
    const load = async (c: string) =>
      c === "drones" ? drones.map((doc) => ({ doc, rev: 1 })) : [];
    setServerServices({
      radar: radarOf(night({ c: 6 })),
      backend: {
        capabilities: { sql: true, revisions: true },
        documents: async () => ({ load, seed: async () => {}, put: async () => 1 }),
      } as never,
      ledger: {
        ...nullLedgerRepo,
        append: async (r) => {
          events.push(r as never);
          return "e";
        },
      },
      echo: { ...nullEchoRepo, collectedPosts: async () => posts as never },
    });
    await runGapCollection({
      now: new Date(NOW),
      maxTargets: 1,
      pauseMs: 0,
      search: { provider: "searxng", search: async () => [] },
      makers: { lookup: async () => new Map() } as never,
    });
    return events[0]!;
  }

  it("is the search the run makes, and its ledger row says what the radar did", async () => {
    const steered = await run();
    expect(steered.after).toMatchObject({
      kind: "missing_figure",
      droneId: "c",
      radar: { night: "2027-03-31", outlets: 6 },
    });
    expect(steered.reason).toContain("6 separate outlet(s) named it in the radar's week");
    vi.stubEnv(AUTONOMY_SWITCHES.radar_steering.env, "off");
    const usual = await run();
    expect(usual.after).toMatchObject({ kind: "missing_figure", droneId: "a" });
    expect(usual.after).not.toHaveProperty("radar");
  });

  it("is told on the page by the places it changed, and as nothing with the switch off", () => {
    const posts = ["o", "p", "q"].map((o) => post(o, 0, ["c"]));
    const r = radarResult(
      radarInput([...posts, post("o", 1)], view, {
        searches: { memory: new Map(), made: [], reports },
      }),
    );
    expect(r.gaps.attention).toEqual([{ id: "c", sources: 3 }]);
    const row = r.gaps.rows[0]!;
    expect(row).toMatchObject({ id: "c", place: { with: 1, without: 4 } });
    const steers = { on: true, search: true, reader: true };
    expect(gapText(row, steers)).toBe(
      "Not searched yet. Place 1 in the queue (4 without this week's reports).",
    );
    // Switched off the queue has its usual order, and without the search there is none.
    expect(gapText(row, { ...steers, on: false })).toBe("Not searched yet. Place 4 in the queue.");
    expect(gapText(row, { ...steers, search: false })).toBe("Not searched yet.");
    expect(searchSteerText(r.gaps, steers)).toMatch(/1 of the 1 row moved up for it/);
    expect(searchSteerText(r.gaps, { ...steers, on: false })).toMatch(/steers nothing now/);
  });
});

describe("the order of the confirmed values the second reader reads", () => {
  const unread = (id: string, at: number) => ({ id, at, due: [{ claim: { id: `c-${id}` } }] });

  it("takes one of the newest and one in doubt in turn, each the newest first", () => {
    const posts = [unread("old", 1), unread("new", 4), unread("mid", 3), unread("older", 0)];
    const ids = (contested: string[]) => confirmedOrder(posts, new Set(contested)).map((p) => p.id);
    expect(ids([])).toEqual(["new", "mid", "old", "older"]);
    expect(ids(["c-older", "c-old"])).toEqual(["new", "old", "mid", "older"]);
    expect(ids(["c-older"])).toEqual(["new", "older", "mid", "old"]);
    expect(ids(["c-new", "c-mid", "c-old", "c-older"])).toEqual(["new", "mid", "old", "older"]);
  });

  it("gives the newest half of whatever a run reads, however many are in doubt", () => {
    const posts = Array.from({ length: 200 }, (_, i) => unread(`p${i}`, i));
    // The 150 newest are not in doubt, or the 150 oldest are: the queue of doubt is the longer one.
    const contested = new Set(posts.slice(0, 150).map((p) => `c-${p.id}`));
    for (const reads of [1, 2, 7, 33]) {
      const run = confirmedOrder(posts, contested).slice(0, reads);
      const newest = run.filter((p) => !contested.has(`c-${p.id}`)).map((p) => p.at);
      const half = Math.ceil(reads / 2);
      expect(newest).toEqual(Array.from({ length: half }, (_, i) => 199 - i));
    }
  });
});
