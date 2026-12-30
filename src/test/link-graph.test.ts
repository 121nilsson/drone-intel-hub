import { describe, expect, it } from "vitest";
import { simHash64 } from "@/entities/dispatch/simhash";
import { catalogueView } from "@/entities/drone/identity-group";
import { resolveRelations } from "@/entities/drone/system-hierarchy";
import type { Drone, SupplyComponent } from "@/entities/drone/types";
import { groupVoices } from "@/entities/drone/verification-sources";
import { organisationNodeId } from "@/entities/link-graph/address";
import { buildLinkGraph } from "@/entities/link-graph/build";
import { KINDS, isWeakKind } from "@/entities/link-graph/kinds";
import { neighbourhood } from "@/entities/link-graph/neighbourhood";
import { onePerPost } from "@/entities/link-graph/quote";
import {
  nodeFor,
  quotedReports,
  type LinkGraph,
  type LinkKind,
  type LinkReport,
} from "@/entities/link-graph/types";
import type { Procurement } from "@/entities/procurement/types";
import { deal, drone, part } from "./link-graph-fixtures";

const graph = (drones: Drone[], deals: Procurement[] = []) =>
  buildLinkGraph(catalogueView(drones), deals);
const links = (g: LinkGraph, kind: LinkKind) => g.edges.filter((e) => e.kind === kind);
const labels = (g: LinkGraph, type: string) =>
  [...g.nodes.values()].filter((n) => n.type === type).map((n) => n.label);

describe("link graph: nodes", () => {
  it("has the systems a reader sees, and is the same whatever order the lists are in", () => {
    const drones = [
      drone("Kestrel", { components: [part({ part: "TJ150", evidence: "Kestrel has a TJ150" })] }),
      drone("Osprey", { components: [part({ part: "TJ150 engine" })], manufacturer: "Alpha" }),
      drone("Merlin", { counterpartIds: ["Osprey"], manufacturer: "Alpha" }),
    ];
    const deals = [
      deal("d1", { systemIds: ["Kestrel"], notes: "Alpha sold Kestrel for $10 million" }),
      deal("d2", { systemIds: ["Merlin"], amount: "$90 million", company: "Alpha" }),
    ];
    const g = graph(drones, deals);
    expect(labels(g, "system").sort()).toEqual(["Kestrel", "Merlin", "Osprey"]);
    const again = graph([...drones].reverse(), [...deals].reverse());
    expect([...again.nodes]).toEqual([...g.nodes]);
    expect(again.edges).toEqual(g.edges);
  });

  it("puts a deal on the system its entry was merged into, and keeps the id it was filed under", () => {
    const g = graph(
      [
        drone("a", { name: "Kestrel", mergedInto: "b" }),
        drone("b", { name: "Kestrel 1", mergedInto: "c" }),
        drone("c", { name: "Kestrel One" }),
      ],
      [deal("d", { systemIds: ["a"], notes: "Kestrel was bought for $10 million" })],
    );
    const [e] = links(g, "deal_for");
    expect(e!.to).toBe("system:c");
    expect(e!.reports[0]!.filedUnder).toBe("a");
    expect(nodeFor(g, "system:a")!.id).toBe("system:c");
  });

  it("has no node for a retired entry, no link to itself and none twice after a merge", () => {
    const g = graph([
      drone("gone", {
        retiredAuto: { at: "2026-12-01T00:00:00.000Z", reason: "r" } as never,
      }),
      drone("a", { mergedInto: "b", variantOfId: "b", counterpartIds: ["x"] }),
      drone("b", { counterpartIds: ["x"] }),
      drone("x", { counterpartIds: ["b"] }),
    ]);
    expect(g.nodes.has("system:gone")).toBe(false);
    expect(g.edges.filter((e) => e.from === e.to)).toEqual([]);
    expect(links(g, "counterpart_to")).toHaveLength(1);
  });

  it("drops a counterpart turned down on the other side", () => {
    const no = [{ kind: "counterpart_to", targetSystemId: "a", status: "rejected" }] as never;
    const g = graph([drone("a", { counterpartIds: ["b"] }), drone("b", { relations: no })]);
    expect(g.edges).toEqual([]);
  });

  it("leads from every record of a deal, and every spelling of a buyer, to its node", () => {
    const notes = "Alpha sold the Kestrel to the US Army for $10 million";
    const g = graph(
      [drone("Kestrel")],
      ["a", "b"].map((id) =>
        deal(id, {
          systemIds: ["Kestrel"],
          company: "Alpha",
          customer: id === "a" ? "US Army" : "U.S. Army",
          notes,
        }),
      ),
    );
    expect(labels(g, "deal")).toHaveLength(1);
    expect(nodeFor(g, "deal:a")!.id).toBe(nodeFor(g, "deal:b")!.id);
    expect(nodeFor(g, "org:us-army")!.id).toBe(nodeFor(g, "org:u-s-army")!.id);
  });

  it("finds a system by a name with no id, its own before another's alias, and never by a shared one", () => {
    const g = graph(
      [
        drone("a", { name: "Kestrel Heavy", aliases: ["Kestrel", "Talon"] }),
        drone("b", { name: "Kestrel" }),
        drone("c", { name: "Osprey", aliases: ["Talon"] }),
      ],
      [
        deal("d", {
          systemNames: ["Kestrel", "Talon"],
          notes: "Kestrel and Talon for $10 million",
        }),
      ],
    );
    expect(links(g, "deal_for").map((e) => e.to)).toEqual(["system:b"]);
  });

  it("does not look up a name that is one of the entry the deal has by its id", () => {
    const g = graph(
      [
        drone("baba-yaga", { name: "Baba Yaga", aliases: ["Vampire"] }),
        drone("vampire", { name: "VAMPIRE" }),
      ],
      [
        deal("d", {
          systemIds: ["baba-yaga"],
          systemNames: ["Vampire"],
          notes: "Vampire drones for $10 million",
        }),
      ],
    );
    expect(links(g, "deal_for").map((e) => e.to)).toEqual(["system:baba-yaga"]);
  });

  it("links the systems resolveRelations links", () => {
    const drones = [
      drone("a", { variantIds: ["b", "c"], counterpartIds: ["d"] }),
      drone("b", { variantOfId: "a" }),
      drone("c", {
        relations: [{ kind: "variant_of", targetSystemId: "a", status: "rejected" }] as never,
      }),
      drone("d"),
    ];
    const g = graph(drones);
    const pairs = new Set(g.edges.map((e) => [e.from.slice(7), e.to.slice(7)].sort().join("-")));
    const expected = new Set(
      drones.flatMap((d) =>
        resolveRelations(d, drones).map((r) => [d.id, r.target.id].sort().join("-")),
      ),
    );
    expect(pairs).toEqual(expected);
  });
});

