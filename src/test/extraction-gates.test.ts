import { describe, expect, it } from "vitest";
import { combineExtractions, needsDeepAI, needsFastAI } from "@/entities/drone/extraction-gates";
import type { DetectedSystem, Extraction } from "@/entities/drone/types";

const extraction = (over: Partial<Extraction> = {}): Extraction => ({
  name: "Geran-2",
  aliases: [],
  operators: [],
  specs: [{ key: "range", label: "Range", value: 1000, unit: "km" }],
  rfBands: [],
  systems: [{ name: "Geran-2", matchId: "geran-2" }],
  matchId: "geran-2",
  confidence: 0.9,
  rationale: "test",
  ...over,
});

describe("extraction gates", () => {
  it("skips provider calls for complete deterministic extraction", () => {
    expect(needsFastAI(extraction(), 0.6).needed).toBe(false);
  });

  it("uses fast AI for novel systems but does not use deep AI for no-match alone", () => {
    const novel = extraction({
      name: "Geran-5",
      systems: [{ name: "Geran-5", variantOf: "geran-2" }],
    });
    delete novel.matchId;
    expect(needsFastAI(novel, 0.6).needed).toBe(true);
    expect(needsDeepAI(novel, 0.6).needed).toBe(false);
  });

  it("preserves deterministic observations when AI adds fields", () => {
    const combined = combineExtractions(
      extraction(),
      extraction({ specs: [{ key: "weight_mtow", label: "MTOW", value: 250, unit: "kg" }] }),
    );
    expect(combined.specs.map((s) => s.key)).toEqual(["range", "weight_mtow"]);
  });
});

