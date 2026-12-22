import { describe, expect, it } from "vitest";
import { catalogueView } from "@/entities/drone/identity-group";
import {
  chooseKeeper,
  donorSearchAliases,
  designationOf,
  mergeCandidates,
  mergeGate,
  needsSupport,
  numbersConflict,
  type MergeSupport,
} from "@/entities/drone/merge-gate";
import { mergeRefileTargets } from "@/entities/drone/merge-refile";
import type {
  AliasClaim,
  Drone,
  DroneReference,
  SpecAttribute,
  SpecClaim,
} from "@/entities/drone/types";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "IR",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const claim = (id: string, value: number, source: string, over: Partial<SpecClaim> = {}) =>
  ({ id, value, raw: `${value} km/h`, source, date: "2026-02-01", ...over }) as SpecClaim;
const speed = (...claims: SpecClaim[]): SpecAttribute => ({
  key: "speed",
  label: "Speed",
  unit: "km/h",
  discoveredBy: "ai",
  claims,
});

const ref = (wikidataId: string, alsoIds: string[] = []): DroneReference => ({
  wikidataId,
  alsoIds,
  lang: "en",
  title: wikidataId,
  revisionId: 1,
  url: `https://www.wikidata.org/wiki/${wikidataId}`,
  license: "CC BY-SA 4.0",
  importedAt: "2026-01-01T00:00:00.000Z",
});

const twoSources: MergeSupport = {
  reports: 3,
  equivalenceSources: 2,
  rivalSources: 0,
  quotes: [{ postId: "p1", passage: "Geran-2 (Shahed-136)" }],
};

const gate = (keep: Drone, donor: Drone, stored: Drone[], support?: MergeSupport) =>
  mergeGate(keep, donor, { stored, ...(support ? { support } : {}) });

describe("strong reasons", () => {
  it("passes on the same Wikidata item", () => {
    const a = drone("a", "Bayraktar TB2", { reference: ref("Q1") });
    const b = drone("b", "TB-2", { reference: ref("Q1") });
    const d = gate(a, b, [a, b]);
    expect(d).toMatchObject({ pass: true, keepId: "a", donorId: "b", blocks: [] });
    expect(d.evidence.wikidata).toBe("Q1");
  });

  it("passes when two independent sources state the names equivalent", () => {
    const a = drone("a", "Shahed-136");
    const b = drone("b", "Geran-2");
    const d = gate(a, b, [a, b], twoSources);
    expect(d.pass).toBe(true);
    expect(d.reasons[0]).toMatch(/2 independent sources/);
    expect(d.evidence.quotes).toHaveLength(1);
  });

  it("does not pass on one source, or on two when a third system is tied to the name", () => {
    const a = drone("a", "Shahed-136");
    const b = drone("b", "Geran-2");
    expect(gate(a, b, [a, b], { ...twoSources, equivalenceSources: 1 }).pass).toBe(false);
    expect(gate(a, b, [a, b], { ...twoSources, rivalSources: 1 }).pass).toBe(false);
    expect(gate(a, b, [a, b]).pass).toBe(false);
  });

  it("passes when the donor's name is a stored verified alias of the keeper", () => {
    const verified: AliasClaim = {
      id: "alias-geran-2",
      alias: "Geran-2",
      status: "verified",
      kind: "legacy",
      firstSeen: "2026-01-01",
    } as AliasClaim;
    const a = drone("a", "Shahed-136", { aliasClaims: [verified], aliases: ["Geran-2"] });
    const b = drone("b", "Geran-2");
    expect(gate(a, b, [a, b]).pass).toBe(true);
    const candidate = drone("a", "Shahed-136", {
      aliasClaims: [{ ...verified, status: "candidate" }],
    });
    expect(gate(candidate, b, [candidate, b]).pass).toBe(false);
  });

  it("does not count an equal phonetic key when the known origins differ", () => {
    const a = drone("a", "Lancet-3");
    const b = drone("b", "Ланцет-3", { origin: "UA" });
    expect(gate(a, b, [a, b]).reasons).toEqual([]);
    expect(gate(a, b, [a, b]).pass).toBe(false);
  });
});