describe("link graph: what a link rests on", () => {
  const says = (evidence: string, name = "Kestrel", over: Partial<SupplyComponent> = {}) =>
    links(
      graph([
        drone(name, { components: [part({ part: "TJ150", evidence, sourceId: "p", ...over })] }),
      ]),
      "carries",
    )[0]!;

  it("is quoted only when the quote names both ends", () => {
    expect(says("The Kestrel is powered by a TJ150").basis).toBe("quoted");
    const one = says("It is powered by a TJ150");
    expect(one.basis).toBe("recorded");
    expect(one.reports[0]!.names).toEqual({ from: false, to: true });
  });

  it("counts reports per system, never per part", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      part({ part: "TJ150", evidence: `Kestrel, TJ150, ${i}`, sourceId: `p${i}` }),
    );
    const g = graph([
      drone("Kestrel", { components: many }),
      drone("Osprey", {
        components: [part({ part: "TJ150", evidence: "Osprey, TJ150", sourceId: "q" })],
      }),
    ]);
    const n = Object.fromEntries(links(g, "carries").map((e) => [e.from, e.reports.length]));
    expect(n["system:Osprey"]).toBe(1);
  });

  it("does not take a common word for the system spelled the same", () => {
    const g = graph(
      [drone("AHEAD")],
      [deal("d", { systemIds: ["AHEAD"], notes: "Shells for $10 million ahead of winter" })],
    );
    expect(links(g, "deal_for")).toEqual([]);
    expect(g.unnamedDealSystems).toBe(1);
  });

  it("draws no line to a system the deal is not for", () => {
    const g = graph(
      [drone("Reaper"), drone("Kestrel")],
      [
        deal("a", { systemIds: ["Reaper"], notes: "$10 million to design a Reaper replacement" }),
        deal("b", {
          systemIds: ["Kestrel", "Reaper"],
          amount: "$90 million",
          notes: "The army paid $90 million for Kestrel and $4 million for Reaper contracts",
        }),
      ],
    );
    expect(links(g, "deal_for").map((e) => e.to)).toEqual(["system:Kestrel"]);
    expect(g.unnamedDealSystems).toBe(2);
  });

  it("leaves out a sum that is no deal, and gives a budget no supplier", () => {
    const g = graph(
      [drone("Kestrel")],
      [
        deal("weight", {
          systemIds: ["Kestrel"],
          amount: "2,800 POUND",
          notes: "Kestrel while carrying a 2,800 p",
        }),
        deal("sales", { company: "Alpha", notes: "Alpha's sales rose 14% to $10 million" }),
        deal("budget", {
          systemIds: ["Kestrel"],
          company: "Alpha",
          amount: "$20 million",
          notes: "The budget has $20 million for Kestrel",
        }),
      ],
    );
    expect(labels(g, "deal")).toEqual(["$20 million · Alpha"]);
    expect(links(g, "supplied_by")).toEqual([]);
    expect(links(g, "deal_for")).toHaveLength(1);
    expect(g.notDeals).toBe(1);
  });

  it("writes a deal's sum as the Procurement page does", () => {
    const label = (amount: string, notes: string) =>
      labels(graph([], [deal("d", { amount, product: "X", notes })]), "deal")[0];
    expect(label("10,64 млн ДОЛАРІВ", "контракт на 10,64 млн доларів")).toBe("$10.64 million · X");
    // Cut by an earlier reader; the quote has the whole of it.
    expect(label("$4", "A framework contract worth up to $4.2B")).toBe("$4.2 billion · X");
  });

  it("never calls the model's reason a quote", () => {
    const g = graph([
      drone("Kestrel", {
        organizationLinks: [
          { name: "Alpha", role: "manufacturer", evidence: "Alpha makes the Kestrel", source: "s" },
        ] as never,
      }),
    ]);
    const [e] = links(g, "made_by");
    expect(e!.basis).toBe("recorded");
    expect(e!.reports[0]!.textKind).toBe("reasoning");
  });

  it("never calls what a relation claims as evidence a quote, though it names both", () => {
    const relations = [
      {
        kind: "variant_of",
        targetSystemId: "Osprey",
        status: "verified",
        evidence: "Kestrel is a variant of Osprey",
        sourceId: "p",
      },
    ] as never;
    const [e] = links(graph([drone("Kestrel", { relations }), drone("Osprey")]), "variant_of");
    expect(e!.basis).toBe("recorded");
    expect(e!.reports[0]!.textKind).toBe("reasoning");
  });

  it("is quoted by the post a maker or relation link was read from, never by its reason", () => {
    const cite = (sourceId: string, over: object) => ({ sourceId, at: "2026-12-29", ...over });
    const g = graph([
      drone("Kestrel", {
        variantOfId: "Osprey",
        relationCitations: [
          {
            ...cite("p", { quote: "Kestrel, a variant of the Osprey" }),
            targetSystemId: "Osprey",
            kind: "variant_of",
          },
        ],
        organizationLinks: [
          {
            name: "Alpha",
            role: "manufacturer",
            citations: [cite("p", { quote: "Alpha's Kestrel" })],
          },
          {
            name: "Beta",
            role: "manufacturer",
            citations: [cite("p", { quote: "Beta makes it" })],
          },
          {
            name: "Gamma",
            role: "manufacturer",
            citations: [cite("p", { reasoning: "Gamma makes the Kestrel" })],
          },
        ] as never,
      }),
      drone("Osprey"),
    ]);
    expect(links(g, "variant_of").map((e) => e.basis)).toEqual(["quoted"]);
    expect(links(g, "made_by").map((e) => [e.to, e.basis])).toEqual([
      ["org:alpha", "quoted"],
      ["org:beta", "recorded"],
      ["org:gamma", "recorded"],
    ]);
  });

  it("has no link to an operator", () => {
    const organizationLinks = [{ name: "Alpha", role: "operator" }] as never;
    expect(graph([drone("Kestrel", { organizationLinks })]).edges).toEqual([]);
  });

  it("does not find a part in a quote that names only the system it is called after", () => {
    const e = says("A Geran-2 was shot down over Sumy", "Geran-2", { part: "Geran-2 engine" });
    expect(e.basis).toBe("recorded");
  });

  it("says a part's maker is quoted only when the quote names the maker", () => {
    const by = (evidence: string) =>
      links(
        graph([
          drone("Kestrel", {
            components: [part({ part: "TJ150", manufacturer: "Alpha", evidence, sourceId: "p" })],
          }),
        ]),
        "part_made_by",
      )[0]!.basis;
    expect(by("The TJ150 made by Alpha")).toBe("quoted");
    expect(by("The TJ150 engine")).toBe("recorded");
  });

  it("counts one post once, also when two merged entries both hold it", () => {
    const c = part({ part: "TJ150", evidence: "Kestrel has a TJ150", sourceId: "p" });
    const g = graph([
      drone("a", { name: "Kestrel", mergedInto: "b", components: [c] }),
      drone("b", { name: "Kestrel", components: [c] }),
    ]);
    expect(links(g, "carries")).toHaveLength(1);
    expect(quotedReports(links(g, "carries")[0]!)).toBe(1);
  });

  it("counts one post once for two records of it, by its id, its address or its words", () => {
    const r = (over: Partial<LinkReport>): LinkReport => ({
      text: "a",
      textKind: "quote",
      names: { from: true, to: true },
      ...over,
    });
    expect(onePerPost([r({ sourceId: "p" }), r({ sourceId: "p", text: "b" })])).toHaveLength(1);
    const url = { sourceUrl: "https://example.test/1" };
    expect(onePerPost([r({ sourceId: "p", ...url }), r({ text: "b", ...url })])).toHaveLength(1);
    expect(onePerPost([r({ sourceId: "p" }), r({})])).toHaveLength(1);
    expect(onePerPost([r({ sourceId: "p" }), r({ sourceId: "q" })])).toHaveLength(2);
  });

  it("counts a system one record of a deal names as named, whatever the others say", () => {
    const g = graph(
      [drone("Kestrel")],
      [
        deal("a", { systemIds: ["Kestrel"], company: "Alpha", notes: "Kestrel, for $10 million" }),
        deal("b", { systemIds: ["Kestrel"], company: "Alpha", notes: "Alpha won $10 million" }),
      ],
    );
    expect(labels(g, "deal")).toHaveLength(1);
    expect(links(g, "deal_for")).toHaveLength(1);
    expect(g.unnamedDealSystems).toBe(0);
  });

  it("counts four reprints as four reports of one independent source", () => {
    const text = "Alpha sold the Kestrel for $10 million after months of talks in the capital";
    const g = graph(
      [drone("Kestrel")],
      ["a", "b", "c", "d"].map((id) => deal(id, { systemIds: ["Kestrel"], notes: text })),
    );
    expect(links(g, "deal_for")[0]!.reports).toHaveLength(4);
    const hash = simHash64(text);
    const voices = ["a", "b", "c", "d"].map((outlet) => ({ outlet, contentHash: hash }));
    expect(groupVoices(voices)).toHaveLength(1);
  });

  it("draws a link of an often wrong kind like any other, also with only quoted links shown", () => {
    const g = graph(
      [drone("Kestrel")],
      [deal("d", { systemIds: ["Kestrel"], notes: "The Kestrel was sold for $10 million" })],
    );
    expect(isWeakKind("deal_for")).toBe(true);
    expect(isWeakKind("carries")).toBe(false);
    expect(KINDS.part_made_by.measured).toBeUndefined();
    expect(links(g, "deal_for")[0]!.basis).toBe("quoted");
    expect(neighbourhood(g, { focus: "deal:d", quotedOnly: true }).edges).toHaveLength(1);
  });

  it("counts a reason stored without its post and a quote from the same article as one report", () => {
    const made = (source: string) =>
      links(
        graph([
          drone("Kestrel", {
            organizationLinks: [
              {
                organizationId: "alpha",
                name: "Alpha",
                role: "manufacturer",
                evidence: "The report says Alpha makes it.",
                source,
                citations: [
                  {
                    sourceId: "p1",
                    source: "Outlet · https://example.test/1",
                    quote: "Alpha's Kestrel flew.",
                    auto: true,
                    at: "2026-12-29T00:00:00Z",
                  },
                ],
              },
            ],
          }),
        ]),
        "made_by",
      )[0]!.reports;
    expect(made("Outlet · https://example.test/1")).toMatchObject([
      { sourceId: "p1", textKind: "quote", found: true },
    ]);
    expect(made("Outlet · https://example.test/2")).toHaveLength(2);
    expect(made("Outlet")).toHaveLength(2);
  });

  // Known limit, and why the words shown are "A quote names both" and nothing more.
  it("is quoted by a sentence that denies the link", () => {
    expect(says("Atlas M2 does not use Iris V3", "Atlas M2", { part: "Iris V3" }).basis).toBe(
      "quoted",
    );
  });

  it("keeps a supplier and a buyer the quote does not name, as recorded", () => {
    const g = graph(
      [drone("Kestrel")],
      [
        deal("d", {
          systemIds: ["Kestrel"],
          company: "Alpha Works",
          customer: "Polish Navy",
          notes: "The Kestrel was sold for $10 million",
        }),
      ],
    );
    expect(links(g, "supplied_by").map((e) => e.basis)).toEqual(["recorded"]);
    expect(links(g, "bought_by").map((e) => e.basis)).toEqual(["recorded"]);
  });

  it("finds a supplier by its abbreviation in brackets, and not by any other word there", () => {
    const supplier = (company: string, notes: string) =>
      links(graph([], [deal("d", { company, notes })]), "supplied_by")[0]!.basis;
    const us = "The US ordered interceptors for $10 million";
    expect(supplier("Anduril (US)", us)).toBe("recorded");
    expect(supplier("Alpha Works (propulsion)", "Propulsion for $10 million")).toBe("recorded");
    const mhi = "MHI won $10 million";
    expect(supplier("Mitsubishi Heavy Industries (MHI)", mhi)).toBe("quoted");
    expect(supplier("MHI (Mitsubishi Heavy Industries)", mhi)).toBe("quoted");
  });
});