describe("combineExtractions: figures an AI gives only at the top level", () => {
  const range = { key: "range", label: "Range", value: 40, unit: "km", evidence: "40 km" };
  const speed = {
    key: "max_speed",
    label: "Speed",
    value: 110,
    unit: "km/h",
    evidence: "110 km/h",
  };
  const slice = (name: string, specs: Extraction["specs"]) => ({
    name,
    specs,
    rfBands: [],
    confidence: 0.9,
  });
  const reading = (over: Partial<Extraction>): Extraction => {
    const { matchId: _m, ...rest } = extraction();
    void _m;
    return {
      ...rest,
      name: "Lancet-3",
      systems: [{ name: "Lancet-3" }, { name: "Zala 421" }],
      specs: [range],
      systemExtractions: [],
      metadata: { schemaVersion: 2, engine: "ai", analyzedAt: "" },
      ...over,
    };
  };
  const figures = (e: Extraction) =>
    Object.fromEntries((e.systemExtractions ?? []).map((s) => [s.name, s.specs.map((x) => x.key)]));

  it("keeps them on the primary system when the other reader splits the post", () => {
    const tier1 = reading({
      specs: [],
      systemExtractions: [slice("Lancet-3", []), slice("Zala 421", [speed])],
    });
    expect(figures(combineExtractions(tier1, reading({})))).toEqual({
      "Lancet-3": ["range"],
      "Zala 421": ["max_speed"],
    });
    expect(figures(combineExtractions(reading({}), tier1))).toEqual({
      "Lancet-3": ["range"],
      "Zala 421": ["max_speed"],
    });
  });

  it("does not file another system's figure under the primary, however it is written", () => {
    const both = reading({
      specs: [range, { ...speed, key: "speed_max", value: "110 km/h" }],
      systemExtractions: [slice("Zala 421", [speed])],
    });
    expect(figures(combineExtractions(reading({ specs: [] }), both))).toEqual({
      "Lancet-3": ["range"],
      "Zala 421": ["max_speed"],
    });
  });

  it("keeps the primary's other facts when its new slice is what splits the post", () => {
    const e = reading({
      rfBands: ["868 MHz", "2.4 GHz"],
      guidance: ["optical"],
      systemExtractions: [{ ...slice("Zala 421", [speed]), rfBands: ["2.4 GHz"] }],
    });
    const [primary] = combineExtractions(reading({ specs: [] }), e).systemExtractions!;
    expect(primary).toMatchObject({
      name: "Lancet-3",
      rfBands: ["868 MHz"],
      guidance: ["optical"],
    });
  });

  it("leaves a primary with a slice of its own as the model filed it", () => {
    const own = reading({
      specs: [range, speed],
      systemExtractions: [slice("LANCET 3", [range]), slice("Zala 421", [])],
    });
    expect(figures(combineExtractions(reading({ specs: [] }), own))).toEqual({
      "LANCET 3": ["range"],
      "Zala 421": [],
    });
  });

  it("does not take a figure the other reading files under another system, in either order", () => {
    // KN-24's 400 km, listed at the top of a reading that gives no slice at all.
    const ofOther = { ...range, value: 400, evidence: "400 km" };
    const top = reading({ specs: [range, ofOther] });
    const split = reading({
      specs: [],
      systemExtractions: [slice("Zala 421", [{ ...ofOther, key: "max_range", unit: "km" }])],
    });
    const right = { "Lancet-3": ["range"], "Zala 421": ["max_range"] };
    expect(figures(combineExtractions(split, top))).toEqual(right);
    expect(figures(combineExtractions(top, split))).toEqual(right);
    // The same when the first reading was combined with the heuristic's before the second came.
    const heuristic = reading({
      specs: [],
      metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" },
    });
    expect(figures(combineExtractions(combineExtractions(heuristic, top), split))).toEqual(right);
    const stamped = { provider: "p", model: "m", tier: "tier1" as const };
    const first = {
      ...split,
      systemExtractions: split.systemExtractions!.map((s) => ({
        ...s,
        specs: s.specs.map((x) => ({ ...x, producer: stamped })),
      })),
    };
    expect(figures(combineExtractions(combineExtractions(heuristic, first), top))).toEqual(right);
  });

  it("lets the heuristic's attribution take nothing from it", () => {
    const heuristic = reading({
      specs: [range],
      systemExtractions: [slice("Zala 421", [range])],
      metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" },
    });
    expect(figures(combineExtractions(heuristic, reading({})))).toMatchObject({
      "Lancet-3": ["range"],
    });
  });

  it("makes no system of an alias, and joins no two by one", () => {
    const heuristic = reading({
      name: "Corsair",
      systems: [{ name: "Corsair" }, { name: "Saronic Corsair" }, { name: "ASV" }],
      specs: [],
      systemExtractions: [slice("Saronic Corsair", []), slice("ASV", [])],
      metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" },
    });
    const top = reading({
      name: "Corsair",
      aliases: ["Saronic Corsair", "ASV"],
      systems: [{ name: "Corsair" }],
    });
    const once = combineExtractions(heuristic, top);
    expect(figures(once)).toEqual({ Corsair: ["range"] });
    const other = reading({
      name: "Sea Baby",
      systems: [{ name: "Sea Baby" }, { name: "Corsair" }],
      specs: [],
      systemExtractions: [{ ...slice("Sea Baby", [speed]), aliases: ["ASV"] }],
    });
    expect(figures(combineExtractions(once, other))).toEqual({
      Corsair: ["range"],
      "Sea Baby": ["max_speed"],
    });
  });

  it("does not split the heuristic's own top level: its names are proposals", () => {
    const heuristic = reading({
      metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" },
    });
    expect(figures(combineExtractions(heuristic, reading({ specs: [] })))).toEqual({});
  });
});

