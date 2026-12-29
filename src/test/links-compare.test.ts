import { describe, expect, it } from "vitest";
import { catalogueView } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import { buildLinkGraph } from "@/entities/link-graph/build";
import { common } from "@/entities/link-graph/common";
import { findings } from "@/entities/link-graph/findings";
import { MAX_STEPS, pathsBetween, type LinkPath } from "@/entities/link-graph/path";
import type { LinkGraph } from "@/entities/link-graph/types";
import type { Procurement } from "@/entities/procurement/types";
import { compareView, sideOf, wayOf } from "@/features/links/compare-view";
import { deal, drone, part } from "./link-graph-fixtures";

const graph = (drones: Drone[], deals: Procurement[] = []) =>
  buildLinkGraph(catalogueView(drones), deals);
const kometa = (name: string, evidence?: string) =>
  part({ part: "Antenna", model: name, ...(evidence ? { evidence, sourceId: evidence } : {}) });
const shared = (g: LinkGraph, a: string, b: string, filter = {}) =>
  common(g, a, b, filter).shared.map((s) => `${s.node.type} ${s.node.label}`);
const walk = (p: LinkPath | undefined) => p?.nodes.map((n) => n.label).join(" > ");

describe("what two things have in common", () => {
  const drones = [
    drone("Geran", {
      manufacturer: "Alpha",
      components: [kometa("Kometa-M"), kometa("X100"), kometa("Q700")],
    }),
    drone("Kinzhal", {
      manufacturer: "Beta",
      components: [kometa("Kometa M12"), kometa("X100")],
    }),
    drone("Lancet", { manufacturer: "Beta", components: [kometa("Q700"), kometa("Kometa-M")] }),
    ...["One", "Two", "Three"].map((id) => drone(id, { manufacturer: "Beta" })),
  ];
  const g = graph(drones);

  it("lists the shared part, then the shared family, and what only one side has", () => {
    const c = common(g, "system:Geran", "system:Kinzhal");
    expect(c.shared.map((s) => s.node.label)).toEqual(["Antenna (X100)", "Kometa"]);
    expect(c.shared[1]!.a.map((e) => g.nodes.get(e.to)!.label)).toEqual(["Antenna (Kometa-M)"]);
    expect(c.shared[1]!.b.map((e) => g.nodes.get(e.to)!.label)).toEqual(["Antenna (Kometa M12)"]);
    expect(c.onlyA.map((n) => n.label)).toContain("Alpha");
    expect(c.onlyB.map((n) => n.label)).toContain("Beta");
    expect(c.onlyA.map((n) => n.label)).not.toContain("Antenna (X100)");
  });

  it("does not list the family of a part both carry", () => {
    expect(shared(g, "system:Geran", "system:Lancet")).toEqual([
      "part Antenna (Q700)",
      "part Antenna (Kometa-M)",
    ]);
  });

  it("puts what fewer have first, and gives the same answer from either side", () => {
    const both = graph(
      [
        drone("a", { name: "Kestrel", manufacturer: "Common", counterpartIds: ["c"] }),
        drone("b", { name: "Osprey", manufacturer: "Common", counterpartIds: ["c"] }),
        drone("c"),
        ...["d", "e", "f"].map((id) => drone(id, { manufacturer: "Common" })),
      ],
      [
        deal("d1", {
          systemIds: ["a", "b"],
          notes: "Contract: Kestrel and Osprey for $10 million",
        }),
      ],
    );
    const there = shared(both, "system:a", "system:b");
    expect(there).toEqual(["system c", "organisation Common", expect.stringMatching(/^deal/)]);
    expect(shared(both, "system:b", "system:a")).toEqual(there);
  });

  it("keeps to the filters, and never lists either of the two as shared", () => {
    const only = { types: new Set(["organisation" as const]) };
    expect(shared(g, "system:Kinzhal", "system:Lancet", only)).toEqual(["organisation Beta"]);
    expect(shared(g, "system:Geran", "system:Kinzhal", { quotedOnly: true })).toEqual([]);
    const c = common(graph([drone("a", { variantOfId: "b" }), drone("b")]), "system:a", "system:b");
    expect(c.direct).toHaveLength(1);
    expect([c.shared, c.onlyA, c.onlyB]).toEqual([[], [], []]);
  });
});

