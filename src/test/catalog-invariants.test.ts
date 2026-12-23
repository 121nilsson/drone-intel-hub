import { describe, expect, it } from "vitest";
import { catalogInvariants, type Violation } from "@/entities/drone/catalog-invariants";
import { catalogueView } from "@/entities/drone/identity-group";
import { outletKey } from "@/entities/source/outlet-record";
import type {
  AliasClaim,
  Drone,
  MergeAutoDecision,
  RelationAutoDecision,
  SystemRelationClaim,
} from "@/entities/drone/types";

const T1 = "2026-12-01T00:00:00.000Z";
const T2 = "2026-12-02T00:00:00.000Z";
const T3 = "2026-12-03T00:00:00.000Z";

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

const analyst = { verdict: "confirmed", by: "analyst", at: T1 } as const;
const aliasClaim = (alias: string, how: "auto" | "analyst" | "legacy", at = T1): AliasClaim => ({
  id: `alias-${alias.toLowerCase().replace(/\W/g, "")}`,
  alias,
  status: "verified",
  firstSeen: T1,
  ...(how === "auto"
    ? { auto: { at, reports: 4, equivalenceSources: 2, rivalSources: 0, quotes: [] } }
    : how === "analyst"
      ? { review: { verdict: "confirmed", at, by: "analyst" } as const }
      : { kind: "legacy" as const }),
});
const variantOf = (parent: string, how: "auto" | "analyst", at = T1): SystemRelationClaim => ({
  id: `rel-${parent}-variant_of`,
  targetSystemId: parent,
  kind: "variant_of",
  status: "verified",
  date: at,
  ...(how === "auto"
    ? {
        auto: {
          at,
          reports: 3,
          sources: 2,
          conflictSources: 0,
          quotes: [],
        } satisfies RelationAutoDecision,
      }
    : { review: analyst }),
});
const autoMerge = (into: string, at: string): Partial<Drone> => ({
  mergedInto: into,
  mergedAt: at,
  mergedBy: "auto",
  mergeAuto: {
    at,
    into,
    reasons: ["same Wikidata item"],
    evidence: { equivalenceSources: 0, rivalSources: 0, quotes: [] },
    evidenceCount: 1,
    cautions: [],
  } satisfies MergeAutoDecision,
});
const analystMerge = (into: string, at: string): Partial<Drone> => ({
  mergedInto: into,
  mergedAt: at,
  mergedBy: "analyst",
});

const check = (stored: Drone[], name: Violation["invariant"]) =>
  catalogInvariants(stored, catalogueView(stored)).filter((v) => v.invariant === name);

describe("alias in one identity group", () => {
  const holder = (id: string, how: "auto" | "analyst" | "legacy", at?: string, over = {}) =>
    drone(id, id.toUpperCase(), { aliasClaims: [aliasClaim("Geran-2", how, at)], ...over });

  it("flags a verified alias in two groups and blames the newest automatic approval", () => {
    const [v] = check([holder("a", "auto", T1), holder("b", "auto", T2)], "alias_one_group");
    expect(v).toMatchObject({
      targets: ["a", "b"],
      owner: { kind: "alias", droneId: "b", claimId: "alias-geran2" },
    });
  });

  it("blames the automatic approval when the other holder is an analyst's or a legacy alias", () => {
    for (const other of ["analyst", "legacy"] as const) {
      const [v] = check([holder("a", other), holder("b", "auto", T2)], "alias_one_group");
      expect(v!.owner).toMatchObject({ kind: "alias", droneId: "b" });
    }
  });

  it("is not a violation inside one merge group, and has no owner when analysts made it", () => {
    const grouped = [holder("a", "auto"), holder("b", "auto", T2, analystMerge("a", T2))];
    expect(check(grouped, "alias_one_group")).toEqual([]);
    const [v] = check([holder("a", "analyst"), holder("b", "analyst")], "alias_one_group");
    expect(v).toBeDefined();
    expect(v!.owner).toBeUndefined();
  });

  it("ignores a name that is never read as the entry's, and says where an open one stands", () => {
    const month = ["a", "b"].map((id) =>
      drone(id, id.toUpperCase(), { aliasClaims: [aliasClaim("Февраль", "legacy")] }),
    );
    expect(check(month, "alias_one_group")).toEqual([]);
    const open = [holder("a", "legacy"), holder("b", "legacy")];
    expect(check(open, "alias_one_group")[0]!.detail).toMatch(/A, B; the alias loop has not read/);
    open[0]!.aliasClaims![0]!.nameCheckedAt = T2;
    expect(check(open, "alias_one_group")[0]!.detail).toMatch(/read on 2026-12-02, and neither/);
  });

  it("reads a merged entry's alias the way its keeper does", () => {
    // "F-35" is the bare family name on F-35A and files nothing there; under a keeper called
    // Lightning it does, so the clash is real.
    const donor = (into?: string) =>
      drone("a", "F-35A", {
        aliasClaims: [aliasClaim("F-35", "legacy")],
        ...(into ? analystMerge(into, T2) : {}),
      });
    const other = drone("b", "Bravo", { aliasClaims: [aliasClaim("F-35", "legacy")] });
    expect(check([donor(), other], "alias_one_group")).toEqual([]);
    expect(check([donor("k"), drone("k", "Lightning"), other], "alias_one_group")).toHaveLength(1);
  });

  it("skips an approval that was already withdrawn or that an analyst has ruled on", () => {
    const withdrawn = aliasClaim("Geran-2", "auto", T2);
    withdrawn.auto!.revokedAt = T3;
    const reviewed = { ...aliasClaim("Geran-2", "auto", T2), review: analyst };
    for (const claim of [withdrawn, reviewed]) {
      const [v] = check(
        [holder("a", "legacy"), drone("b", "B", { aliasClaims: [claim] })],
        "alias_one_group",
      );
      expect(v!.owner).toBeUndefined();
    }
  });
});