describe("combineExtractions: the AI decides identity", () => {
  /** `extraction()` minus identity fields; exactOptionalPropertyTypes forbids `name: undefined`. */
  const unnamed = (over: Partial<Extraction> = {}): Extraction => {
    const { name: _n, matchId: _m, ...rest } = extraction(over);
    void _n;
    void _m;
    return rest;
  };
  const ai = (over: Partial<Extraction> = {}): Extraction => ({
    ...unnamed({ systems: [], systemExtractions: [], specs: [], confidence: 0 }),
    metadata: { schemaVersion: 2, engine: "ai", analyzedAt: "" },
    ...over,
  });
  const noisy: Extraction = {
    ...unnamed(),
    name: "National",
    systems: [{ name: "National" }, { name: "Svatove" }],
    systemExtractions: [
      { name: "National", specs: [], rfBands: [], confidence: 0.1 },
      { name: "Svatove", specs: [], rfBands: [], confidence: 0.1 },
    ],
    confidence: 0.1,
    metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" },
  };

  it("drops unconfirmed heuristic systems when the AI finds none", () => {
    const c = combineExtractions(noisy, ai());
    expect(c.name).toBeUndefined();
    expect(c.systems).toEqual([]);
    expect(c.systemExtractions).toEqual([]);
    expect(c.confidence).toBe(0);
    // Facts are still never dropped.
    expect(c.specs.map((s) => s.key)).toEqual(["range"]);
  });

  it("keeps a catalog match even when the AI misses it", () => {
    const c = combineExtractions(extraction({ confidence: 0.8 }), ai());
    expect(c.name).toBe("Geran-2");
    expect(c.systems).toEqual([{ name: "Geran-2", matchId: "geran-2" }]);
    expect(c.confidence).toBe(0.8);
  });

  it("keeps a system the AI names in another spelling or as an alias, as one system", () => {
    const found: Extraction = {
      ...unnamed({ specs: [] }),
      name: "Lancet-3",
      systems: [{ name: "Lancet-3" }],
      systemExtractions: [
        {
          name: "Lancet-3",
          specs: [{ key: "range", label: "Range", value: 40, unit: "km" }],
          rfBands: [],
          confidence: 0.5,
        },
      ],
      metadata: { schemaVersion: 2, engine: "ai", analyzedAt: "" },
    };
    const spelled = combineExtractions(
      found,
      ai({
        name: "Lancet 3",
        systems: [{ name: "Lancet 3" }],
        systemExtractions: [{ name: "Lancet 3", specs: [], rfBands: [], confidence: 0.6 }],
      }),
    );
    expect(spelled.systems).toHaveLength(1);
    expect(spelled.systemExtractions).toHaveLength(1);
    expect(spelled.systemExtractions?.[0]?.specs.map((s) => s.value)).toEqual([40]);
    const aliased = combineExtractions(
      found,
      ai({
        name: "Ланцет-3",
        systemExtractions: [
          { name: "Ланцет-3", aliases: ["Lancet-3"], specs: [], rfBands: [], confidence: 0.6 },
        ],
      }),
    );
    expect(aliased.systemExtractions).toHaveLength(1);
    expect(aliased.systems?.map((s) => s.name)).toContain("Lancet-3");
  });

  it("keeps a heuristic system the AI confirms, without duplicating it", () => {
    const c = combineExtractions(
      noisy,
      ai({ name: "Svatove", systems: [{ name: "Svatove" }], confidence: 0.4 }),
    );
    expect(c.systems).toEqual([{ name: "Svatove" }]);
    expect(c.confidence).toBe(0.4);
  });

  describe("the parent the AI states for a system the rules list too", () => {
    const rules = (s: DetectedSystem): Extraction => ({
      ...unnamed({ systems: [s], specs: [] }),
      name: s.name,
      metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" },
    });
    const listed = (a: DetectedSystem, b: DetectedSystem) =>
      combineExtractions(rules(a), ai({ name: b.name, systems: [b], confidence: 0.9 })).systems;

    it("is kept with its passage", () => {
      const said = { variantOf: "geran", variantOfEvidence: "Geran-5, a Geran" };
      const own = { name: "Geran-5", matchId: "geran-5" };
      expect(listed(own, { ...own, ...said })).toEqual([{ ...own, ...said }]);
      expect(listed({ name: "Geran-5" }, { name: "Geran 5", ...said })).toEqual([
        { name: "Geran-5", ...said },
      ]);
    });

    it("replaces the rules' guess, which stays when the AI names none", () => {
      const guess = { name: "Geran-5", variantOf: "geran-2" };
      expect(listed(guess, { name: "Geran-5", variantOf: "geran" })).toEqual([
        { name: "Geran-5", variantOf: "geran" },
      ]);
      expect(listed(guess, { name: "Geran-5" })).toEqual([guess]);
    });

    it("is never the system itself, nor taken from a namesake matched to another entry", () => {
      const own = { name: "Orca", matchId: "orca-ru" };
      expect(listed(own, { name: "Orca", variantOf: "orca-ru" })).toEqual([own]);
      const other = { name: "Orca", matchId: "orca-us", variantOf: "echo" };
      expect(listed(own, other)).toEqual([own]);
      expect(listed({ name: "Orca" }, { ...own, variantOf: "orca-ru" })).toEqual([
        { name: "Orca" },
      ]);
    });

    it("replaces an older one in both places, wherever the AI gives it", () => {
      const slice = (variantOf?: string) => ({
        name: "Zorka-9",
        specs: [],
        rfBands: [],
        confidence: 0.9,
        ...(variantOf ? { variantOf } : {}),
      });
      const guess = {
        ...rules({ name: "Zorka-9", variantOf: "zorka-7" }),
        systemExtractions: [slice("zorka-7")],
      };
      const system = (variantOf?: string) => ({
        name: "Zorka-9",
        ...(variantOf ? { variantOf } : {}),
      });
      for (const said of [
        { systems: [system("zorka-8")] },
        { systems: [system("zorka-8")], systemExtractions: [slice()] },
        { systems: [system()], systemExtractions: [slice("zorka-8")] },
      ]) {
        const c = combineExtractions(guess, ai({ name: "Zorka-9", confidence: 0.9, ...said }));
        expect([...c.systems!, ...c.systemExtractions!].map((s) => s.variantOf)).toEqual([
          "zorka-8",
          "zorka-8",
        ]);
        // A later reading that is silent on it leaves it.
        const later = combineExtractions(c, ai({ name: "Zorka-9", systems: [system()] }));
        expect(later.systems!.map((s) => s.variantOf)).toEqual(["zorka-8"]);
      }
    });

    /** Rules that match both names to entries of their own; the AI's systems and slices. */
    const both = (system: DetectedSystem, said: Partial<Extraction>) =>
      combineExtractions(rules(system), ai({ name: system.name, confidence: 0.9, ...said }));
    const part = (s: DetectedSystem) => ({ ...s, specs: [], rfBands: [], confidence: 0.9 });

    it("gives a slice no match of its own, which would file its figures there", () => {
      const sever = { name: "Zorka-9 Sever", matchId: "zorka-9", variantOf: "zorka-8" };
      const c = both(
        { name: "Bober-3", matchId: "bober-3" },
        { systems: [sever], systemExtractions: [part({ name: "Zorka-9 Sever" })] },
      );
      expect(c.systemExtractions).toMatchObject([{ name: "Zorka-9 Sever", variantOf: "zorka-8" }]);
      expect(c.systemExtractions![0]).not.toHaveProperty("matchId");
    });

    it("is not taken from a namesake's slice by way of an entry without a match", () => {
      const own = { name: "Orca-2", matchId: "orca-ru" };
      const us = { name: "Orca-2", matchId: "orca-us", variantOf: "echo" };
      const c = both(own, { systems: [{ name: "Orca-2" }], systemExtractions: [part(us)] });
      expect(c.systems).toEqual([own]);
    });

    it("is not taken from another name matched to the same entry", () => {
      const own = { name: "Zorka-9", matchId: "zorka-9" };
      const sever = { name: "Zorka-9 Sever", matchId: "zorka-9", variantOf: "zorka-8" };
      expect(both(own, { systems: [own, sever] }).systems).toEqual([own]);
    });

    it("takes no passage from such a namesake", () => {
      const own = { name: "Orca", matchId: "orca-ru", variantOf: "echo" };
      const other = { ...own, matchId: "orca-us", variantOfEvidence: "The American Orca" };
      expect(listed(own, other)).toEqual([own]);
    });

    it("comes with the entry the AI matched, where the rules matched none", () => {
      const said = { name: "Geran-5", matchId: "geran-5", variantOf: "geran" };
      expect(listed({ name: "Geran-5" }, said)).toEqual([said]);
    });

    it("asks for no deep reading unless the entry is its own parent", () => {
      const read = (variantOf: string) =>
        needsDeepAI(
          extraction({ systems: [{ name: "Geran-5", matchId: "geran-5", variantOf }] }),
          0.6,
        ).reasons;
      expect(read("geran")).toEqual([]);
      expect(read("geran-5")).toEqual(["conflicting-identity"]);
    });
  });

  it("skips the deep tier once the AI has found no system", () => {
    expect(needsDeepAI(combineExtractions(noisy, ai()), 0.6).needed).toBe(false);
    // A heuristic-only result with no system still escalates as before.
    const heuristicOnly: Extraction = {
      ...unnamed({ systems: [], confidence: 0.1 }),
      metadata: { schemaVersion: 2, engine: "heuristic", analyzedAt: "" },
    };
    expect(needsDeepAI(heuristicOnly, 0.6).needed).toBe(true);
  });
});