describe("the ways between two things", () => {
  it("goes up to a maker and down again, each link with its own direction", () => {
    const g = graph([drone("a", { manufacturer: "Alpha" }), drone("b", { manufacturer: "Alpha" })]);
    const [best] = pathsBetween(g, "system:a", "system:b");
    expect(walk(best)).toBe("a > Alpha > b");
    expect(best!.edges.map((e) => `${e.from} ${e.to}`)).toEqual([
      "system:a org:alpha",
      "system:b org:alpha",
    ]);
  });

  it("goes round a maker of many, though the way through it has fewer steps", () => {
    const many = Array.from({ length: 80 }, (_, i) => drone(`m${i}`, { manufacturer: "Giant" }));
    const g = graph([
      drone("a", { manufacturer: "Giant", variantOfId: "c" }),
      drone("b", { manufacturer: "Giant", variantOfId: "d" }),
      drone("c", { counterpartIds: ["d"] }),
      drone("d"),
      ...many,
    ]);
    expect(pathsBetween(g, "system:a", "system:b").map(walk)).toEqual([
      "a > c > d > b",
      "a > Giant > b",
    ]);
  });

  it("goes by what a quote bears out before what is only recorded", () => {
    const g = graph(
      ["a", "b"].map((id) => drone(id, { name: `Kestrel ${id}`, manufacturer: "Maker" })),
      [
        deal("d", {
          company: "",
          customer: "",
          systemIds: ["a", "b"],
          notes: "Kestrel a, Kestrel b",
        }),
      ],
    );
    const [first, second] = pathsBetween(g, "system:a", "system:b");
    expect(first!.edges.map((e) => e.basis)).toEqual(["quoted", "quoted"]);
    expect(second!.edges.map((e) => e.basis)).toEqual(["recorded", "recorded"]);
  });

  it("does not go through what already connects the two, and so finds a way beside it", () => {
    const models = ["X100", "Q700", "Z300"];
    const g = graph([
      drone("a", { components: models.map((m) => kometa(m)), counterpartIds: ["c"] }),
      drone("b", { components: models.map((m) => kometa(m)) }),
      drone("c", { counterpartIds: ["d"] }),
      drone("d", { counterpartIds: ["b"] }),
    ]);
    const ends = ["system:a", "system:b"] as const;
    expect(pathsBetween(g, ...ends, {}, common(g, ...ends)).map(walk)).toEqual(["a > c > d > b"]);
  });

  it("goes through a family that is drawn as one node", () => {
    const g = graph([
      drone("a", { components: [kometa("Kometa-M")] }),
      drone("b", { components: [kometa("Kometa M12")] }),
    ]);
    expect(pathsBetween(g, "system:a", "system:b").map(walk)).toEqual([
      "a > Antenna (Kometa-M) > Kometa > Antenna (Kometa M12) > b",
    ]);
  });

  it("gives ways that share nothing on the way, and no more than three", () => {
    const models = ["X100", "Q700", "Z300", "Y400"];
    const g = graph(
      ["a", "b"].map((id) => drone(id, { components: models.map((m) => kometa(m)) })),
    );
    const paths = pathsBetween(g, "system:a", "system:b");
    expect(paths).toHaveLength(3);
    const between = paths.flatMap((p) => p.nodes.slice(1, -1).map((n) => n.id));
    expect(new Set(between).size).toBe(between.length);
  });

  it("finds none beyond the limit, and none where a filter closes the way", () => {
    const chain = (n: number) =>
      graph(
        Array.from({ length: n + 1 }, (_, i) =>
          drone(`s${i}`, i ? { variantOfId: `s${i - 1}` } : {}),
        ),
      );
    const last = (n: number) => pathsBetween(chain(n), "system:s0", `system:s${n}`);
    expect(last(MAX_STEPS)).toHaveLength(1);
    expect(last(MAX_STEPS + 1)).toEqual([]);
    const g = graph([drone("a", { manufacturer: "Alpha" }), drone("b", { manufacturer: "Alpha" })]);
    const ends = ["system:a", "system:b"] as const;
    expect(pathsBetween(g, ...ends, { types: new Set(["part"]) })).toEqual([]);
    expect(pathsBetween(g, ...ends, { quotedOnly: true })).toEqual([]);
    expect(pathsBetween(g, "system:a", "system:a")).toEqual([]);
  });

  it("is the same from either end", () => {
    const g = graph([
      drone("a", { manufacturer: "Alpha", components: [kometa("X100")] }),
      drone("b", { manufacturer: "Alpha", components: [kometa("Q700")] }),
      drone("c", { components: [kometa("X100"), kometa("Q700")] }),
    ]);
    const there = pathsBetween(g, "system:a", "system:b").map(walk);
    const back = pathsBetween(g, "system:b", "system:a").map((p) =>
      p.nodes
        .map((n) => n.label)
        .reverse()
        .join(" > "),
    );
    expect(back).toEqual(there);
  });
});