describe("link graph: who and what is the same", () => {
  const x100 = (manufacturer = "") => ({
    components: [part({ part: "Engine", model: "X100", manufacturer })],
  });

  it("does not carry a maker from one system to another", () => {
    const g = graph([drone("a", x100("Alpha")), drone("b", x100())]);
    const parts = links(g, "carries").map((e) => e.to);
    expect(new Set(parts).size).toBe(2);
    expect(links(g, "part_made_by")).toHaveLength(1);
    expect(g.at.get(parts[1]!)!.some((e) => e.kind === "part_made_by")).toBe(false);
    const tie = g.edges.filter((e) => e.basis === "grouped");
    expect(tie.length).toBeGreaterThan(0);
  });

  it("takes a reading without a maker as the one maker's stated on the same system", () => {
    const components = [...x100("Alpha").components, ...x100().components];
    expect(labels(graph([drone("a", { components })]), "part")).toHaveLength(1);
  });

  it("ties nothing by a model name two makers use", () => {
    const g = graph([drone("a", x100("Alpha")), drone("b", x100()), drone("c", x100("Beta"))]);
    expect(labels(g, "part")).toHaveLength(3);
    expect(g.edges.filter((e) => e.basis === "grouped")).toEqual([]);
  });

  it("shares a company between two unnamed antennas of its own, not the antenna", () => {
    const antenna = { components: [part({ part: "antenna", manufacturer: "Alpha" })] };
    const g = graph([drone("a", antenna), drone("b", antenna)]);
    expect(labels(g, "part")).toHaveLength(2);
    expect(labels(g, "organisation")).toEqual(["Alpha"]);
  });

  it.each([
    "Unknown",
    "",
    "N/A",
    "Iran",
    "Alpha, Beta",
    "Alpha; Beta",
    "Alpha in cooperation with Beta",
    "An international customer",
    "European country",
    "Defense ministry of a European NATO country",
    "undisclosed Ukrainian company",
    "Russian company",
    "not disclosed",
    "Alpha (airframe), Beta (engine)",
    "Alpha (US) / Beta (AU)",
  ])("links nobody by %j", (manufacturer) => {
    const g = graph([drone("a", { manufacturer }), drone("b", { manufacturer })]);
    expect(labels(g, "organisation")).toEqual([]);
  });

  it.each(["Pratt & Whitney", "Airbus Defence and Space", "MBDA", "United Nations"])(
    "reads %j as one",
    (m) => {
      const g = graph([drone("a", { manufacturer: m }), drone("b", { manufacturer: m })]);
      expect(labels(g, "organisation")).toEqual([m]);
    },
  );

  it("reads two companies that are each known as two, and a name in quotation marks as the name", () => {
    const g = graph([
      drone("a", { manufacturer: "Alpha" }),
      drone("b", { manufacturer: "Beta" }),
      drone("c", { manufacturer: "Alpha & Beta" }),
      drone("d", { manufacturer: "«Рейнольдс»" }),
      drone("e", { manufacturer: "Рейнольдс" }),
    ]);
    expect(labels(g, "organisation")).toHaveLength(3);
  });

  it("reads one maker in two alphabets, and two that only sound alike in one", () => {
    const makers = (...names: string[]) =>
      labels(
        graph(names.map((manufacturer, i) => drone(`d${i}`, { manufacturer }))),
        "organisation",
      );
    expect(
      makers(
        "Atlant Aero LLC",
        "ООО «Атлант Аэро»",
        "Атлант-Аеро",
        "завод «Атлант Аэро» (Таганрог)",
      ),
    ).toHaveLength(1);
    expect(makers("Enix", "ENIKS")).toHaveLength(2);
  });

  it("reads one army under its spellings, whether it builds or buys", () => {
    const g = graph(
      [drone("a", { manufacturer: "U.S. Army" })],
      [
        deal("d", { customer: "US Army", notes: "The US Army paid $10 million" }),
        deal("e", { customer: "U.S. Army", amount: "$90 million" }),
      ],
    );
    const [army, ...others] = [...g.nodes.values()].filter((n) => n.type === "organisation");
    expect(others).toEqual([]);
    expect([army!.label, ...army!.aliases].sort()).toEqual(["U.S. Army", "US Army"]);
  });

  it("makes one organisation of a name with and without its legal form or its space", () => {
    const makers = (names: string[]) => {
      const g = graph(names.map((manufacturer, i) => drone(`s${i}`, { manufacturer })));
      return [...g.nodes.values()].filter((n) => n.type === "organisation").length;
    };
    expect(makers(["AeroVironment", "AeroVironment, Inc.", "AeroVironment Inc"])).toBe(1);
    expect(makers(["Атлант Аэро", "ООО «Атлант Аэро»", "ТОВ «Атлант Аэро»"])).toBe(1);
    expect(makers(["JSC NPO Molniya", "NPO Molniya JSC", "NPO Molniya"])).toBe(1);
    expect(makers(["FirePoint", "Fire Point"])).toBe(1);
    // A word that merely starts or ends like one is the name.
    expect(makers(["Incheon Works", "Heon Works"])).toBe(2);
    expect(makers(["Elbit Systems", "Elbit America"])).toBe(2);
    // Two that are nothing but a form and a country's name are not one for that.
    expect(makers(["Kingdom Co", "Republic Ltd"])).toBe(2);
    expect(makers(["American Robotics Inc", "US Robotics Corp"])).toBe(2);
  });

  it("finds an organisation by an address that names it in another spelling", () => {
    const g = graph([
      drone("a", { manufacturer: "Epirus, Inc." }),
      drone("b", { manufacturer: "Epirus" }),
    ]);
    const id = organisationNodeId("Epirus, Inc.")!;
    expect(nodeFor(g, id)!.id).toBe(nodeFor(g, organisationNodeId("Epirus")!)!.id);
    expect(g.at.get(nodeFor(g, id)!.id)).toHaveLength(2);
  });
});