describe("hard blocks", () => {
  const same = (over: Partial<Drone>, other: Partial<Drone> = {}) => {
    const a = drone("a", "Shahed-136", over);
    const b = drone("b", "Geran-2", other);
    return { a, b, d: gate(a, b, [a, b], twoSources) };
  };

  it("refuses a pair with an active relation, in either direction", () => {
    const rel = (target: string, status: "verified" | "candidate") => ({
      relations: [
        { id: "r", targetSystemId: target, kind: "variant_of" as const, status, date: "" },
      ],
    });
    expect(same(rel("b", "verified")).d.blocks.join()).toMatch(/active "variant_of"/);
    expect(same({}, rel("a", "verified")).d.blocks.join()).toMatch(/active "variant_of"/);
    // A candidate relation is not read as true.
    expect(same(rel("b", "candidate")).d.pass).toBe(true);
    expect(same({ variantOfId: "b" }).d.pass).toBe(false);
  });

  it("refuses entries marked as different systems, from either side", () => {
    expect(same({ distinctFrom: ["b"] }).d.blocks.join()).toMatch(/different system/);
    expect(same({}, { distinctFrom: ["a"] }).d.pass).toBe(false);
  });

  it("refuses a pair an analyst rejected, forever", () => {
    const review = { verdict: "rejected" as const, at: "2026-03-01", by: "analyst" as const };
    const { d } = same({}, { mergeReview: { ...review, with: "a" } });
    expect(d.pass).toBe(false);
    expect(d.blocks.join()).toMatch(/analyst rejected/);
    // A rejection of a merge into some other entry says nothing about this pair.
    expect(same({}, { mergeReview: { ...review, with: "zzz" } }).d.pass).toBe(true);
  });

  it("refuses a withdrawn auto merge until its evidence count grows", () => {
    const marker = (evidenceCount: number) => ({
      at: "2026-03-01T00:00:00Z",
      into: "a",
      reasons: [],
      evidence: { equivalenceSources: evidenceCount, rivalSources: 0, quotes: [] },
      evidenceCount,
      cautions: [],
      revokedAt: "2026-03-05T00:00:00Z",
      revokedReason: "no reason holds any more",
    });
    expect(same({}, { mergeAuto: marker(2) }).d.pass).toBe(false);
    expect(same({}, { mergeAuto: marker(2) }).d.blocks.join()).toMatch(/withdrawn/);
    expect(same({}, { mergeAuto: marker(1) }).d.pass).toBe(true);
  });

  it("refuses different Wikidata items, unless one lists the other", () => {
    const wd = (id: string, alsoIds: string[] = []): Partial<Drone> => ({
      reference: ref(id, alsoIds),
    });
    expect(same(wd("Q1"), wd("Q2")).d.blocks.join()).toMatch(/different Wikidata/);
    expect(same(wd("Q1", ["Q2"]), wd("Q2")).d.pass).toBe(true);
    expect(same(wd("Q1"), {}).d.pass).toBe(true);
  });

  it("refuses designations that differ by number unless a report equates them", () => {
    const a = drone("a", "Shahed-136");
    const b = drone("b", "Shahed-238");
    const wiki = ref("Q9");
    const [wa, wb] = [
      drone("a", "Shahed-136", { reference: wiki }),
      drone("b", "Shahed-238", { reference: wiki }),
    ];
    expect(gate(wa, wb, [wa, wb]).blocks.join()).toMatch(/differ by number/);
    // Lifted only on the equivalence reason's bar: two sources and no rival.
    expect(gate(a, b, [a, b], twoSources).blocks.join()).toBe("");
    expect(gate(a, b, [a, b], twoSources).pass).toBe(true);
    const one = gate(a, b, [a, b], { ...twoSources, equivalenceSources: 1 });
    expect(one.pass).toBe(false);
    expect(one.blocks.join()).toMatch(/differ by number/);
    const rival = gate(a, b, [a, b], { ...twoSources, rivalSources: 1 });
    expect(rival.pass).toBe(false);
    expect(rival.blocks.join()).toMatch(/differ by number/);
    expect(numbersConflict(["Shahed-136"], ["Shahed-238"])).toBe(true);
    expect(numbersConflict(["Shahed-136"], ["Geran-2"])).toBe(false);
    expect(numbersConflict(["Shahed-136"], ["Шахед-136"])).toBe(false);
    expect(numbersConflict(["Hammer"], ["Hammer 250"])).toBe(false);
    expect(numbersConflict(["Shahed-136", "Shahed-131"], ["Shahed-131"])).toBe(false);
    expect(designationOf("Orlan-10").numbers).toEqual(["10"]);
  });

  it("refuses a family entry, and entries of different system classes", () => {
    expect(same({ systemClass: "family" }).d.blocks.join()).toMatch(/family/);
    expect(same({ systemClass: "platform" }, { systemClass: "effector" }).d.pass).toBe(false);
    expect(same({ systemClass: "platform" }, { systemClass: "platform" }).d.pass).toBe(true);
  });

  it("refuses an analyst-confirmed origin that contradicts the other side", () => {
    const confirmed = { origin: "IR", turnedDown: [], at: "2026-03-01", by: "analyst" as const };
    const { d } = same({ originReview: confirmed }, { origin: "RU" });
    expect(d.pass).toBe(false);
    expect(d.blocks.join()).toMatch(/analyst-confirmed origin/);
    expect(same({ originReview: confirmed }, { origin: "??" }).d.pass).toBe(true);
  });

  it("checks every member of a merged group, not only its head", () => {
    const head = drone("a", "Shahed-136");
    const member = drone("m", "Shahed 131", {
      mergedInto: "a",
      mergedAt: "2026-02-01",
      distinctFrom: ["b"],
    });
    const b = drone("b", "Geran-2");
    const stored = [head, member, b];
    const [view] = catalogueView(stored).filter((d) => d.id === "a");
    expect(gate(view!, b, stored, twoSources).blocks.join()).toMatch(/different system/);
  });
});

