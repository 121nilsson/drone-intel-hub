import { describe, expect, it } from "vitest";
import type { Candidate, Drone, SpecClaim } from "@/entities/drone/types";
import { gradeProbe } from "@/shared/infra/evaluation/probe-grade";
import {
  analystRejected,
  externalFixtureId,
  isDroneClass,
  matchItem,
  nameIndex,
  parseWikidataEntity,
  planFixtures,
  stillStated,
  unknownClasses,
  type WikidataItem,
} from "@/shared/infra/evaluation/external-answers";
import { wd } from "./external-answers-fixtures";

const claim = (over: Partial<SpecClaim> = {}): SpecClaim => ({
  value: 130,
  raw: "130 km/h",
  normalized: { raw: "130 km/h", canonicalValue: 130, canonicalUnit: "km/h", confidence: 1 },
  source: "Outlet",
  sourceId: "post-1",
  evidence: "a top speed of 130 km/h",
  date: "2026-11-01",
  ...over,
});

const drone = (over: Partial<Drone> = {}, claims: SpecClaim[] = [claim()]): Drone =>
  ({
    id: "tb2-0001",
    name: "Bayraktar TB2",
    aliases: [],
    manufacturer: "Baykar",
    domain: "Air",
    origin: "TR",
    operators: [],
    propulsion: "",
    summary: "",
    specs: [
      {
        key: "max_speed",
        label: "Max speed",
        semantic: "speed.max",
        canonicalUnit: "km/h",
        discoveredBy: "ai",
        claims,
      },
    ],
    ...over,
  }) as Drone;

const tb2 = (over: Parameters<typeof wd.entity>[2] = {}) =>
  parseWikidataEntity(
    wd.entity("Q17501733", "Bayraktar TB2", {
      aliases: ["TB2"],
      p279: ["Q1195578"],
      p176: ["Q6023024"],
      figures: { P2052: [wd.qty(70, "Q128822")] },
      ...over,
    }),
  )!;

const TEXT = "The Bayraktar TB2 reached a top speed of 130 km/h in the trial.";
const catalogue = (...ds: Drone[]) => new Map(ds.map((d) => [d.id, d]));

describe("reading a Wikidata item", () => {
  it("keeps names, classes, makers and a single figure in a known unit", () => {
    const item = tb2();
    expect(item.names).toEqual(["Bayraktar TB2", "TB2"]);
    expect(item.classes).toEqual(["Q1195578"]);
    expect(item.manufacturers).toEqual(["Q6023024"]);
    expect(item.figures).toEqual([
      { property: "P2052", amount: 70, unit: "kn", referenced: false },
    ]);
  });

  it("leaves out two different values, a qualified statement and a unit it does not convert", () => {
    const item = tb2({
      figures: {
        P2254: [wd.qty(24000, "Q3710"), wd.qty(18000, "Q3710")],
        P2050: [wd.qty(12, "Q11573", { qualifiers: { P518: [{}] } })],
        P2043: [wd.qty(6.5, "Q999")],
      },
    });
    expect(item.figures).toEqual([]);
    expect(item.skipped).toEqual([
      { property: "P2254", why: "2 values" },
      { property: "P2050", why: "qualified" },
      { property: "P2043", why: "unit Q999" },
    ]);
  });

  it("reads the preferred statement over the normal ones, and never a deprecated one", () => {
    const item = tb2({
      figures: {
        P2052: [
          wd.qty(70, "Q128822", { rank: "preferred" }),
          wd.qty(90, "Q128822"),
          wd.qty(500, "Q128822", { rank: "deprecated" }),
        ],
      },
    });
    expect(item.figures.map((f) => f.amount)).toEqual([70]);
  });

  it("is undefined for a missing item", () => {
    expect(parseWikidataEntity({ id: "Q1", missing: "" })).toBeUndefined();
  });
});

describe("the drone class", () => {
  it("is found directly, through superclasses, and not through classes it has not read", () => {
    expect(isDroneClass(["Q484000"], new Map())).toBe(true);
    const parents = new Map([["Q2867416", ["Q15832656"]]]);
    expect(isDroneClass(["Q15056995", "Q2867416"], parents)).toBe(true);
    expect(isDroneClass(["Q15056995"], new Map())).toBe(false);
    expect(unknownClasses(["Q15056995", "Q2867416"], new Map())).toEqual(["Q15056995", "Q2867416"]);
    expect(unknownClasses(["Q484000"], new Map())).toEqual([]);
  });
});

