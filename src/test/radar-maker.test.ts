import { describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { MAX_SPLIT } from "@/entities/radar/maker";
import { radarResult, type RadarInput } from "@/entities/radar/result";
import type { MonitoredSource } from "@/entities/source/types";
import { at, entry, post, radarInput, range, says, type Post } from "./radar-input";

/** Figures on which the maker, or one side, says one thing and the others another. */

const source = (id: string, over: Partial<MonitoredSource> = {}) =>
  ({
    id,
    name: id,
    platform: "Web",
    handle: id,
    domain: "Multi",
    notes: "",
    ...over,
  }) as MonitoredSource;
const MAKER = source("Acme", { kind: "manufacturer", alignment: "US" });
const RU = source("ru", { kind: "official", alignment: "RU" });
const UA = source("ua", { kind: "media", alignment: "UA" });
const FREE = source("free", { kind: "analyst", alignment: "independent" });
const BARE = ["n1", "n2", "n3"].map((id) => source(id));

const system = (id: string, specs: Drone["specs"], over: Partial<Drone> = {}) =>
  entry(id, { origin: "US", manufacturer: "Acme", specs, ...over });
const run = (
  posts: Post[],
  stored: Drone[],
  sources: MonitoredSource[],
  over: Partial<RadarInput> = {},
) => {
  const night = radarResult(radarInput(posts, stored, { sources, ...over }));
  return { ...night.whoSays, promised: night.promises.map((p) => p.id) };
};
const pair = (one: number, other: number, over: Partial<Drone> = {}) => {
  const [m, o] = [post("Acme", 1), post("n1", 0)];
  return run([m, o], [system("x", [range(says(m, one), says(o, other))], over)], [MAKER, ...BARE]);
};

describe("the maker against the rest", () => {
  it("gives both values with who says them, what the catalogue shows and since when", () => {
    const [m, a, b] = [post("Acme", 2), post("n1", 1), post("n2", 0)];
    const { maker } = run(
      [m, a, b],
      [system("x", [range(says(m, 100), says(a, 40), says(b, 40))])],
      [MAKER, ...BARE],
    );
    expect(maker).toMatchObject({ over: 1, figures: 1 });
    expect(maker.rows[0]).toMatchObject({
      id: "x",
      label: "Range",
      one: { value: "100 km", standing: "confirmed", by: ["Acme"], sources: 1, of: 1 },
      other: { value: "40 km", standing: "confirmed", by: ["n1", "n2"], sources: 2, of: 2 },
      far: true,
      shown: { value: "40 km" },
      shows: "other",
      since: at(1).slice(0, 10),
      dated: true,
    });
    expect(maker.rows[0]!.entryMaker).toBeUndefined();
  });

  it("sets those apart that are closer than a disagreement, and leaves out what two sources may round", () => {
    expect(pair(1500, 1350).maker.rows).toMatchObject([{ far: false }]);
    expect(pair(1500, 1450).maker).toMatchObject({ rows: [], figures: 1 });
  });

  it("counts outlets that carry one text as one, and says how many of them give the value", () => {
    const [m, a, b, c] = [post("Acme", 1), post("n1", 0), post("n2", 0), post("n3", 0)];
    const lineage = { contentHash: "ffffffffffffffff" };
    const { maker } = run(
      [m, a, b, c],
      [
        system("x", [
          range(
            says(m, 100),
            says(a, 40, { lineage } as never),
            says(b, 40, { lineage } as never),
            says(c, 40),
          ),
        ]),
      ],
      [MAKER, ...BARE],
    );
    expect(maker.rows[0]!.other).toMatchObject({ sources: 2, of: 2 });
  });

  it("takes no maker's word on another's system for the maker's", () => {
    const foreign = { origin: "TR", manufacturer: "Somebody" };
    expect(pair(100, 40, foreign).maker).toEqual({ rows: [], over: 0, figures: 0 });
  });

  it("names the entry's maker when the source is only of its country", () => {
    expect(pair(100, 40, { manufacturer: "Somebody" }).maker.rows[0]!.entryMaker).toBe("Somebody");
  });

  it("says that a side is not confirmed, and puts it after the ones that are", () => {
    const [m, o, m2, o2] = [post("Acme", 1), post("n1", 0), post("Acme", 1), post("n1", 0)];
    const unsure = { verification: { state: "uncertain", checks: [] } } as never;
    const { maker } = run(
      [m, o, m2, o2],
      [
        system("a", [range(says(m, 100), says(o, 9, unsure))]),
        system("b", [range(says(m2, 100), says(o2, 40))]),
      ],
      [MAKER, ...BARE],
    );
    expect(maker.rows.map((r) => [r.id, r.other.standing])).toEqual([
      ["b", "confirmed"],
      ["a", "unconfirmed"],
    ]);
  });

  it("has no word of a rejected claim, an encyclopedia or an entry outside the subject", () => {
    const [m, o] = [post("Acme", 1), post("n1", 0)];
    const with_ = (claim: ReturnType<typeof says>, over: Partial<Drone> = {}) =>
      run([m, o], [system("x", [range(says(m, 100), claim)], over)], [MAKER, ...BARE]).maker;
    const rejected = { verification: { state: "rejected", checks: [] } } as never;
    expect(with_(says(o, 40, rejected)).figures).toBe(0);
    expect(with_(says(o, 40, { source: "https://en.wikipedia.org/wiki/X" })).figures).toBe(0);
    expect(with_(says(o, 40), { scope: "other" }).figures).toBe(0);
  });

  it("shows fifteen at most and says how many there were", () => {
    const posts: Post[] = [];
    const stored = Array.from({ length: MAX_SPLIT + 2 }, (_, i) => {
      const [m, o] = [post("Acme", 1), post("n1", 0)];
      posts.push(m, o);
      return system(`x${i}`, [range(says(m, 100), says(o, 40))]);
    });
    const { maker } = run(posts, stored, [MAKER, ...BARE]);
    expect([maker.rows.length, maker.over]).toEqual([MAX_SPLIT, MAX_SPLIT + 2]);
  });
});

describe("the other groupings", () => {
  /** Six claims from sources of known kind and side, and `bare` from one nobody has classified. */
  const night = (bare: number) => {
    const known = [RU, UA, FREE].map((s) => post(s.id, 0));
    const again = [RU, UA, FREE].map((s) => post(s.id, 1));
    const others = Array.from({ length: bare }, () => post("n1", 0));
    const [ru, ua, free] = known;
    return run(
      [...known, ...again, ...others],
      [
        system("x", [range(says(ru!, 1000), says(ua!, 300), says(free!, 320))], { origin: "RU" }),
        system("y", [range(...again.map((p) => says(p, 50)))]),
        system("z", [range(...others.map((p) => says(p, 50)))]),
      ],
      [RU, UA, FREE, ...BARE],
    );
  };

  it("wait for 60 % of the claims, and say how far they have come", () => {
    const { known, sides, official, promised } = night(5);
    expect(known).toEqual({ claims: 11, known: 6, need: 0.6 });
    expect([sides, official]).toEqual([undefined, undefined]);
    expect(promised).toContain("sides");
  });

  it("come by themselves when it is reached, and are promised no longer", () => {
    const { known, sides, official, promised } = night(4);
    expect(known).toEqual({ claims: 10, known: 6, need: 0.6 });
    expect(promised).not.toContain("sides");
    expect(sides).toMatchObject({ over: 1, figures: 2 });
    expect(sides!.rows[0]).toMatchObject({
      id: "x",
      one: { value: "1000 km", by: ["ru"] },
      other: { value: "300 km", by: ["ua"] },
      far: true,
    });
    expect(official).toMatchObject({ over: 1, figures: 2 });
    expect(official!.rows[0]).toMatchObject({ one: { by: ["ru"] }, other: { by: ["free"] } });
  });

  it("are not there for a catalogue without a claim", () => {
    expect(run([], [], []).promised).toContain("sides");
  });
});
