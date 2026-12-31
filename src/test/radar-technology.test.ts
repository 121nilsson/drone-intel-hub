import { describe, expect, it } from "vitest";
import type { Drone, SupplyComponent } from "@/entities/drone/types";
import type { TaxonomyCandidate } from "@/entities/normalization/taxonomy";
import { radarResult, type RadarInput } from "@/entities/radar/result";
import { DAY, NOW, entry, post, radarInput, type Post } from "./radar-input";

/** A part that turns up on more systems, and the new terms shown until that can be said. */

/** A part as posts state it, the first of them on the row and the others beside it. */
const part = (of: readonly Post[], over: Partial<SupplyComponent> = {}): SupplyComponent => {
  const [first, ...also] = of.map((p) => ({
    part: "Engine",
    model: "TJ150",
    manufacturer: "",
    origin: "??",
    sourceId: p.postId,
    ...over,
  }));
  return { ...first!, ...(also.length ? { also } : {}) } as SupplyComponent;
};
const on = (id: string, origin: string, ...components: SupplyComponent[]) =>
  entry(id, { origin, components });
const night = (posts: Post[], stored: Drone[], over: Partial<RadarInput> = {}) =>
  radarResult(radarInput(posts, stored, over));
const three = (week: number, over: Partial<Post> = {}) =>
  ["a", "b", "c"].map((o) => post(o, week, [], over));

describe("a part that spreads", () => {
  it("is on two more systems than the one before, as three outlets tell", () => {
    const [old, now] = [post("a", 5), three(1)];
    const { spreading } = night(
      [old, ...now],
      [
        on("was", "IR", part([old])),
        on("new1", "IR", part(now.slice(0, 2))),
        on("new2", "??", part([now[2]!], { model: "TJ-150" })),
      ],
    );
    expect(spreading).toMatchObject({ from: "2027-03-01", to: "2027-03-28", over: 1, few: 0 });
    expect(spreading!.rows[0]).toMatchObject({
      label: "TJ150",
      before: [{ id: "was", origin: "IR" }],
      added: [{ id: "new1" }, { id: "new2", origin: "??" }],
      countries: [],
      level: { sources: 3 },
    });
  });

  it("is on one system of another country", () => {
    const [old, now] = [post("a", 5), three(1)];
    const run = (origin: string) =>
      night([old, ...now], [on("was", "IR", part([old])), on("new", origin, part(now))]).spreading!;
    expect(run("RU").rows).toMatchObject([{ countries: ["RU"], added: [{ id: "new" }] }]);
    expect(run("IR").rows).toEqual([]);
    expect(run("??").rows).toEqual([]);
  });

  it("was on two at most, and a reading without a post or with an old one was there before", () => {
    const [old, now] = [post("a", 5), three(1)];
    const undated = part([old]);
    delete (undated as { sourceId?: string }).sourceId;
    const run = (before: number) =>
      night(
        [old, ...now],
        [
          ...["b1", "b2", "b3"].slice(0, before).map((id) => on(id, "IR", undated)),
          on("new1", "IR", part(now)),
          on("new2", "IR", part(now)),
        ],
      ).spreading!.rows.length;
    expect([run(0), run(2), run(3)]).toEqual([1, 1, 0]);
  });

  it("needs three separate outlets that were followed live, and counts those that lack them", () => {
    const old = post("a", 5);
    const run = (now: Post[], over: Partial<RadarInput> = {}) =>
      night(
        [old, ...now],
        [on("was", "IR", part([old])), on("n1", "IR", part(now)), on("n2", "IR", part(now))],
        over,
      ).spreading!;
    expect(run(three(1).slice(1))).toMatchObject({ rows: [], few: 1 });
    expect(run(three(1, { ownSearch: true }))).toMatchObject({ rows: [], few: 1 });
    const now = three(1);
    const facts = new Map(now.map((p) => [p.postId, { contentHash: "ffffffffffffffff" }]));
    expect(run(now, { facts })).toMatchObject({ rows: [], few: 1 });
    expect(run(now).rows).toHaveLength(1);
  });

  it("is no name of a sort of thing, nor of the airframe", () => {
    const now = three(1);
    for (const only of [
      { part: "Antennas", model: "" },
      { part: "Radome", model: "" },
    ])
      expect(
        night(now, [on("n1", "IR", part(now, only)), on("n2", "IR", part(now, only))]).spreading,
      ).toMatchObject({ rows: [], few: 0 });
  });

  it("is not counted from a post of the days after the week", () => {
    const now = three(0, { collectedAt: new Date(NOW - DAY / 2).toISOString() } as never);
    expect(night(now, [on("n1", "IR", part(now)), on("n2", "IR", part(now))]).spreading).toEqual(
      expect.objectContaining({ rows: [], few: 0 }),
    );
  });
});