describe("blocks a catalogue-only reason cannot carry", () => {
  const apart = (id: string, name: string, over: Partial<Drone>, base: number) =>
    drone(id, name, {
      ...over,
      specs: [speed(claim(`${id}1`, base, "A"), claim(`${id}2`, base + 10, "B"))],
    });

  it("refuses a shared Wikidata item when well-sourced figures are far apart, unless reports equate the names", () => {
    const a = apart("a", "Lancet", { reference: ref("Q9") }, 100);
    const b = apart("b", "Izdeliye 52", { reference: ref("Q9") }, 900);
    const alone = gate(a, b, [a, b]);
    expect(alone.pass).toBe(false);
    expect(alone.blocks.join()).toMatch(/consensus figures differ.*no report equates/);
    // Only the reports can lift it, so they are worth reading.
    expect(needsSupport(a, b, { stored: [a, b] })).toBe(true);
    const backed = gate(a, b, [a, b], twoSources);
    expect(backed.pass).toBe(true);
    expect(backed.cautions.join()).toMatch(/consensus figures differ/);
  });
});

describe("cautions", () => {
  const ok = (a: Drone, b: Drone) => gate(a, b, [a, b], twoSources);

  it("marks a pass whose consensus figures are far apart on a measure both have two sources for", () => {
    const a = drone("a", "Shahed-136", {
      specs: [speed(claim("c1", 100, "A"), claim("c2", 110, "B"))],
    });
    const b = drone("b", "Geran-2", {
      specs: [speed(claim("c3", 900, "C"), claim("c4", 950, "D"))],
    });
    const d = ok(a, b);
    expect(d.pass).toBe(true);
    expect(d.cautions.join()).toMatch(/consensus figures differ/);
    const close = drone("b", "Geran-2", {
      specs: [speed(claim("c3", 105, "C"), claim("c4", 115, "D"))],
    });
    expect(ok(a, close).cautions).toEqual([]);
    const thin = drone("b", "Geran-2", { specs: [speed(claim("c3", 900, "C"))] });
    expect(ok(a, thin).cautions).toEqual([]);
  });

  it("marks different domains and flight profiles, and a large or long group", () => {
    const a = drone("a", "Shahed-136", { domain: "Air", flightProfile: "ballistic" });
    const b = drone("b", "Geran-2", { domain: "Sea" });
    expect(ok(a, b).cautions.join()).toMatch(/different domains/);
    expect(ok(a, drone("b", "Geran-2", { domain: "Multi" })).cautions).toEqual([]);

    const many = Array.from({ length: 201 }, (_, i) => claim(`m${i}`, 100, `S${i}`));
    const big = drone("a", "Shahed-136", { specs: [speed(...many)] });
    expect(ok(big, drone("b", "Geran-2")).cautions.join()).toMatch(/joins 201 claims/);

    const members = [1, 2, 3].map((i) =>
      drone(`m${i}`, `Old ${i}`, { mergedInto: "a", mergedAt: `2026-02-0${i}` }),
    );
    const head = drone("a", "Shahed-136");
    const stored = [head, ...members, drone("b", "Geran-2")];
    const view = catalogueView(stored);
    expect(gate(view[0]!, view[1]!, stored, twoSources).cautions.join()).toMatch(/group of 5/);
  });
});