describe("matching an item to one catalogue entry", () => {
  const d = drone();
  it("matches on a shared name with agreeing makers", () => {
    const m = matchItem(tb2(), catalogue(d), nameIndex([d]), ["Baykar Technologies"], true);
    expect(m).toMatchObject({ matched: true, drone: { id: d.id } });
  });

  it("does not match outside the drone classes, on a short name, or when the makers differ", () => {
    const idx = nameIndex([d]);
    expect(matchItem(tb2(), catalogue(d), idx, ["Baykar"], false).matched).toBe(false);
    const short = drone({ name: "TB2" });
    // The item's alias "TB2" is the entry's name, but three characters tie nothing.
    expect(matchItem(tb2(), catalogue(short), nameIndex([short]), [], true).matched).toBe(false);
    expect(matchItem(tb2(), catalogue(d), idx, ["Turkish Aerospace"], true)).toMatchObject({
      matched: false,
      why: expect.stringContaining("manufacturer differs"),
    });
  });

  it("matches when only one side names a maker", () => {
    const { manufacturer: _maker, ...rest } = drone();
    const noMaker = rest as Drone;
    expect(
      matchItem(tb2(), catalogue(noMaker), nameIndex([noMaker]), ["Baykar"], true).matched,
    ).toBe(true);
    expect(matchItem(tb2(), catalogue(d), nameIndex([d]), [], true).matched).toBe(true);
  });

  it("does not match when its names are two entries'", () => {
    const other = drone({
      id: "tb2-copy-0002",
      name: "TB-2 Bayraktar",
      aliases: ["Bayraktar TB2"],
    });
    const m = matchItem(tb2(), catalogue(d, other), nameIndex([d, other]), [], true);
    expect(m).toMatchObject({
      matched: false,
      why: expect.stringContaining("2 catalogue entries"),
    });
  });
});

describe("planning known answers", () => {
  const keys = (d: Drone, item: WikidataItem) => {
    const m = matchItem(item, catalogue(d), nameIndex([d]), [], true);
    if (!m.matched) throw new Error(m.why);
    return m.keys;
  };

  it("gives Wikidata's value in the catalogue's unit, the shared name and the post's text", () => {
    const d = drone();
    const item = tb2();
    const [fx, ...rest] = planFixtures(item, d, keys(d, item), new Map([["post-1", TEXT]]));
    expect(rest).toEqual([]);
    expect(fx!.text).toBe(TEXT);
    expect(fx!.expectNames).toEqual(["Bayraktar TB2"]);
    expect(fx!.expect).toEqual([{ semantic: "speed.max", value: 129.64, unit: "km/h" }]);
    expect(fx!.external).toMatchObject({ item: "Q17501733", postId: "post-1", droneId: d.id });
    expect(fx!.id).toBe(externalFixtureId("Q17501733", "post-1", fx!.external.entries));
  });

  it("leaves out a post whose text lacks the quote or the name, and a figure that differs", () => {
    const d = drone();
    const item = tb2();
    const k = keys(d, item);
    expect(planFixtures(item, d, k, new Map([["post-1", "Some other text, 130 km/h."]]))).toEqual(
      [],
    );
    expect(
      planFixtures(item, d, k, new Map([["post-1", "A drone reached a top speed of 130 km/h."]])),
    ).toEqual([]);
    const slower = drone({}, [
      claim({
        normalized: { raw: "150 km/h", canonicalValue: 150, canonicalUnit: "km/h", confidence: 1 },
      }),
    ]);
    expect(planFixtures(item, slower, k, new Map([["post-1", TEXT]]))).toEqual([]);
  });

  it("leaves out a claim an analyst rejected, a post to skip, and posts over the limit", () => {
    const item = tb2();
    const rejected = drone({}, [
      claim({ review: { verdict: "rejected" } as NonNullable<SpecClaim["review"]> }),
    ]);
    expect(planFixtures(item, rejected, keys(rejected, item), new Map([["post-1", TEXT]]))).toEqual(
      [],
    );
    const many = drone(
      {},
      ["post-1", "post-2", "post-3", "post-4"].map((p) => claim({ sourceId: p })),
    );
    const texts = new Map(["post-1", "post-2", "post-3", "post-4"].map((p) => [p, TEXT]));
    const k = keys(many, item);
    expect(planFixtures(item, many, k, texts).map((f) => f.external.postId)).toEqual([
      "post-1",
      "post-2",
      "post-3",
    ]);
    expect(
      planFixtures(item, many, k, texts, { skip: new Set(["post-1"]), limit: 1 }).map(
        (f) => f.external.postId,
      ),
    ).toEqual(["post-2"]);
  });
});