describe("link graph: part families", () => {
  const named = (...names: string[]) =>
    graph(names.map((n, i) => drone(`s${i}`, { components: [part({ part: n })] })));

  it("puts the spellings of one product under its name, by our reading of the name", () => {
    const g = named("Kometa-M", "Kometa M12 antenna", "Комета");
    expect(labels(g, "family")).toEqual(["Kometa"]);
    expect(links(g, "in_part_family").map((e) => e.basis)).toEqual([
      "grouped",
      "grouped",
      "grouped",
    ]);
  });

  it("groups one designation, and not a copy of it or a name with two", () => {
    expect(links(named("F135-PW-100", "Pratt F135 turbofan"), "in_part_family")).toHaveLength(2);
    expect(labels(named("TJ150", "copy of the TJ150"), "family")).toEqual([]);
    expect(labels(named("TJ150", "TJ150 or TRD200 engine"), "family")).toEqual([]);
    expect(labels(named("Chinese camera", "Chinese modem"), "family")).toEqual([]);
  });

  it("does not group a designation two makers use", () => {
    const made = (id: string, p: string, manufacturer: string) =>
      drone(id, { components: [part({ part: p, manufacturer })] });
    const g = graph([made("a", "KP20-55", "Alpha"), made("b", "KP20 antenna", "Beta")]);
    expect(labels(g, "family")).toEqual([]);
  });

  it("ties a part named after its maker to the maker, with no family", () => {
    const g = named("Telefly turbojet engine", "Telefly JT80");
    expect(labels(g, "family")).toEqual([]);
    expect(links(g, "named_after_maker").map((e) => e.basis)).toEqual(["grouped", "grouped"]);
  });
});