describe("relations without a problem", () => {
  it("flags a cycle and blames the newest automatic relation in it", () => {
    const stored = [
      drone("a", "Alpha", { relations: [variantOf("b", "auto", T1)] }),
      drone("b", "Beta", { relations: [variantOf("a", "auto", T2)] }),
    ];
    const found = check(stored, "relation_problem");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      targets: ["a", "b"],
      owner: { kind: "relation", droneId: "b", claimId: "rel-a-variant_of" },
    });
  });

  it("flags a second family and blames the automatic relation, never the analyst's", () => {
    const stored = [
      drone("a", "Alpha", {
        relations: [variantOf("b", "analyst", T1), variantOf("c", "auto", T2)],
      }),
      drone("b", "Beta"),
      drone("c", "Gamma"),
    ];
    const found = check(stored, "relation_problem");
    expect(found).toHaveLength(1);
    expect(found[0]!.owner).toEqual({
      kind: "relation",
      droneId: "a",
      claimId: "rel-c-variant_of",
    });
  });

  it("finds nothing in a plain family, and nothing to blame when analysts made the cycle", () => {
    const plain = [
      drone("a", "Alpha", { relations: [variantOf("b", "auto")] }),
      drone("b", "Beta"),
    ];
    expect(check(plain, "relation_problem")).toEqual([]);
    const byAnalyst = [
      drone("a", "Alpha", { relations: [variantOf("b", "analyst")] }),
      drone("b", "Beta", { relations: [variantOf("a", "analyst")] }),
    ];
    const [v] = check(byAnalyst, "relation_problem");
    expect(v).toBeDefined();
    expect(v!.owner).toBeUndefined();
  });
});

describe("no distinct pair in one merge group", () => {
  it("blames the automatic merge that joined them", () => {
    const stored = [
      drone("a", "Alpha", { distinctFrom: ["b"] }),
      drone("b", "Beta", autoMerge("a", T2)),
    ];
    const [v] = check(stored, "distinct_in_group");
    expect(v).toMatchObject({ targets: ["a", "b"], owner: { kind: "merge", droneId: "b" } });
  });

  it("blames the newest automatic merge on the way between the two", () => {
    // c joined b (T3), b joined a (T2): the pair a and c is one group through both merges.
    const stored = [
      drone("a", "Alpha", { distinctFrom: ["c"] }),
      drone("b", "Beta", autoMerge("a", T2)),
      drone("c", "Gamma", autoMerge("b", T3)),
    ];
    expect(check(stored, "distinct_in_group")[0]!.owner).toEqual({ kind: "merge", droneId: "c" });
  });

  it("has no owner when an analyst merged them", () => {
    const stored = [
      drone("a", "Alpha", { distinctFrom: ["b"] }),
      drone("b", "Beta", analystMerge("a", T2)),
    ];
    const [v] = check(stored, "distinct_in_group");
    expect(v).toBeDefined();
    expect(v!.owner).toBeUndefined();
  });

  it("finds nothing when the pair is in two groups", () => {
    expect(
      check(
        [drone("a", "Alpha", { distinctFrom: ["b"] }), drone("b", "Beta")],
        "distinct_in_group",
      ),
    ).toEqual([]);
  });
});