describe("one figure per property", () => {
  const spec = (key: string, semantic: string): Drone["specs"][number] => ({
    key,
    label: key,
    semantic,
    canonicalUnit: "kg",
    discoveredBy: "ai",
    claims: [
      claim({
        value: 150,
        raw: "150 kg",
        normalized: { raw: "150 kg", canonicalValue: 150, canonicalUnit: "kg", confidence: 1 },
        evidence: "carries 150 kg",
      }),
    ],
  });
  const POST = new Map([["post-1", "The Bayraktar TB2 carries 150 kg of munitions."]]);
  const plan = (d: Drone) => {
    const item = tb2({ figures: { P4519: [wd.qty(150, "Q11570")] } });
    const m = matchItem(item, catalogue(d), nameIndex([d]), [], true);
    return planFixtures(item, d, m.matched ? m.keys : [], POST);
  };

  it("expects Wikidata's payload once, though two catalogue keys give it", () => {
    const [fx] = plan(
      drone({
        specs: [spec("payload", "payload.capacity"), spec("payload_max", "payload.capacity")],
      }),
    );
    expect(fx!.expect).toEqual([{ semantic: "payload.capacity", value: 150, unit: "kg" }]);
  });

  it("takes the attribute from the property, never from the catalogue's key", () => {
    expect(plan(drone({ specs: [spec("weight", "weight.total")] }))).toEqual([]);
  });
});

describe("an answer in force", () => {
  const d = drone();
  const item = tb2();
  const m = matchItem(item, catalogue(d), nameIndex([d]), [], true);
  const [fx] = planFixtures(item, d, m.matched ? m.keys : [], new Map([["post-1", TEXT]]));

  it("holds while Wikidata states the same figure", () => {
    expect(stillStated(fx!, tb2())).toEqual({ holds: true });
  });

  it("stops holding when the figure changes, splits in two, or the item is gone", () => {
    expect(stillStated(fx!, tb2({ figures: { P2052: [wd.qty(90, "Q128822")] } }))).toMatchObject({
      holds: false,
      why: expect.stringContaining("now 90 kn"),
    });
    expect(
      stillStated(fx!, tb2({ figures: { P2052: [wd.qty(70, "Q128822"), wd.qty(90, "Q128822")] } })),
    ).toMatchObject({ holds: false, why: expect.stringContaining("2 values") });
    expect(stillStated(fx!, undefined)).toMatchObject({ holds: false });
  });

  it("stops holding when an analyst rejects the claim from its post", () => {
    expect(analystRejected(d, fx!)).toBe(false);
    const rejected = drone({}, [
      claim({ review: { verdict: "rejected" } as NonNullable<SpecClaim["review"]> }),
    ]);
    expect(analystRejected(rejected, fx!)).toBe(true);
  });
});

describe("an answer graded by the probes", () => {
  it("passes when the chain reads the post as the catalogue did", () => {
    const d = drone();
    const item = tb2();
    const m = matchItem(item, catalogue(d), nameIndex([d]), [], true);
    const [fx] = planFixtures(item, d, m.matched ? m.keys : [], new Map([["post-1", TEXT]]));
    const read = {
      id: "c1",
      extraction: {
        name: "Bayraktar TB2",
        matchId: d.id,
        aliases: [],
        operators: [],
        specs: [
          { key: "max_speed", label: "Max speed", value: 130, unit: "km/h", evidence: "130 km/h" },
        ],
        rfBands: [],
        confidence: 0.9,
        rationale: "",
      },
    } as unknown as Candidate;
    const checks = gradeProbe(fx!, {
      candidates: [read],
      entryNames: (id) => (id === d.id ? [d.name, ...d.aliases] : []),
    });
    expect(checks.map((c) => [c.kind, c.result])).toEqual([
      ["identity", "ok"],
      ["figure", "ok"],
    ]);
  });

  it("keeps a long web post id out of the answer's id", () => {
    const url = `web:https://example.org/${"a/".repeat(150)}?q=~1`;
    const id = externalFixtureId("Q17501733", url, [
      {
        property: "P2052",
        semantic: "speed.max",
        value: 129.64,
        unit: "km/h",
        amount: 70,
        statedUnit: "kn",
        referenced: false,
      },
    ]);
    expect(id.length).toBeLessThan(80);
    expect(id).not.toContain("example.org");
    expect(id.startsWith("external-wikidata-Q17501733-")).toBe(true);
  });
});