describe("candidates and keeper", () => {
  it("lists duplicate suggestions, shared Wikidata items, same_as proposals and family merges", () => {
    const w1 = drone("w1", "Alpha", { reference: ref("Q5") });
    const w2 = drone("w2", "Bravo", { reference: ref("Q5") });
    const s1 = drone("s1", "Charlie", {
      identityReview: {
        at: "",
        claims: 0,
        posts: 0,
        aliases: 0,
        relations: [{ kind: "same_as", other: "Delta", otherId: "s2", quote: "q", postId: "p" }],
      },
    });
    const s2 = drone("s2", "Delta");
    const alone = drone("z", "Zulu");
    const pairs = mergeCandidates([w1, w2, s1, s2, alone]);
    const keys = pairs.map((p) => [p.a.id, p.b.id].sort().join("|"));
    expect(keys).toEqual(["s1|s2", "w1|w2"]);
    expect(pairs.find((p) => p.a.id.startsWith("w"))?.sources.join()).toMatch(/Wikidata item Q5/);
  });

  it("never pairs two entries of one group, and reads same_as through a donor id", () => {
    const head = drone("a", "Shahed-136");
    const donor = drone("d", "Geran-2", { mergedInto: "a", mergedAt: "2026-02-01" });
    const other = drone("o", "Other", {
      identityReview: {
        at: "",
        claims: 0,
        posts: 0,
        aliases: 0,
        relations: [{ kind: "same_as", other: "Geran-2", otherId: "d", quote: "q", postId: "p" }],
      },
    });
    const view = catalogueView([head, donor, other]);
    const pairs = mergeCandidates(view);
    expect(pairs.map((p) => [p.a.id, p.b.id].sort().join("|"))).toEqual(["a|o"]);
  });

  it("keeps the entry with more claims, then the older, then the lower id", () => {
    const rich = drone("z", "Z", { specs: [speed(claim("1", 1, "A"), claim("2", 2, "B"))] });
    const poor = drone("a", "A", { specs: [speed(claim("3", 3, "C"))] });
    expect(chooseKeeper(poor, rich).keep.id).toBe("z");
    const old = drone("m", "M", { createdAt: "2025-01-01T00:00:00.000Z" });
    const young = drone("b", "B", { createdAt: "2026-01-01T00:00:00.000Z" });
    expect(chooseKeeper(young, old).keep.id).toBe("m");
    expect(chooseKeeper(drone("y", "Y"), drone("x", "X")).keep.id).toBe("x");
  });

  it("asks for the reports only when they can change the answer", () => {
    const a = drone("a", "Shahed-136");
    const b = drone("b", "Geran-2");
    expect(needsSupport(a, b, { stored: [a, b] })).toBe(true);
    const blocked = drone("b", "Geran-2", { distinctFrom: ["a"] });
    expect(needsSupport(a, blocked, { stored: [a, blocked] })).toBe(false);
    const [wa, wb] = [
      drone("a", "Alpha", { reference: ref("Q1") }),
      drone("b", "Beta", { reference: ref("Q1") }),
    ];
    expect(needsSupport(wa, wb, { stored: [wa, wb] })).toBe(false);
  });
});