describe("no variant link inside one merge group", () => {
  it("flags a legacy link and blames the automatic merge", () => {
    const stored = [
      drone("a", "Alpha"),
      drone("b", "Beta", { variantOfId: "a", ...autoMerge("a", T2) }),
    ];
    const [v] = check(stored, "variant_in_group");
    expect(v).toMatchObject({ targets: ["a", "b"], owner: { kind: "merge", droneId: "b" } });
  });

  it("blames an automatic relation when the merge was an analyst's", () => {
    const stored = [
      drone("a", "Alpha"),
      drone("b", "Beta", { relations: [variantOf("a", "auto", T2)], ...analystMerge("a", T3) }),
    ];
    expect(check(stored, "variant_in_group")[0]!.owner).toEqual({
      kind: "relation",
      droneId: "b",
      claimId: "rel-a-variant_of",
    });
  });

  it("blames the newer of an automatic merge and an automatic relation", () => {
    const stored = [
      drone("a", "Alpha"),
      drone("b", "Beta", { relations: [variantOf("a", "auto", T3)], ...autoMerge("a", T2) }),
    ];
    expect(check(stored, "variant_in_group")[0]!.owner).toMatchObject({ kind: "relation" });
  });

  it("has no owner when analysts made both", () => {
    const stored = [
      drone("a", "Alpha"),
      drone("b", "Beta", { relations: [variantOf("a", "analyst")], ...analystMerge("a", T2) }),
    ];
    const [v] = check(stored, "variant_in_group");
    expect(v).toBeDefined();
    expect(v!.owner).toBeUndefined();
  });
});

