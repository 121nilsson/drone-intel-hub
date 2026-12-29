import { afterEach, describe, expect, it, vi } from "vitest";
import { componentKey } from "@/entities/drone/component-key";
import { catalogueView } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import {
  dealNodeId,
  organisationNodeId,
  partNodeId,
  systemNodeId,
} from "@/entities/link-graph/address";
import { buildLinkGraph } from "@/entities/link-graph/build";
import { GRAPH_FIELDS, linkGraphIfBuilt, linkGraphOf } from "@/entities/link-graph/cached";
import { quoteIn } from "@/entities/link-graph/quote";
import { findNodes, startingPoints } from "@/entities/link-graph/search";
import { nodeFor } from "@/entities/link-graph/types";
import type { Procurement } from "@/entities/procurement/types";
import { shortNames } from "@/features/links/graph-labels";
import { boxOf, place, type Places } from "@/features/links/layout";
import { parseLinksSearch, withFocus, withGroup, withOpen } from "@/features/links/links-state";
import { WORLD_EXTENT, clampView, fitView, minK, readableView } from "@/shared/ui/map/projection";
import { deal, drone, part } from "./link-graph-fixtures";

const graph = (drones: Drone[], deals: Procurement[] = []) =>
  buildLinkGraph(catalogueView(drones), deals);

describe("links: the names in the drawing", () => {
  it("cuts a long name at its end, and in its middle where two would read the same", () => {
    const names = ["Shahed Aviation Industries", "Shahed Aviation Industries Group", "HESA"];
    const cut = shortNames([...names, "Alabuga Special Economic Zone"], 20);
    expect(cut).toEqual([
      "Shahed Avi…ndustries",
      "Shahed Avi…ies Group",
      "HESA",
      "Alabuga Special Eco…",
    ]);
    expect(new Set(cut).size).toBe(4);
    // The same name twice is the same name: its middle would tell nobody anything.
    expect(shortNames([names[1]!, names[1]!], 20)).toEqual(Array(2).fill("Shahed Aviation Ind…"));
  });
});

describe("links: the address", () => {
  it("drops what it does not know and keeps the rest", () => {
    expect(
      parseLinksSearch({
        focus: "system:a",
        open: ["part:x", "part:x", 7],
        types: ["deal", "country"],
        quoted: "true",
        view: "globe",
      }),
    ).toEqual({ focus: "system:a", open: ["part:x"], types: ["deal"], quoted: true });
    expect(parseLinksSearch({ open: ["part:x"], quoted: "no" })).toEqual({});
  });

  it("forgets what was opened around the old object, and keeps the reader's filters", () => {
    const url = { focus: "a", open: ["b"], types: ["deal" as const], quoted: true as const };
    expect(withFocus(url, "c")).toEqual({ focus: "c", types: ["deal"], quoted: true });
  });

  it("opens and closes one node, and names no filter when every type is shown", () => {
    const opened = withOpen(withOpen({ focus: "a" }, "b", true), "c", true);
    expect(opened.open).toEqual(["b", "c"]);
    expect(withOpen(opened, "b", false).open).toEqual(["c"]);
    // Past what an address holds, the first opened goes and the one just opened stays.
    const many = { focus: "a", open: Array.from({ length: 40 }, (_, i) => `n${i}`) };
    expect(withOpen(many, "last", true).open).toEqual([...many.open.slice(1), "last"]);
    const noDeals = withGroup({ focus: "a" }, "deal");
    expect(noDeals.types).toEqual(["system", "part", "organisation"]);
    expect(withGroup(noDeals, "deal")).toEqual({ focus: "a" });
    expect(withGroup({ focus: "a", types: ["deal"] }, "deal")).toEqual({ focus: "a" });
  });

  it("leads to the object shown from a merged entry, any record of a deal and a part's key", () => {
    const g = graph(
      [
        drone("old", { name: "Kite Two", mergedInto: "Kite" }),
        drone("Kite", {
          manufacturer: "Alpha",
          components: [part({ part: "Seeker", model: "X100", evidence: "Kite has an X100" })],
        }),
      ],
      [
        deal("d1", { company: "Alpha", systemIds: ["Kite"], notes: "Deal: Alpha sold Kite" }),
        deal("d2", { company: "Alpha", systemIds: ["Kite"], notes: "Deal: Alpha sold Kite" }),
      ],
    );
    expect(nodeFor(g, systemNodeId("old"))?.label).toBe("Kite");
    expect(nodeFor(g, dealNodeId("d1"))?.id).toBe(nodeFor(g, dealNodeId("d2"))?.id);
    expect(nodeFor(g, partNodeId(componentKey({ part: "Seeker", model: "X100" })))?.type).toBe(
      "part",
    );
    expect(nodeFor(g, organisationNodeId("ALPHA")!)?.label).toBe("Alpha");
    expect(organisationNodeId("Unknown")).toBeUndefined();
    expect(nodeFor(g, "system:nothing")).toBeUndefined();
  });
});