describe("what to re-file when a merge is undone", () => {
  const filed = (id: string, quote: string, date: string, sourceId = `post-${id}`) =>
    claim(id, 100, "Outlet", { evidence: quote, date, sourceId });

  it("selects only claims filed after the merge whose quote names only the donor's names", () => {
    const keeper = drone("k", "Shahed-136", {
      specs: [
        speed(
          filed("old", "The Geran-2 flew at 100 km/h.", "2026-01-10"),
          filed("donor-only", "The Geran-2 flew at 100 km/h.", "2026-03-10"),
          filed("both", "Geran-2, also Shahed-136, flew at 100 km/h.", "2026-03-11"),
          filed("keeper-only", "The Shahed-136 flew at 100 km/h.", "2026-03-12"),
          filed("neither", "It flew at 100 km/h.", "2026-03-13"),
          claim("no-post", 100, "Outlet", {
            evidence: "The Geran-2 flew at 100 km/h.",
            date: "2026-03-14",
          }),
        ),
      ],
    });
    const donor = drone("d", "Geran-2");
    const targets = mergeRefileTargets([keeper, donor], "d", "k", "2026-03-01T00:00:00.000Z");
    expect(targets.claimIds).toEqual(["donor-only"]);
    expect(targets.dispatchIds).toEqual(["post-donor-only"]);
  });

  it("selects nothing without a merge time, or when the names are shared", () => {
    const keeper = drone("k", "Geran-2", {
      specs: [speed(filed("a", "The Geran-2 flew.", "2026-03-10"))],
    });
    const donor = drone("d", "Geran-2");
    expect(mergeRefileTargets([keeper, donor], "d", "k", "2026-03-01").dispatchIds).toEqual([]);
    expect(mergeRefileTargets([keeper, donor], "d", "k", undefined).dispatchIds).toEqual([]);
  });
});

describe("reports read under a donor's alias", () => {
  const alias = (name: string, over: Partial<AliasClaim> = {}): AliasClaim => ({
    id: `alias-${name}`,
    alias: name,
    status: "verified",
    firstSeen: "2026-01-01T00:00:00.000Z",
    ...over,
  });

  it("searches only verified, distinctive aliases the keeper does not already answer to", () => {
    const keep = drone("k", "Shahed-136", { aliases: ["Geran-2"] });
    const donor = drone("d", "Lancet-3", {
      aliasClaims: [
        alias("Izdeliye 52"),
        alias("Geran-2"),
        alias("Lancet"),
        alias("Product 51", { status: "candidate" }),
        alias("Item 53", {
          status: "verified",
          review: { verdict: "rejected", at: "", by: "analyst" } as never,
        }),
        alias("Kub", { conflictWithDroneIds: ["x"] }),
        alias("Drone"),
      ],
    });
    expect(donorSearchAliases(keep, donor)).toEqual(["Izdeliye 52"]);
  });

  it("names the alias in the reason, and lifts a numbered block only for a numbered alias", () => {
    const keep = drone("k", "Lancet-3");
    const donor = drone("d", "Lancet-1");
    const viaNumbered = gate(keep, donor, [keep, donor], { ...twoSources, name: "Izdeliye 51" });
    expect(viaNumbered.pass).toBe(true);
    expect(viaNumbered.reasons.join()).toMatch(/"Izdeliye 51" \(a verified alias of Lancet-1\)/);
    expect(viaNumbered.evidence.readUnder).toBe("Izdeliye 51");
    const viaNickname = gate(keep, donor, [keep, donor], { ...twoSources, name: "Moped" });
    expect(viaNickname.pass).toBe(false);
    expect(viaNickname.blocks.join()).toMatch(/differ by number/);
  });
});

describe("designations (step 8)", () => {
  const legacy = (name: string, conflictWith?: string): AliasClaim => ({
    id: `alias-${name.toLowerCase().replace(/\W+/g, "")}`,
    alias: name,
    kind: "legacy",
    status: "verified",
    firstSeen: "2026-01-01T00:00:00.000Z",
    ...(conflictWith ? { conflictWithDroneIds: [conflictWith] } : {}),
  });

  it("never merges a system into a numbered model of it on a stored alias (LOCUST, LOCUST X3)", () => {
    // The live case: the seed gave LOCUST X3 the older system's own name as an alias, already
    // flagged as a conflict with that entry, and the loop merged the two on it.
    const x3 = drone("locust-x3", "LOCUST X3", {
      aliases: ["LOCUST® Laser Weapon System"],
      aliasClaims: [legacy("LOCUST® Laser Weapon System", "locust")],
    });
    const locust = drone("locust", "LOCUST® Laser Weapon System", { domain: "Land" });
    const d = gate(x3, locust, [x3, locust]);
    expect(d.pass).toBe(false);
    expect(d.reasons).toEqual([]);
    expect(d.evidence.storedAlias).toBeUndefined();
    expect(d.blocks).toContain("one name is the bare base and the other a numbered model of it");
    expect(needsSupport(x3, locust, { stored: [x3, locust] })).toBe(false);
  });

  it("does not lift the base-and-model block on reports equating the names", () => {
    const a = drone("lancet-3", "Lancet-3");
    const b = drone("lancet", "Lancet");
    expect(gate(a, b, [a, b], twoSources).blocks).toContain(
      "one name is the bare base and the other a numbered model of it",
    );
  });

  it("still takes a stored alias without a conflict as a reason", () => {
    const a = drone("a", "Geran-2", { aliasClaims: [legacy("Герань-2")] });
    const b = drone("b", "Герань-2");
    expect(gate(a, b, [a, b]).evidence.storedAlias).toBe("Герань-2");
  });

  it("blocks another modification of the same model unless two sources equate them", () => {
    const a = drone("lancet-3", "Lancet-3", { aliasClaims: [legacy("Lancet-3M")] });
    const b = drone("lancet-3m", "Lancet-3M");
    expect(gate(a, b, [a, b]).blocks.some((x) => x.startsWith("the designations differ"))).toBe(
      true,
    );
    expect(gate(a, b, [a, b], twoSources).blocks).toEqual([]);
  });
});