describe("a stored origin has a supporting report", () => {
  const claim = (country: string, i: number) => ({
    country,
    source: `s${i}`,
    candidateId: `c${i}`,
    at: T1,
  });
  const fill = {
    at: T2,
    previous: "??",
    origin: "IR",
    reports: 2,
    sources: ["s0", "s1"],
  };

  it("flags an origin none of the reports gives and blames the automatic fill", () => {
    const stored = [
      drone("a", "Alpha", { originClaims: [claim("RU", 0), claim("RU", 1)], originAuto: fill }),
    ];
    const [v] = check(stored, "origin_unsupported");
    expect(v).toMatchObject({ targets: ["a"], owner: { kind: "origin", droneId: "a" } });
  });

  it("skips an origin a report gives, an analyst's origin, and an entry with no origin reports", () => {
    expect(
      check([drone("a", "Alpha", { originClaims: [claim("IR", 0)] })], "origin_unsupported"),
    ).toEqual([]);
    expect(
      check(
        [
          drone("a", "Alpha", {
            originClaims: [claim("RU", 0)],
            originReview: { origin: "IR", turnedDown: [], at: T1, by: "analyst" },
          }),
        ],
        "origin_unsupported",
      ),
    ).toEqual([]);
    expect(check([drone("a", "Alpha", { originAuto: fill })], "origin_unsupported")).toEqual([]);
  });

  it("skips an origin the entry was imported with, and one its maker's other systems share", () => {
    const reports = { originClaims: [claim("RU", 0)] };
    const imported = drone("a", "Alpha", {
      ...reports,
      reference: { importedAt: "2026-01-01T00:00:00.000Z" } as NonNullable<Drone["reference"]>,
    });
    expect(check([imported], "origin_unsupported")).toEqual([]);
    // Two sources that all give one other country: the import may be the wrong one, so it shows.
    const against = { ...imported, originClaims: [claim("UA", 0), claim("UA", 1)] };
    const [shown] = check([against], "origin_unsupported");
    expect(shown!.detail).toMatch(/imported with origin IR, and all 2 independent sources .* UA/);
    expect(shown!.owner).toBeUndefined();
    const split = { ...imported, originClaims: [claim("UA", 0), claim("UA", 1), claim("RU", 2)] };
    expect(check([split], "origin_unsupported")).toEqual([]);
    // Linked to its card later: the card did not bring the origin.
    const linked = {
      ...imported,
      reference: { importedAt: T1 } as NonNullable<Drone["reference"]>,
    } as Drone;
    expect(check([linked], "origin_unsupported")).toHaveLength(1);
    const made = (id: string, over = {}) =>
      drone(id, id, { manufacturer: "Acme Defence", ...over });
    const maker = [made("a", reports), made("b"), made("c"), made("d")];
    expect(check(maker, "origin_unsupported")).toEqual([]);
    expect(check([maker[0]!], "origin_unsupported")).toHaveLength(1);
  });

  it("has no owner when the system did not fill it", () => {
    const [v] = check(
      [drone("a", "Alpha", { originClaims: [claim("RU", 0)] })],
      "origin_unsupported",
    );
    expect(v).toBeDefined();
    expect(v!.owner).toBeUndefined();
  });

  it("blames a fill whose two reports are one source, and leaves one with two sources", () => {
    const filled = (claims: ReturnType<typeof claim>[]) => [
      drone("a", "Alpha", { origin: "IR", originClaims: claims, originAuto: fill }),
    ];
    expect(check(filled([claim("IR", 0), claim("IR", 1)]), "origin_unsupported")).toEqual([]);
    // The same outlet twice is one source.
    const twice = filled([
      { ...claim("IR", 0), source: "Outlet · https://o.example/1" },
      { ...claim("IR", 1), source: "Outlet · https://o.example/2" },
    ]);
    const [v] = check(twice, "origin_unsupported");
    // The fill was made while reports were counted: taking it back is a recount.
    expect(v).toMatchObject({
      targets: ["a"],
      owner: { kind: "origin", droneId: "a", recount: true },
    });
    expect(v!.detail).toMatch(/1 independent source\(s\) give it where a fill needs 2/);
    // One made under today's count that lost a source is the loop's own to answer for.
    const counted = twice.map((d) => ({
      ...d,
      originAuto: { ...d.originAuto!, counted: "sources" as const },
    }));
    expect(check(counted, "origin_unsupported")[0]!.owner).toEqual({
      kind: "origin",
      droneId: "a",
    });
    // An automatic change of a stored country is not judged: taking it back restores a country
    // no report gives.
    const changed = twice.map((d) => ({
      ...d,
      originAuto: { ...d.originAuto!, previous: "RU" },
    }));
    expect(check(changed, "origin_unsupported")).toEqual([]);
    // One a clear majority decided is judged by the majority it must keep.
    const sided = (ir: number, ru: number) =>
      filled([
        ...Array.from({ length: ir }, (_, i) => claim("IR", i)),
        ...Array.from({ length: ru }, (_, i) => claim("RU", 100 + i)),
      ]).map((d) => ({
        ...d,
        originAuto: {
          ...d.originAuto!,
          previous: "RU",
          counted: "sources" as const,
          against: 1,
        },
      }));
    expect(check(sided(6, 2), "origin_unsupported")).toEqual([]);
    const [lost] = check(sided(5, 2), "origin_unsupported");
    expect(lost!.owner).toEqual({ kind: "origin", droneId: "a" });
    // The reports of an entry merged into it count too.
    const donor = drone("b", "Beta", {
      origin: "RU",
      mergedInto: "a",
      originClaims: [claim("RU", 200), claim("RU", 201)],
    });
    const [merged] = check([...sided(6, 2), donor], "origin_unsupported");
    expect(merged!.detail).toMatch(/IR 6, RU 4 independent/);
    expect(lost!.detail).toMatch(/no longer bear that out: IR 5, RU 2/);
    // With the run's context, an outlet known only through gap-collected posts is no witness.
    const gap = filled([
      { ...claim("IR", 0), source: "Outlet · https://o.example/1" },
      { ...claim("IR", 1), source: "Found · https://found.example/2" },
    ]);
    expect(check(gap, "origin_unsupported")).toEqual([]);
    const view = catalogueView(gap);
    const withContext = catalogInvariants(gap, view, {
      origin: { ctx: { gapOnly: new Set([outletKey("Found")]) } },
    }).filter((x) => x.invariant === "origin_unsupported");
    expect(withContext).toHaveLength(1);
    // An analyst's origin is never the system's to take back.
    const decided = [
      {
        ...twice[0]!,
        originReview: { origin: "IR", turnedDown: [], at: T1, by: "analyst" as const },
      },
    ];
    expect(check(decided, "origin_unsupported")).toEqual([]);
  });
});

describe("two canonical names with one phonetic key", () => {
  it("reports them with no owner", () => {
    const [v] = check(
      [drone("a", "Shahed-136"), drone("b", "Shahed 136"), drone("c", "Lancet")],
      "phonetic_twin",
    );
    expect(v).toMatchObject({ targets: ["a", "b"] });
    expect(v!.owner).toBeUndefined();
  });

  it("is quiet when the pair is marked distinct, and for names of one merge group", () => {
    expect(
      check(
        [drone("a", "Shahed-136", { distinctFrom: ["b"] }), drone("b", "Shahed 136")],
        "phonetic_twin",
      ),
    ).toEqual([]);
    expect(
      check(
        [drone("a", "Shahed-136"), drone("b", "Shahed 136", analystMerge("a", T1))],
        "phonetic_twin",
      ),
    ).toEqual([]);
  });
});

describe("a clean catalogue", () => {
  it("has no violation", () => {
    expect(
      catalogInvariants(
        [drone("a", "Alpha"), drone("b", "Beta", { relations: [variantOf("a", "auto")] })],
        [drone("a", "Alpha"), drone("b", "Beta", { relations: [variantOf("a", "auto")] })],
      ),
    ).toEqual([]);
  });
});
