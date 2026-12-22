import { describe, expect, it } from "vitest";
import { duplicateGroups } from "@/entities/drone/duplicates";
import { duplicateGroupStandings, duplicateStanding } from "@/entities/drone/duplicate-standing";
import { mergeGate, type MergeContext } from "@/entities/drone/merge-gate";
import type { AliasClaim, Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import notTwins from "./fixtures/merge-not-twins.json";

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

const gate = (a: Drone, b: Drone, extra: Partial<MergeContext> = {}) =>
  mergeGate(a, b, { stored: [a, b], ...extra });

const speed = (base: number): SpecAttribute => ({
  key: "speed",
  label: "Speed",
  unit: "km/h",
  discoveredBy: "ai",
  claims: [base, base + 5].map(
    (value, i) =>
      ({
        id: `c${base}${i}`,
        value,
        raw: `${value} km/h`,
        source: `S${i}`,
        date: "2026-02-01",
      }) as SpecClaim,
  ),
});

const twoSources = {
  reports: 3,
  equivalenceSources: 2,
  rivalSources: 0,
  quotes: [{ postId: "p1", passage: "a is b" }],
};

describe("the same name in another spelling as a merge reason", () => {
  it("passes on the same key when both origins are known and equal", () => {
    const d = gate(drone("a", "Lancet-3"), drone("b", "Ланцет-3"));
    expect(d.pass).toBe(true);
    expect(d.reasons.join()).toMatch(/one name in another spelling.*both from IR/);
    expect(d.cautions).toEqual([]);
    expect(d.evidence.sameName).toMatch(/Lancet-3/);
    expect(d.evidence.evidenceCount).toBe(1);
    expect(gate(drone("a", "Shahed 136"), drone("b", "Shahed-136")).pass).toBe(true);
  });

  it("passes with a caution when an origin is unknown, and not when two known origins differ", () => {
    for (const unknown of ["??", ""]) {
      const d = gate(drone("a", "Lancet-3"), drone("b", "Ланцет-3", { origin: unknown }));
      expect(d.pass).toBe(true);
      expect(d.cautions.join()).toMatch(/origin is unknown/);
    }
    const both = gate(
      drone("a", "Lancet-3", { origin: "??" }),
      drone("b", "Ланцет-3", { origin: "??" }),
    );
    expect(both.pass).toBe(true);
    const apart = gate(drone("a", "Lancet-3"), drone("b", "Ланцет-3", { origin: "UA" }));
    expect(apart).toMatchObject({ pass: false, reasons: [], blocks: [] });
  });

  it("reads the name and Cyrillic name, never an alias", () => {
    const viaAlias = gate(
      drone("a", "Falcon Strike", { aliases: ["Lancet-3"] }),
      drone("b", "Ланцет-3"),
    );
    expect(viaAlias.reasons).toEqual([]);
    const viaCyrillic = gate(
      drone("a", "Lancet-3"),
      drone("b", "Some Other Name", { cyrillic: "Ланцет-3" }),
    );
    expect(viaCyrillic.pass).toBe(true);
  });

  it("is never numbered siblings, a bare base and its model, or a modification", () => {
    expect(gate(drone("a", "Shahed-136"), drone("b", "Shahed-238")).reasons).toEqual([]);
    expect(gate(drone("a", "Lancet-3"), drone("b", "Lancet-3M")).reasons).toEqual([]);
    const model = gate(drone("a", "LOCUST"), drone("b", "LOCUST X3"));
    expect(model.reasons).toEqual([]);
    // "AIM-120" and its named variant are left to the reports (a modification word, no same key).
    expect(gate(drone("a", "AIM-120"), drone("b", "AIM-120 AMRAAM")).pass).toBe(false);
    // Too short a key.
    expect(gate(drone("a", "Ka-3"), drone("b", "Ка-3")).reasons).toEqual([]);
  });

  it("counts a plural", () => {
    const d = gate(drone("a", "Patriot"), drone("b", "Patriots"));
    expect(d.pass).toBe(true);
    expect(d.evidence.sameName).toBeDefined();
  });

  it("is outranked by every hard block", () => {
    const [a, b] = [drone("a", "Lancet-3"), drone("b", "Ланцет-3")];
    const blocked = (over: Partial<Drone>, other: Partial<Drone> = {}) =>
      gate({ ...a, ...over }, { ...b, ...other });
    expect(blocked({ systemClass: "family" }).pass).toBe(false);
    expect(blocked({ systemClass: "platform" }, { systemClass: "effector" }).pass).toBe(false);
    expect(blocked({ distinctFrom: ["b"] }).pass).toBe(false);
    expect(
      blocked({
        relations: [
          { id: "r", targetSystemId: "b", kind: "variant_of", status: "verified", date: "" },
        ],
      }).pass,
    ).toBe(false);
    expect(blocked({}, { reference: refOf("Q1") }).pass).toBe(true);
    expect(blocked({ reference: refOf("Q2") }, { reference: refOf("Q1") }).pass).toBe(false);
    expect(
      blocked({}, { mergeReview: { verdict: "rejected", with: "a", at: "x", by: "analyst" } }).pass,
    ).toBe(false);
    expect(blocked({ specs: [speed(100)] }, { specs: [speed(900)] }).blocks.join()).toMatch(
      /consensus figures differ/,
    );
    expect(
      blocked(
        {},
        {
          mergeAuto: {
            at: "x",
            into: "a",
            reasons: [],
            evidence: { equivalenceSources: 1, rivalSources: 0, quotes: [] },
            evidenceCount: 1,
            cautions: [],
            revokedAt: "2026-03-05T00:00:00Z",
          },
        },
      ).blocks.join(),
    ).toMatch(/earlier merge/);
  });
});

function refOf(id: string): NonNullable<Drone["reference"]> {
  return {
    wikidataId: id,
    alsoIds: [],
    lang: "en",
    title: id,
    revisionId: 1,
    url: `https://www.wikidata.org/wiki/${id}`,
    license: "CC BY-SA 4.0",
    importedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("distinctAuto", () => {
  const mark = { with: "b", at: "2026-12-11", by: "identity-jury" };
  it("keeps a pair out of the duplicate groups, like distinctFrom", () => {
    const [a, b] = [drone("a", "Lancet-3", { distinctAuto: [mark] }), drone("b", "Ланцет-3")];
    expect(duplicateGroups([a, b])).toEqual([]);
    expect(duplicateGroups([drone("a", "Lancet-3"), b])).toHaveLength(1);
    // From the other side, and through a third entry.
    const c = drone("c", "Lancet 3");
    expect(
      duplicateGroups([
        drone("a", "Lancet-3"),
        { ...b, distinctAuto: [{ ...mark, with: "a" }] },
        c,
      ]).map((g) => g.ids.sort()),
    ).toEqual([["a", "c"]]);
  });

  it("blocks the gate, even with the same name and two sources equating the names", () => {
    const a = drone("a", "Lancet-3", { distinctAuto: [mark] });
    const b = drone("b", "Ланцет-3");
    const d = gate(a, b, { support: twoSources });
    expect(d.pass).toBe(false);
    expect(d.blocks.join()).toMatch(/system's own review/);
    expect(gate(b, a).pass).toBe(false);
  });
});

describe("the jury reason", () => {
  const jury = {
    readers: ["claude", "gemini"],
    quotes: [{ postId: "p1", passage: "same system" }],
  };

  it("is a reason with a caution, and is kept as evidence", () => {
    const d = gate(drone("a", "Shahed-136"), drone("b", "Geran-2"), { jury });
    expect(d.pass).toBe(true);
    expect(d.reasons.join()).toMatch(/two readers of different model families/);
    expect(d.cautions.join()).toMatch(/two readers/);
    expect(d.evidence.jury).toEqual(jury);
    expect(d.evidence.evidenceCount).toBe(1);
  });

  it("needs two distinct readers and a quote", () => {
    const [a, b] = [drone("a", "Shahed-136"), drone("b", "Geran-2")];
    expect(gate(a, b, { jury: { ...jury, readers: ["claude", "claude"] } }).pass).toBe(false);
    expect(gate(a, b, { jury: { ...jury, quotes: [] } }).pass).toBe(false);
  });

  it("does not lift the numbered-sibling or the figures block", () => {
    const siblings = gate(drone("a", "Shahed-136"), drone("b", "Shahed-238"), { jury });
    expect(siblings.pass).toBe(false);
    expect(siblings.blocks.join()).toMatch(/differ by number/);
    const figures = gate(
      drone("a", "Shahed-136", { specs: [speed(100)] }),
      drone("b", "Geran-2", { specs: [speed(900)] }),
      { jury },
    );
    expect(figures.pass).toBe(false);
    expect(figures.blocks.join()).toMatch(/consensus figures differ/);
    // Two sources equating the names do lift both, as before.
    expect(
      gate(drone("a", "Shahed-136"), drone("b", "Shahed-238"), { jury, support: twoSources }).pass,
    ).toBe(true);
  });
});

describe("duplicateStanding", () => {
  const view = [
    drone("lancet-3", "Lancet-3"),
    drone("lanset-3", "Ланцет-3"),
    drone("shahed-136", "Shahed-136"),
    drone("shahed-238", "Shahed-238"),
    drone("hammer", "Hammer", { cyrillic: "Хаммер" }),
    drone("hammer-ua", "Hammer", { origin: "UA", cyrillic: "Хаммер" }),
    drone("nord", "Nordstrike", { reference: refOf("Q5") }),
    drone("nord-x", "Other Name", {
      reference: refOf("Q5"),
      distinctAuto: [{ with: "nord", at: "x", by: "j" }],
    }),
    drone("orlan", "Orlan", { systemClass: "family" }),
    drone("orlan-ru", "Орлан", { systemClass: "platform" }),
  ];
  const standings = duplicateStanding(view, view, { now: Date.parse("2026-12-11T00:00:00Z") });
  const of = (x: string, y: string) =>
    standings.find((s) => [s.a.id, s.b.id].sort().join() === [x, y].sort().join())!;

  it("calls the three standings", () => {
    expect(of("lancet-3", "lanset-3")).toMatchObject({
      standing: "merge_ready",
      keepId: "lancet-3",
      donorId: "lanset-3",
    });
    expect(of("lancet-3", "lanset-3").reason).toMatch(/one name in another spelling/);
    expect(of("hammer", "hammer-ua").standing).toBe("undecided");
    expect(of("hammer", "hammer-ua").reason).toMatch(/origins differ/);
    expect(of("nord", "nord-x").standing).toBe("kept_apart");
    expect(of("nord", "nord-x").reason).toMatch(/own review/);
  });

  it("keeps a numbered pair undecided for the reports to lift, and reads no support", () => {
    const s = standings.find((x) => x.a.id.startsWith("shahed") && x.b.id.startsWith("shahed"));
    // Numbered siblings are only suggested by the family audit or an alias; here none suggests it.
    expect(s).toBeUndefined();
    const a = drone("a", "Shahed-136", { reference: refOf("Q9") });
    const b = drone("b", "Shahed-238", { reference: refOf("Q9") });
    const [p] = duplicateStanding([a, b], [a, b]);
    expect(p).toMatchObject({ standing: "undecided", decision: { pass: false } });
    expect(p!.reason).toMatch(/differ by number/);
  });

  it("calls a bare base and its model kept apart", () => {
    const a = drone("a", "LOCUST", { reference: refOf("Q9") });
    const b = drone("b", "LOCUST X3", { reference: refOf("Q9") });
    expect(duplicateStanding([a, b], [a, b])[0]!.standing).toBe("kept_apart");
  });

  it("counts only the groups still open", () => {
    const { open, keptApart } = duplicateGroupStandings(view, view);
    const names = open.map((g) => g.group.ids.sort().join("|"));
    expect(names).toEqual(expect.arrayContaining(["lancet-3|lanset-3", "hammer|hammer-ua"]));
    // A family and its member are suggested as one name, answered, and so not counted.
    expect(names.join()).not.toMatch(/orlan/);
    expect(keptApart.map((p) => p.reason).join()).toMatch(/family entry/);
    expect(open.every((g) => g.pairs.length > 0)).toBe(true);
  });
});

describe("pairs that share a name and are not one system", () => {
  const entries = new Map(
    notTwins.entries.map((e) => [
      e.id,
      drone(e.id, e.name, {
        origin: e.origin,
        domain: e.domain as Drone["domain"],
        ...(e.cyrillic ? { cyrillic: e.cyrillic } : {}),
        ...(e.manufacturer ? { manufacturer: e.manufacturer } : {}),
        aliasClaims: (e.aliases ?? []).map(
          (alias, i) => ({ id: `${e.id}-${i}`, alias, status: "verified" }) as AliasClaim,
        ),
      }),
    ]),
  );
  const pairs = notTwins.pairs.map(([a, b]) => [entries.get(a!)!, entries.get(b!)!] as const);
  const stored = [...entries.values()];
  const byName = (a: Drone, b: Drone) => mergeGate(a, b, { stored }).evidence.sameName;

  it("never takes one of them for one name", () => {
    expect(pairs.length).toBeGreaterThanOrEqual(150);
    expect(pairs.flatMap(([a, b]) => byName(a, b) ?? [])).toEqual([]);
  });

  it("does not either when country and domain are recorded as the same", () => {
    const same = { origin: "RU", domain: "Air" as const };
    expect(pairs.flatMap(([a, b]) => byName({ ...a, ...same }, { ...b, ...same }) ?? [])).toEqual(
      [],
    );
  });
});