describe("a designation and the same with its nickname", () => {
  const alias = (name: string): AliasClaim => ({
    id: `alias-${name.toLowerCase()}`,
    alias: name,
    status: "verified",
    kind: "legacy",
    firstSeen: "2026-01-01T00:00:00.000Z",
  });
  const flamingo = drone("fp-5-flamingo", "FP-5 Flamingo");

  it("are one name when the nickname is a verified alias of the plain one", () => {
    for (const nickname of ["Flamingo", "Фламинго"]) {
      const plain = drone("fp-5", "FP-5", { aliasClaims: [alias(nickname)] });
      const d = gate(plain, flamingo, [plain, flamingo]);
      expect(d.pass).toBe(true);
      expect(d.evidence.sameName).toContain("FP-5 Flamingo");
    }
  });

  it("are a modification when no alias says otherwise, or the countries differ", () => {
    const bare = drone("fp-5", "FP-5");
    expect(gate(bare, flamingo, [bare, flamingo]).pass).toBe(false);
    const other = drone("fp-5", "FP-5", { origin: "UA", aliasClaims: [alias("Flamingo")] });
    expect(gate(other, flamingo, [other, flamingo]).pass).toBe(false);
    // A system and its missile: the plain name has no number.
    const patriot = drone("patriot", "Patriot", { aliasClaims: [alias("PAC-3")] });
    const missile = drone("pac-3", "Patriot PAC-3");
    expect(gate(patriot, missile, [patriot, missile]).pass).toBe(false);
  });

  it("are two systems when the added word tells systems apart", () => {
    const pass = (plain: Drone, full: Drone, ...others: Drone[]) =>
      gate(plain, full, [plain, full, ...others]).pass;
    const known = (id: string, name: string, nickname: string) =>
      drone(id, name, { aliasClaims: [alias(nickname)] });
    // Version letters stored as an alias.
    expect(pass(known("a", "PAC-3", "MSE"), drone("b", "PAC-3 MSE"))).toBe(false);
    expect(pass(known("a", "Shahed-136", "B"), drone("b", "Shahed-136B"))).toBe(false);
    // Another entry adds another word, or another letter, to the same designation.
    const kover = [known("a", "S-71", "Kover"), drone("b", "S-71 Kover")] as const;
    expect(pass(...kover)).toBe(true);
    expect(pass(...kover, drone("c", "S-710"))).toBe(true);
    expect(pass(...kover, drone("c", "S-71 Monochrom"))).toBe(false);
    expect(pass(...kover, drone("c", "S-71M"))).toBe(false);
    // Another entry answers to the nickname.
    expect(pass(...kover, known("c", "KH-1", "Kover"))).toBe(false);
    expect(pass(...kover, drone("c", "Kover"))).toBe(false);
  });

  it("keep the modification block when another reason would merge them across two countries", () => {
    const plain = drone("fp-5", "FP-5", {
      origin: "RU",
      aliasClaims: [alias("Flamingo"), alias("FP-5 Flamingo")],
    });
    const full = drone("fp-5-flamingo", "FP-5 Flamingo", { origin: "UA" });
    const d = gate(plain, full, [plain, full]);
    expect(d.reasons.length).toBeGreaterThan(0);
    expect(d.pass).toBe(false);
  });
});