describe("the drawing of a comparison", () => {
  const viewOf = (g: LinkGraph, a: string, b: string) =>
    compareView(
      g.nodes.get(a)!,
      g.nodes.get(b)!,
      common(g, a, b),
      pathsBetween(g, a, b, {}, common(g, a, b)),
    );

  it("draws a way from part to part of one family as one stop", () => {
    const g = graph([
      drone("a", { components: [kometa("Kometa-M")] }),
      drone("b", { components: [kometa("Kometa M12")] }),
    ]);
    const [path] = pathsBetween(g, "system:a", "system:b");
    const way = wayOf(path!);
    expect(way.nodes.map((n) => n.label)).toEqual(["a", "Kometa", "b"]);
    expect(way.edges.map((e) => [e.from, e.basis])).toEqual([
      ["system:a", "grouped"],
      ["system:b", "grouped"],
    ]);
    // The family is something they share, so it is not listed as a way too.
    expect(viewOf(g, "system:a", "system:b").ways).toEqual([]);
  });

  it("says what each side has to do with a family they share", () => {
    const g = graph([
      drone("a", { components: [{ ...kometa("Kometa-M"), manufacturer: "Alpha" }] }),
      drone("b", { components: [{ ...kometa("Kometa M12"), manufacturer: "Beta" }] }),
    ]);
    const [s] = common(g, "org:alpha", "org:beta").shared;
    expect(sideOf(s!, "org:alpha", "a")).toMatchObject([
      { from: "family:kometa", to: "org:alpha", kind: "part_made_by", basis: "grouped" },
    ]);
    // Two parts of one family are linked to it themselves.
    const parts = [...g.nodes.values()].filter((n) => n.type === "part").map((n) => n.id);
    const [own] = common(g, parts[0]!, parts[1]!).shared;
    expect(sideOf(own!, parts[0]!, "a").map((e) => e.kind)).toEqual(["in_part_family"]);
  });

  it("gives every node a place of its own, and has both ends of every line", () => {
    const g = graph([
      drone("a", { manufacturer: "Alpha", counterpartIds: ["b", "c"] }),
      drone("b", { manufacturer: "Alpha" }),
      drone("c", { counterpartIds: ["d"] }),
      drone("d", { counterpartIds: ["b"] }),
    ]);
    const v = viewOf(g, "system:a", "system:b");
    expect(v.ways.map((w) => w.edges.length)).toEqual([3]);
    expect(new Set([...v.places.values()].map(String)).size).toBe(v.nodes.length);
    for (const e of v.edges) expect(v.places.has(e.from) && v.places.has(e.to)).toBe(true);
    // A longer way round is not listed beside something nearer.
    const far = graph([
      drone("a", { manufacturer: "Alpha", counterpartIds: ["c"] }),
      drone("b", { manufacturer: "Alpha" }),
      drone("c", { counterpartIds: ["d"] }),
      drone("d", { counterpartIds: ["e"] }),
      drone("e", { counterpartIds: ["b"] }),
    ]);
    expect(viewOf(far, "system:a", "system:b").ways).toEqual([]);
    // The two are linked directly, so nothing stands on the line between them.
    const between = [...v.places].filter(([id]) => id !== "system:a" && id !== "system:b");
    expect(between.every(([, [, y]]) => y !== 0)).toBe(true);
  });
});

