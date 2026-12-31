import { describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import type { OperatorReading } from "@/entities/radar/firsts";
import { radarResult } from "@/entities/radar/result";
import { firstText } from "@/features/radar/copy";
import { entry, event, post, radarInput, type Post } from "./radar-input";

/** A first is one we have read of, stated by two outlets, after something that came before it. */

const night = (posts: Post[], stored: Drone[], operators: OperatorReading[] = []) =>
  radarResult(radarInput(posts, stored, { operators }));

const shown = post("a", 3, ["x"]);
const [one, two] = [post("a", 0, ["x"], { day: 2 }), post("b", 0, ["x"])];

describe("the first strike, delivery or production", () => {
  const events = [event("unveiling", [shown])];
  const system = (...more: ReturnType<typeof event>[]) =>
    entry("x", { reportedEvents: [...events, ...more] });

  it("is listed in the week a second outlet states it", () => {
    const r = night([shown, one, two], [system(event("strike", [one, two], { date: "2027-03" }))]);
    expect(r.firsts).toMatchObject({ over: 1, single: 0 });
    expect(r.firsts.rows[0]).toMatchObject({
      id: "x",
      level: { sources: 2, posts: 2 },
      firsts: [{ kind: "strike", date: "2027-03", before: ["unveiling"] }],
    });
    expect(firstText(r.firsts.rows[0]!)).toBe(
      "First strike, dated Mar 2027; only unveiled before.",
    );
    expect(r.rows.map((w) => [w.firsts, w.users])).toEqual([
      [1, 0],
      [0, 0],
      [0, 0],
    ]);

    // The first outlet had it two weeks ago: it still stands where the second one's post does.
    const early = post("a", 2, ["x"]);
    const late = night([shown, early, two], [system(event("strike", [early, two]))]);
    expect(late.rows.map((w) => w.firsts)).toEqual([1, 0, 0]);
  });

  it("waits, counted, while one outlet has it or the other post was not followed live", () => {
    const alone = night([shown, one], [system(event("strike", [one]))]);
    expect(alone.firsts).toMatchObject({ over: 0, single: 1 });
    const undated = post("b", 0, ["x"], { dateBasis: "none" });
    const r = night([shown, one, undated], [system(event("strike", [one, undated]))]);
    expect(r.firsts).toMatchObject({ over: 0, single: 1 });
  });

  it("needs something read before it, and nothing past a test", () => {
    const strike = event("strike", [one, two]);
    const none = night([one, two], [entry("x", { reportedEvents: [strike] })]);
    expect(none.firsts.over).toBe(0);
    for (const kind of ["delivery", "sighting", "shootdown"] as const) {
      const before = post("c", 1, ["x"]);
      const r = night([shown, before, one, two], [system(event(kind, [before]), strike)]);
      expect(r.firsts.over, kind).toBe(0);
    }
  });

  it("takes an event whose post is older than every week read for an earlier one", () => {
    const gone = { postId: "gone|1", outlet: "gone" };
    const strike = event("strike", [one, two]);
    const known = entry("x", { reportedEvents: [event("test", [gone]), strike] });
    expect(night([shown, one, two], [known]).firsts.over).toBe(1);
    const used = entry("x", { reportedEvents: [...events, event("strike", [gone]), strike] });
    expect(night([shown, one, two], [used]).firsts.over).toBe(0);
  });

  it("does not take a planned delivery for one that has happened", () => {
    const r = night([shown, one, two], [system(event("delivery", [one, two], { date: "2028" }))]);
    expect(r.firsts.over).toBe(0);
  });

  it("says when every post dates it to long before", () => {
    const old = event("delivery", [one, two], { date: "2023-05-01" });
    expect(night([shown, one, two], [system(old)]).firsts.rows[0]).toMatchObject({
      events: "past",
      checks: expect.arrayContaining([
        { id: "look_back", value: "explains", n: 2, m: 2, unit: "posts" },
      ]),
    });
  });
});

describe("the first user outside a system's own country", () => {
  const reads = (p: Post, ...operators: string[]): OperatorReading => ({
    postId: p.postId,
    subject: "x",
    reading: { name: "x", operators } as OperatorReading["reading"],
  });
  const system = (operators: string[], over: Partial<Drone> = {}) =>
    entry("x", { origin: "US", operators, ...over });

  it("is listed when two outlets name it and only the maker's country was named before", () => {
    const r = night(
      [shown, one, two],
      [system(["US", "PL"])],
      [reads(shown, "US"), reads(one, "PL"), reads(two, "PL", "US")],
    );
    expect(r.firsts.rows).toMatchObject([
      { id: "x", firsts: [{ kind: "user_abroad", countries: ["PL"] }] },
    ]);
    expect(firstText(r.firsts.rows[0]!)).toBe("Poland named as a user.");
    // Another thing than a change of status, and never added to it.
    expect(r.rows.map((w) => [w.firsts, w.users])).toEqual([
      [0, 1],
      [0, 0],
      [0, 0],
    ]);
  });

  it("is not one when another user abroad was known, or the entry no longer has it", () => {
    const readings = [reads(shown, "US"), reads(one, "PL"), reads(two, "PL")];
    const posts = [shown, one, two];
    // Known from elsewhere, such as a reference: no post names it.
    expect(night(posts, [system(["US", "PL", "SE"])], readings).firsts.over).toBe(0);
    expect(night(posts, [system(["US"])], readings).firsts.over).toBe(0);
    expect(night(posts, [system(["US", "PL"])], readings.slice(1)).firsts.over).toBe(0);
    // A Soviet system in Russian use is not used abroad.
    const soviet = system(["SU", "RU"], { origin: "SU" });
    const home = [reads(shown, "SU"), reads(one, "RU"), reads(two, "RU")];
    expect(night(posts, [soviet], home).firsts.over).toBe(0);
  });
});