describe("links: search", () => {
  const g = graph(
    [
      drone("lancet", { name: "Lancet", aliases: ["Ланцет"], manufacturer: "Zala" }),
      drone("lancet-3", { name: "Lancet-3", manufacturer: "Zala" }),
      drone("izd", { name: "Item 52", aliases: ["Lancet"], manufacturer: "Zala" }),
    ],
    [deal("d1", { company: "Zala", product: "Lancet", notes: "Deal: Zala" })],
  );

  it("puts the name itself first, then an alias, then what starts with it, deals last", () => {
    expect(findNodes(g, " LANCET ").map((n) => n.type + " " + n.label)).toEqual([
      "system Lancet",
      "system Item 52",
      "system Lancet-3",
      "deal $10 million · Lancet",
    ]);
  });

  it("finds a name in another script, and nothing for a blank or an unknown one", () => {
    expect(findNodes(g, "ланцет")[0]?.label).toBe("Lancet");
    expect(findNodes(g, "  ")).toEqual([]);
    expect(findNodes(g, "qwertyuiop")).toEqual([]);
  });

  it("offers the best connected organisations to start from", () => {
    expect(startingPoints(g).map((n) => n.label)).toEqual(["Zala"]);
  });
});

describe("links: the graph is kept while nothing it is made of changes", () => {
  afterEach(() => vi.restoreAllMocks());

  it("compares every field of an entry the build reads", () => {
    const read = new Set<string>();
    const watched = (d: Drone) =>
      new Proxy(d, {
        get(target, key, self) {
          if (typeof key === "string") read.add(key);
          return Reflect.get(target, key, self) as unknown;
        },
      });
    const full = (id: string, over: Partial<Drone>) =>
      watched(
        drone(id, {
          cyrillic: "Кайт",
          manufacturer: "Alpha",
          organizationLinks: [{ name: "Beta", role: "producer" }] as never,
          components: [part({ part: "Seeker", model: "X100", manufacturer: "Alpha" })],
          relations: [{ kind: "carried_by", to: "Host" }] as never,
          ...over,
        }),
      );
    const drones = [
      full("Kite", { variantOfId: "Host", counterpartIds: ["Host"] }),
      full("Host", { variantIds: ["Kite"] }),
    ];
    buildLinkGraph(drones, [
      deal("d1", { company: "Alpha", systemIds: ["Kite"], systemNames: ["Host"] }),
    ]);
    // What it is held to was in fact read here, or the test would say nothing.
    expect(GRAPH_FIELDS.filter((k) => !read.has(k))).toEqual([]);
    expect([...read].filter((k) => !(GRAPH_FIELDS as readonly string[]).includes(k))).toEqual([]);
  });

  it("stays the same object for equal lists, and is built anew when a field it reads changes", () => {
    const list = () => [drone("Kite", { manufacturer: "Alpha" }), drone("Host")];
    const drones = list();
    const deals: Procurement[] = [];
    const first = linkGraphOf(drones, deals)(1e6)!;
    expect(linkGraphIfBuilt(drones, deals)).toBe(first);
    const reread = list().map((d) => ({ ...d, summary: "changed", updatedAt: "later" }));
    expect(linkGraphOf(reread, [])(1e6)).toBe(first);
    const other = list().map((d) => ({ ...d, manufacturer: "Beta" }));
    const next = linkGraphOf(other, [])(1e6)!;
    expect(next).not.toBe(first);
    expect(next.nodes.has("org:beta")).toBe(true);
  });

  it("gives the same graph built in slices as in one go", () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 1));
    const drones = ["a", "b", "c", "d"].map((id) => drone(id, { manufacturer: "Gamma" }));
    const step = linkGraphOf(drones, []);
    let calls = 0;
    let built;
    while (!built) {
      built = step(2);
      calls++;
    }
    expect(calls).toBeGreaterThan(3);
    const whole = buildLinkGraph(drones, []);
    expect([...built.nodes]).toEqual([...whole.nodes]);
    expect(built.edges).toEqual(whole.edges);
  });
});