describe("what is worth a look", () => {
  const x100 = [kometa("X100")];
  const names = (drones: Drone[]) =>
    findings(graph(drones)).map(
      (f) => `${f.node.label}: ${f.systems.map((s) => s.node.label).join(", ")}`,
    );

  it("is an uncommon part in systems of known and different makers", () => {
    const got = findings(
      graph([
        drone("Kestrel", { manufacturer: "Alpha", components: x100 }),
        drone("Osprey", { manufacturer: "Beta", components: x100 }),
      ]),
    );
    expect(got).toHaveLength(1);
    expect(got[0]!.systems.map((s) => s.makers.map((m) => m.label))).toEqual([["Alpha"], ["Beta"]]);
  });

  it.each<[string, Partial<Drone>, Partial<Drone>]>([
    ["one maker is not stated", { manufacturer: "Alpha" }, {}],
    ["one maker is unknown", { manufacturer: "Alpha" }, { manufacturer: "Unknown" }],
    ["they have a maker in common", { manufacturer: "Alpha" }, { manufacturer: "ALPHA" }],
    [
      "one maker is the other in another alphabet",
      { manufacturer: "Kalashnikov" },
      { manufacturer: "Калашников" },
    ],
    [
      "one maker may be a part of the other",
      { manufacturer: "Lockheed" },
      { manufacturer: "Lockheed Martin Corp." },
    ],
    [
      "one of them has the part's name in several words",
      { manufacturer: "Alpha", aliases: ["X-100"] },
      { manufacturer: "Beta" },
    ],
    [
      "one is a variant of the other",
      { manufacturer: "Alpha", variantOfId: "Osprey" },
      { manufacturer: "Beta" },
    ],
    [
      "they go by one name",
      { manufacturer: "Alpha", aliases: ["Osprey-2"] },
      { manufacturer: "Beta" },
    ],
    [
      "one of them is named as the part",
      { manufacturer: "Alpha", aliases: ["X100"] },
      { manufacturer: "Beta" },
    ],
  ])("says nothing where %s", (_why, a, b) => {
    const drones = [drone("Kestrel", { ...a }), drone("Osprey", { ...b })];
    expect(names(drones.map((d) => ({ ...d, components: x100 })))).toEqual([]);
  });

  it("says nothing of a family through a relation that goes by a third system", () => {
    expect(
      names([
        drone("Kestrel", { manufacturer: "Alpha", variantOfId: "Root", components: x100 }),
        drone("Osprey", { manufacturer: "Beta", variantOfId: "Root", components: x100 }),
        drone("Root"),
      ]),
    ).toEqual([]);
  });

  it("does not count a system that is the part itself", () => {
    expect(
      names([
        drone("Kometa", { manufacturer: "Gamma", components: [kometa("Kometa M8")] }),
        drone("Osprey", { manufacturer: "Beta", components: [kometa("Kometa M8")] }),
      ]),
    ).toEqual([]);
  });

  it("takes parts found together as one finding, and leaves out what many carry", () => {
    const two = [kometa("X100"), kometa("Q700")];
    const got = findings(
      graph([
        drone("Kestrel", { manufacturer: "Alpha", components: two }),
        drone("Osprey", { manufacturer: "Beta", components: two }),
      ]),
    );
    expect(got).toHaveLength(1);
    expect(got[0]!.also.map((o) => o.systems.length)).toEqual([2]);
    // One that is in some of them only is said to be in those.
    const some = findings(
      graph([
        drone("Kestrel", { manufacturer: "Alpha", components: two }),
        drone("Osprey", { manufacturer: "Beta", components: two }),
        drone("Tern", { manufacturer: "Gamma", components: [kometa("X100")] }),
      ]),
    );
    expect(some.map((f) => f.node.label)).toEqual(["Antenna (X100)"]);
    expect(some[0]!.also.map((o) => o.systems.map((s) => s.label))).toEqual([
      ["Kestrel", "Osprey"],
    ]);
    const words =
      "Ash Birch Cedar Elm Fir Gum Hazel Ivy Juniper Larch Maple Nutmeg Oak Pine Rowan Yew";
    expect(
      names(
        words.split(" ").map((w) => drone(w, { manufacturer: `${w} Works`, components: x100 })),
      ),
    ).toEqual([]);
  });
});