describe("link graph: what is drawn", () => {
  const quoted = (id: string, name: string) =>
    drone(id, { components: [part({ part: name, evidence: `${id} has ${name}`, sourceId: id })] });
  const g = graph([quoted("Kestrel", "Kometa-M"), quoted("Osprey", "Kometa M12")]);
  const family = "family:kometa";

  it("folds a family into one node, whose links rest on the name and leave with quoted only", () => {
    const all = neighbourhood(g, { focus: "system:Kestrel" });
    expect(all.nodes.map((n) => n.id).sort()).toEqual([family, "system:Kestrel", "system:Osprey"]);
    expect(all.edges.every((e) => e.basis === "grouped")).toBe(true);
    // The part itself is shown instead, by the link its own quote carries.
    const only = neighbourhood(g, { focus: "system:Kestrel", quotedOnly: true });
    expect(only.edges.map((e) => [e.kind, e.basis])).toEqual([["carries", "quoted"]]);
    expect(only.nodes.map((n) => n.type)).toEqual(["system", "part"]);
    expect(only.filtered).toBe(1);
  });

  it("keeps the parts of a family when families are filtered away", () => {
    const n = neighbourhood(g, { focus: "system:Kestrel", types: new Set(["system", "part"]) });
    expect(n.nodes.map((x) => x.type)).toEqual(["system", "part"]);
  });

  it("does not fold away the part that is looked at", () => {
    const p = g.edges.find((e) => e.kind === "carries" && e.from === "system:Kestrel")!.to;
    const ids = neighbourhood(g, { focus: p }).nodes.map((n) => n.id);
    expect(ids).toContain(p);
    expect(ids).toContain("system:Kestrel");
  });

  it("counts a hidden link once, though both its ends are drawn", () => {
    const both = (id: string, to: string) =>
      drone(id, {
        counterpartIds: [to],
        components: [part({ part: "TJ150", evidence: `${id} has a TJ150`, sourceId: id })],
      });
    const two = graph([both("Kestrel", "Osprey"), both("Osprey", "Kestrel")]);
    const n = neighbourhood(two, { focus: "system:Kestrel", quotedOnly: true });
    expect(n.nodes).toHaveLength(3);
    expect(n.filtered).toBe(1);
  });

  it("opens at the system a merged entry is now part of", () => {
    const merged = graph([drone("a", { mergedInto: "b" }), drone("b")]);
    expect(neighbourhood(merged, { focus: "system:a" }).nodes.map((n) => n.id)).toEqual([
      "system:b",
    ]);
  });

  it("shows the parts of an opened family that systems share, with their own links", () => {
    const three = graph([
      quoted("Kestrel", "Kometa M8"),
      quoted("Osprey", "Kometa M8"),
      quoted("Tern", "Kometa"),
    ]);
    const n = neighbourhood(three, { focus: family, open: new Set([family]) });
    const carries = n.edges.filter((e) => e.kind === "carries");
    expect(n.nodes.filter((x) => x.type === "part").map((x) => x.label)).toEqual(["Kometa M8"]);
    expect(carries.map((e) => [e.from, e.basis]).sort()).toEqual([
      ["system:Kestrel", "quoted"],
      ["system:Osprey", "quoted"],
      ["system:Tern", "grouped"],
    ]);
    // The one the reader looks at is drawn, though only one system has it.
    const own = three.edges.find((e) => e.kind === "carries" && e.from === "system:Tern")!.to;
    const lines = neighbourhood(three, { focus: own }).edges;
    expect(lines.find((e) => e.from === "system:Tern")).toMatchObject({ to: own, basis: "quoted" });
  });

  it("draws one node, opened or not, for a name each system's reports word their own way", () => {
    const worded = graph([
      quoted("Kestrel", "Starlink"),
      quoted("Osprey", "Starlink terminal"),
      drone("Tern", {
        components: ["Starlink terminal", "Starlink satellite terminal"].map((name) =>
          part({ part: name, evidence: `Tern has a ${name}`, sourceId: name }),
        ),
      }),
    ]);
    const starlink = "family:starlink";
    for (const open of [new Set<string>(), new Set([starlink])]) {
      const n = neighbourhood(worded, { focus: starlink, open });
      expect(n.nodes.map((x) => x.id).sort()).toEqual([
        starlink,
        "system:Kestrel",
        "system:Osprey",
        "system:Tern",
      ]);
      expect(n.edges).toHaveLength(3);
      expect(n.edges.find((e) => e.from === "system:Tern")!.links).toHaveLength(2);
    }
  });

  it("draws no more than the cap and says how many it left out", () => {
    const big = graph(
      Array.from({ length: 30 }, (_, i) => drone(`s${i}`, { manufacturer: "Alpha" })),
    );
    const org = [...big.nodes.values()].find((n) => n.type === "organisation")!.id;
    const n = neighbourhood(big, { focus: org, max: 10 });
    expect(n.nodes).toHaveLength(10);
    expect(n.more.get(org)).toBe(21);
  });

  it("opens on some of each type, and draws the rest when that is asked for", () => {
    const big = graph(
      Array.from({ length: 60 }, (_, i) => drone(`s${i}`, { manufacturer: "Alpha" })),
      Array.from({ length: 60 }, (_, i) =>
        deal(`d${i}`, { company: "Alpha", amount: `$${i + 1} million`, notes: "Alpha won" }),
      ),
    );
    const org = [...big.nodes.values()].find((n) => n.type === "organisation")!.id;
    const drawn = (open?: string) => {
      const n = neighbourhood(big, { focus: org, ...(open ? { open: new Set([open]) } : {}) });
      return { n, ids: new Set(n.nodes.map((x) => x.id)) };
    };
    const first = drawn();
    expect(first.n.nodes).toHaveLength(40);
    expect(first.n.nodes.filter((x) => x.type === "system")).toHaveLength(19);
    expect(first.n.more.get(org)).toBe(81);
    const all = drawn(org);
    expect(all.n.nodes).toHaveLength(80);
    expect([...first.ids].every((id) => all.ids.has(id))).toBe(true);
  });

  it("goes one step out where two would be too many, and further from a node that is opened", () => {
    const big = graph([
      drone("hub", { manufacturer: "Alpha", counterpartIds: ["next"] }),
      drone("next", { manufacturer: "Beta" }),
      ...Array.from({ length: 45 }, (_, i) => drone(`s${i}`, { manufacturer: "Alpha" })),
    ]);
    const near = neighbourhood(big, { focus: "system:hub" });
    expect(near.nodes.map((n) => n.id)).toEqual(["system:hub", "system:next", "org:alpha"]);
    expect(near.more.get("system:next")).toBe(1);
    const further = neighbourhood(big, { focus: "system:hub", open: new Set(["system:next"]) });
    expect(further.nodes.map((n) => n.id)).toContain("org:beta");
  });

  it("draws what a quote supports before what is only recorded", () => {
    const n = neighbourhood(
      graph([
        drone("Kestrel", {
          manufacturer: "Alpha",
          components: [part({ part: "TJ150", evidence: "Kestrel has a TJ150", sourceId: "p" })],
        }),
      ]),
      { focus: "system:Kestrel", max: 2 },
    );
    expect(n.nodes.map((x) => x.type)).toEqual(["system", "part"]);
  });

  it("hides a type without hiding the node looked at", () => {
    const n = neighbourhood(g, { focus: "system:Kestrel", types: new Set(["deal"]) });
    expect(n.nodes.map((x) => x.id)).toEqual(["system:Kestrel"]);
    expect(n.filtered).toBeGreaterThan(0);
  });
});