describe("links: where the nodes stand", () => {
  const nodesOf = (ids: string[]) =>
    ids.map((id) => ({ id, type: "system" as const, label: id, aliases: [] }));
  const star = Array.from({ length: 24 }, (_, i) => `n${i}`);
  const nodes = nodesOf(["hub", ...star]);
  const lines = star.map((to) => ({ from: "hub", to }));

  it.each(["network", "lanes"] as const)("is the same twice and covers no name: %s", (kind) => {
    const a = place(kind, new Map(), nodes, lines);
    expect([...place(kind, new Map(), nodes, lines)]).toEqual([...a]);
    const at = [...a.values()];
    for (let i = 0; i < at.length; i++)
      for (let j = i + 1; j < at.length; j++)
        expect(
          Math.abs(at[i]![0] - at[j]![0]) > 60 || Math.abs(at[i]![1] - at[j]![1]) > 25,
          `${i} and ${j}`,
        ).toBe(true);
  });

  it("moves nothing that stands when more comes, and keeps the place of what is filtered out", () => {
    const first = place("network", new Map(), nodes, lines);
    const more = nodesOf(["hub", ...star, "x1", "x2", "x3"]);
    const lines2 = [...lines, ...["x1", "x2", "x3"].map((to) => ({ from: "n3", to }))];
    const second = place("network", first, more, lines2);
    for (const [id, at] of first) expect(second.get(id), id).toEqual(at);
    const few: Places = place("network", second, nodesOf(["hub", "n1"]), lines.slice(1, 2));
    for (const [id, at] of second) expect(few.get(id), id).toEqual(at);
  });

  it("gives a drawing of one node a frame with some room", () => {
    const one = place("network", new Map(), nodesOf(["hub"]), []);
    const [x0, y0, x1, y1] = boxOf("network", one, ["hub"]);
    expect(x1 - x0).toBeGreaterThan(0);
    expect(y1 - y0).toBeGreaterThan(0);
  });
});

describe("links: what a drawing opens on", () => {
  const size = { w: 400, h: 300 };
  const extent = { box: [0, 0, 2000, 200] as const, minK: () => 0.1, maxK: 3, covers: false };

  it("leaves a drawing alone that is large enough", () => {
    const v = { k: 1, x: 3, y: 4 };
    expect(readableView(v, { k: 0.8, at: [0, 0] }, size, extent as never)).toBe(v);
  });

  it("shows the part around a spot at a zoom that can be read, inside the drawing", () => {
    const v = readableView(
      { k: 0.2, x: 0, y: 0 },
      { k: 0.8, at: [1000, 100] },
      size,
      extent as never,
    );
    expect(v.k).toBe(0.8);
    expect(v.x).toBeCloseTo(200 - 1000 * 0.8);
    const edge = readableView(
      { k: 0.2, x: 0, y: 0 },
      { k: 0.8, at: [0, 100] },
      size,
      extent as never,
    );
    expect(edge.x).toBeCloseTo(0);
  });
});

describe("links: whether a post holds a quote", () => {
  const post = "Kyiv, Monday. The order is worth $5.6 billion. Initially, in 2024, COMLOG won it.";
  it("tells a whole quote from a joined one and from one that is not there", () => {
    expect(quoteIn(post, "the order is worth  $5.6 billion")).toBe("whole");
    expect(quoteIn(post, "The order is worth $5.6 bly, in 2024, COMLOG won it.")).toBe("pieces");
    expect(quoteIn(post, "The order was cancelled by the ministry")).toBe("missing");
    expect(quoteIn("", "The order")).toBe("missing");
  });
});