const term = (rawTerm: string, outlets: string[], over: Partial<TaxonomyCandidate> = {}) =>
  ({
    id: `propulsion/${rawTerm}`,
    taxonomy: "propulsion",
    rawTerm,
    status: "candidate",
    occurrences: outlets.length,
    firstSeen: new Date(NOW - 5 * DAY).toISOString(),
    lastSeen: new Date(NOW).toISOString(),
    sources: outlets.map((o) => ({ source: `${o} · https://${o}.example/1`, seenAt: "" })),
    ...over,
  }) as TaxonomyCandidate;

describe("before there are eight weeks of dated parts", () => {
  const firstNight = Date.parse("2027-02-19T03:21:00Z");
  /** One part that spreads in the archive of any night, and a new term. */
  const archive = (now: number) => {
    const when = (days: number) => new Date(now - days * DAY).toISOString();
    const old = post("a", 0, [], { collectedAt: when(33) });
    const posts = ["a", "b", "c"].map((o) => post(o, 0, [], { collectedAt: when(10) }));
    return night(
      [old, ...posts],
      [on("was", "IR", part([old])), on("n1", "IR", part(posts)), on("n2", "IR", part(posts))],
      {
        now,
        terms: {
          taxonomies: [],
          candidates: [term("flapping membranes", ["a", "b"], { firstSeen: when(5) })],
        },
      },
    );
  };

  it("nothing is said to spread the day before, and it is the day it is due, by itself", () => {
    const before = archive(firstNight - DAY);
    expect(before.spreading).toBeUndefined();
    expect(before.newTerms!.rows).toHaveLength(1);
    expect(before.promises.find((p) => p.id === "spreading")).toMatchObject({
      days: 55,
      needDays: 56,
      ready: "2027-02-19",
    });
    const then = archive(firstNight);
    expect(then.spreading!.rows).toHaveLength(1);
    expect(then.newTerms).toBeUndefined();
    expect(then.promises.map((p) => p.id)).not.toContain("spreading");
  });

  it("the new terms are those no tag covers, of the last 28 days, from two separate outlets", () => {
    const now = Date.parse("2027-01-20T03:21:00Z");
    const days = (n: number) => new Date(now - n * DAY).toISOString();
    const recent = { firstSeen: days(27) };
    const { newTerms } = night([], [entry("x", { propulsion: "flapping membranes" })], {
      now,
      networks: new Map([
        ["e1", "net"],
        ["e2", "net"],
      ]),
      terms: {
        taxonomies: [],
        candidates: [
          term("flapping membranes", ["a", "b"], recent),
          term("one outlet", ["a", "a"], recent),
          term("an echo", ["e1", "e2"], recent),
          term("old", ["a", "b"], { firstSeen: days(29) }),
          term("electric", ["a", "b"], recent),
          term("settled", ["a", "b"], { ...recent, status: "mapped" }),
          term("aside", ["a", "b"], { ...recent, setAside: { at: days(1), reason: "generic" } }),
        ],
      },
    });
    expect(newTerms).toEqual({
      since: "2026-12-23",
      rows: [
        {
          id: "propulsion/flapping membranes",
          term: "flapping membranes",
          taxonomy: "propulsion",
          systems: 1,
          outlets: 2,
          firstSeen: days(27).slice(0, 10),
        },
      ],
      over: 1,
      single: 2,
    });
  });
});
