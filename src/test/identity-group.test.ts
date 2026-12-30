import { describe, expect, it } from "vitest";
import {
  canonicalId,
  catalogueView,
  groupMembers,
  ownerOf,
  virtualEntry,
} from "@/entities/drone/identity-group";
import { aliasFold } from "@/entities/drone/alias-policy";
import { catalogNames } from "@/entities/drone/catalog-names";
import type { AliasClaim, Drone, DroneReference, SpecClaim } from "@/entities/drone/types";

const makeDrone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "??",
  operators: [],
  propulsion: "Unknown",
  summary: "Sample",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const ref = (wikidataId: string, alsoIds: string[] = []): DroneReference => ({
  wikidataId,
  alsoIds,
  lang: "en",
  title: wikidataId,
  revisionId: 1,
  url: `https://example.test/${wikidataId}`,
  license: "CC BY-SA 4.0",
  importedAt: "2026-01-01T00:00:00.000Z",
});

const claim = (id: string, value: number, over: Partial<SpecClaim> = {}): SpecClaim =>
  ({ id, value, source: "Outlet", ...over }) as SpecClaim;

const speed = (...claims: SpecClaim[]) => ({
  key: "max_speed",
  label: "Max speed",
  unit: "km/h",
  claims,
  discoveredBy: "analyst" as const,
});

const merged = (id: string, into: string, at = "2026-02-01T00:00:00.000Z") =>
  ({ mergedInto: into, mergedAt: at, mergedBy: "analyst" as const }) satisfies Partial<Drone>;

const byId = (list: Drone[]) => new Map(list.map((d) => [d.id, d]));

describe("canonicalId", () => {
  it("follows a chain, and stops at an entry that is not merged", () => {
    const list = [
      makeDrone("a", merged("a", "b")),
      makeDrone("b", merged("b", "c")),
      makeDrone("c"),
    ];
    expect(canonicalId("a", byId(list))).toBe("c");
    expect(canonicalId("c", byId(list))).toBe("c");
  });

  it("resolves a cycle to its lowest id and never loops", () => {
    const list = [
      makeDrone("a", merged("a", "b")),
      makeDrone("b", merged("b", "a")),
      makeDrone("t", merged("t", "b")),
    ];
    const index = byId(list);
    expect(canonicalId("a", index)).toBe("a");
    expect(canonicalId("b", index)).toBe("a");
    expect(canonicalId("t", index)).toBe("a");
  });

  it("ignores a target that does not exist, and a self-reference", () => {
    const list = [makeDrone("a", merged("a", "gone")), makeDrone("s", merged("s", "s"))];
    expect(canonicalId("a", byId(list))).toBe("a");
    expect(canonicalId("s", byId(list))).toBe("s");
  });
});

describe("groupMembers", () => {
  it("lists the canonical entry first, then donors oldest merge first, also through a chain", () => {
    const list = [
      makeDrone("k"),
      makeDrone("late", merged("late", "k", "2026-03-01")),
      makeDrone("early", merged("early", "k", "2026-02-01")),
      makeDrone("deep", merged("deep", "early", "2026-04-01")),
      makeDrone("other"),
    ];
    expect(groupMembers("deep", list).map((d) => d.id)).toEqual(["k", "early", "late", "deep"]);
    expect(groupMembers("other", list).map((d) => d.id)).toEqual(["other"]);
  });
});

describe("virtualEntry", () => {
  it("unions claims of one attribute, each claim once, and never throws on a conflicting record", () => {
    const keep = makeDrone("k", { specs: [speed(claim("c1", 100), claim("c2", 110))] });
    const donor = makeDrone("d", {
      ...merged("d", "k"),
      // c2 again with a different value, and a claim without an id.
      specs: [speed(claim("c2", 999), claim("c3", 120), { value: 130, source: "X" } as SpecClaim)],
    });
    const view = virtualEntry([keep, donor]);
    expect(view.specs).toHaveLength(1);
    const claims = view.specs[0]!.claims;
    expect(claims.map((c) => c.id)).toEqual(["c1", "c2", "c3", undefined]);
    expect(claims.find((c) => c.id === "c2")?.value).toBe(110);
    // The stored documents are untouched.
    expect(keep.specs[0]!.claims).toHaveLength(2);
    expect(donor.specs[0]!.claims).toHaveLength(3);
  });

  it("shows the reviewed copy of a claim two members hold, and of two verdicts the later one", () => {
    const rejected = {
      verdict: "rejected" as const,
      issue: "value" as const,
      at: "2026-03-01T00:00:00.000Z",
      by: "analyst" as const,
    };
    const confirmed = {
      verdict: "confirmed" as const,
      at: "2026-02-01T00:00:00.000Z",
      by: "analyst" as const,
    };
    const keep = makeDrone("k", {
      specs: [speed(claim("c1", 100), claim("c2", 110, { review: rejected }))],
    });
    const donor = makeDrone("d", {
      ...merged("d", "k"),
      specs: [
        speed(claim("c1", 100, { review: rejected }), claim("c2", 110, { review: confirmed })),
      ],
    });
    const claims = virtualEntry([keep, donor]).specs[0]!.claims;
    expect(claims.map((c) => [c.id, c.review?.verdict])).toEqual([
      ["c1", "rejected"],
      ["c2", "rejected"],
    ]);
  });

  it("joins rows that measure the same thing, and keeps a different unit on its own row", () => {
    const keep = makeDrone("k", { specs: [speed(claim("c1", 100))] });
    const donor = makeDrone("d", {
      specs: [
        {
          key: "speed",
          label: "Maximum speed",
          unit: "km/h",
          discoveredBy: "ai" as const,
          claims: [claim("c2", 101)],
        },
        {
          key: "max_speed",
          label: "Max speed",
          unit: "mph",
          discoveredBy: "ai" as const,
          claims: [claim("c3", 60)],
        },
      ],
    });
    const view = virtualEntry([keep, donor]);
    expect(view.specs.map((s) => s.claims.map((c) => c.id))).toEqual([["c1", "c2"], ["c3"]]);
  });

  it("answers to the donor's name and aliases, without duplicating one it already has", () => {
    const keep = makeDrone("k", { name: "Geran-2", aliases: ["Shahed-136"] });
    const donor = makeDrone("d", {
      name: "Alpha Seven",
      aliases: ["Shahed-136", "Geran2"],
      cyrillic: "Герань-2",
    });
    const view = virtualEntry([keep, donor]);
    expect(view.name).toBe("Geran-2");
    expect(view.aliasClaims!.map((c) => c.alias)).toEqual(
      expect.arrayContaining(["Shahed-136", "Geran2", "Alpha Seven"]),
    );
    expect(new Set(view.aliasClaims!.map((c) => c.id)).size).toBe(view.aliasClaims!.length);
    expect(view.aliases).toContain("Alpha Seven");
  });

  describe("the donor's own name, when a member already holds a claim of it", () => {
    const waiting = {
      id: `alias-${aliasFold("Reaper")}`,
      alias: "Reaper",
      status: "candidate" as const,
      firstSeen: "2026-12-03",
    };
    const view = (held: Partial<AliasClaim>, on: "k" | "d" = "k") => {
      const claims = { aliasClaims: [{ ...waiting, ...held }] };
      const keep = makeDrone("k", { name: "MQ-9 Reaper", ...(on === "k" ? claims : {}) });
      const other = makeDrone("o", { name: "Predator B", ...(on === "d" ? claims : {}) });
      return virtualEntry([keep, other, makeDrone("d", { name: "Reaper" })]);
    };

    it.each<[string, Partial<AliasClaim>, "k" | "d"]>([
      ["waiting on the keeper", {}, "k"],
      ["waiting on another donor", {}, "d"],
      [
        "set aside because it was the donor's name",
        {
          setAside: {
            at: "2026-12-16",
            standing: "other_system",
            reason: "it is the name of Reaper",
            equivalenceSources: 3,
          },
        },
        "k",
      ],
    ])("is a name of the group: %s", (_, held, on) => {
      const v = view(held, on);
      expect(v.aliases).toContain("Reaper");
      expect(v.aliasClaims!.filter((c) => c.id === waiting.id)).toEqual([
        expect.objectContaining({ alias: "Reaper", status: "verified", kind: "legacy" }),
      ]);
      expect(catalogNames(v)).toContain("Reaper");
    });

    it("stays out when an analyst rejected it", () => {
      const review = { verdict: "rejected" as const, by: "analyst" as const, at: "2026-12-20" };
      const v = view({ status: "rejected", review });
      expect(v.aliases).not.toContain("Reaper");
      expect(v.aliasClaims!.find((c) => c.id === waiting.id)).toMatchObject({ review });
    });

    it.each([
      ["before", ["r", "d"]],
      ["after", ["d", "r"]],
    ])("stays out when an analyst rejected it on a member merged %s that one", (_, order) => {
      const review = { verdict: "rejected" as const, by: "analyst" as const, at: "2026-12-20" };
      const donors: Record<string, Drone> = {
        r: makeDrone("r", {
          name: "Predator B",
          aliasClaims: [{ ...waiting, status: "rejected", review }],
        }),
        d: makeDrone("d", { name: "Reaper" }),
      };
      for (const aliasClaims of [[], [waiting]]) {
        const v = virtualEntry([
          makeDrone("k", { name: "MQ-9 Reaper", aliasClaims }),
          ...order.map((id) => donors[id]!),
        ]);
        expect(v.aliases).not.toContain("Reaper");
        expect(v.aliasClaims!.filter((c) => c.id === waiting.id)).toEqual([
          expect.objectContaining({ review }),
        ]);
      }
    });

    it("keeps the record of a claim that is verified already", () => {
      const v = view({ status: "verified", source: "Defence Blog" });
      expect(v.aliasClaims!.find((c) => c.id === waiting.id)).toMatchObject({
        source: "Defence Blog",
      });
    });

    it("is not carried over when it is only a production standard", () => {
      const named = (name: string) =>
        virtualEntry([makeDrone("k", { name: "MQ-9A Block 5 Reaper" }), makeDrone("d", { name })])
          .aliases;
      expect(named("Block 5")).toEqual([]);
      expect(named("Reaper Block 5")).toEqual(["Reaper Block 5"]);
    });

    it("leaves the stored candidate as it was", () => {
      const keep = makeDrone("k", { name: "MQ-9 Reaper", aliasClaims: [waiting] });
      virtualEntry([keep, makeDrone("d", { name: "Reaper" })]);
      expect(keep.aliasClaims).toEqual([waiting]);
    });
  });

  it("drops relations between members, canonicalises the rest, and keeps one claim per target", () => {
    const rel = (id: string, targetSystemId: string) => ({
      id,
      targetSystemId,
      kind: "variant_of" as const,
      status: "verified" as const,
      date: "2026-01-01",
    });
    const index = [
      makeDrone("k", { relations: [rel("r1", "d")] }),
      makeDrone("d", { ...merged("d", "k"), relations: [rel("r2", "k"), rel("r3", "fam")] }),
      makeDrone("fam"),
      makeDrone("x", { variantOfId: "d" }),
    ];
    const canon = (id: string) => canonicalId(id, byId(index));
    const view = virtualEntry(groupMembers("k", index), canon);
    expect(view.relations?.map((r) => r.targetSystemId)).toEqual(["fam"]);
  });

  it("keeps what a pair merge used to drop: origin reports, reviews, org links, Wikidata ids, activity", () => {
    const keep = makeDrone("k", {
      originClaims: [{ country: "IR", source: "feed", at: "2026-01-01", candidateId: "c1" }],
      originReview: { origin: "IR", turnedDown: [], at: "2026-02-01", by: "analyst" },
      identityReview: { at: "2026-01-05", claims: 1, posts: 1, aliases: 0, relations: [] },
      organizationLinks: [{ organizationId: "hesa", name: "HESA", role: "manufacturer" }],
      reference: ref("Q1"),
      summary: "Short",
    });
    const donor = makeDrone("d", {
      originClaims: [
        { country: "IR", source: "feed", at: "2026-01-01", candidateId: "c1" },
        { country: "RU", source: "feed", at: "2026-01-03" },
      ],
      originReview: { origin: "RU", turnedDown: [], at: "2026-03-01", by: "analyst" },
      identityReview: { at: "2026-01-09", claims: 9, posts: 9, aliases: 0, relations: [] },
      organizationLinks: [
        { organizationId: "hesa", name: "HESA", role: "manufacturer" },
        { organizationId: "alabuga", name: "Alabuga", role: "operator" },
      ],
      reference: ref("Q2", ["Q3"]),
      summary: "A longer summary that wins",
      summaryEnglish: "A longer summary that wins (English)",
    });
    const view = virtualEntry([keep, donor]);
    expect(view.originClaims).toHaveLength(2);
    // The analyst's later origin review, on the donor, outranks the earlier one on the head.
    expect(view.originReview?.origin).toBe("RU");
    expect(view.origin).toBe("RU");
    expect(view.identityReview?.claims).toBe(9);
    expect(view.organizationLinks?.map((l) => l.organizationId)).toEqual(["hesa", "alabuga"]);
    expect(view.reference?.wikidataId).toBe("Q1");
    expect(view.reference?.alsoIds).toEqual(["Q2", "Q3"]);
    expect(view.summaryEnglish).toBe("A longer summary that wins (English)");
  });

  it("takes the donor's value where the canonical entry has none, and the canonical one otherwise", () => {
    const keep = makeDrone("k", { origin: "??", domain: "Multi", operators: ["UA"] });
    const donor = makeDrone("d", { origin: "IR", domain: "Air", operators: ["UA", "RU"] });
    const view = virtualEntry([keep, donor]);
    expect([view.origin, view.domain, view.operators]).toEqual(["IR", "Air", ["UA", "RU"]]);
    expect(virtualEntry([makeDrone("k", { origin: "UA" }), donor]).origin).toBe("UA");
  });

  it("takes the donor's origin review and reference when the canonical entry has none", () => {
    const donor = makeDrone("d", {
      originReview: { origin: "RU", turnedDown: ["IR"], at: "2026-03-01", by: "analyst" },
      reference: ref("Q2"),
    });
    const view = virtualEntry([makeDrone("k"), donor]);
    expect(view.originReview?.origin).toBe("RU");
    expect(view.reference?.wikidataId).toBe("Q2");
  });

  it("marks the entry as a view and strips the merge fields of a cycle's lowest id", () => {
    const view = virtualEntry([makeDrone("a", merged("a", "b")), makeDrone("b")]);
    expect(view.viewOf).toEqual(["a", "b"]);
    expect(view.mergedInto).toBeUndefined();
  });

  it("finds the document that owns a claim", () => {
    const k = makeDrone("k");
    const d = makeDrone("d", { specs: [speed(claim("c9", 1))] });
    expect(ownerOf("c9", [k, d])?.drone.id).toBe("d");
    expect(ownerOf("nope", [k, d])).toBeUndefined();
  });
});

describe("catalogueView", () => {
  it("is the stored list itself while nothing is merged", () => {
    const list = [makeDrone("a"), makeDrone("b")];
    expect(catalogueView(list)).toBe(list);
  });

  it("hides donors, shows the union, and points other entries' links at the canonical id", () => {
    const list = [
      makeDrone("k", { specs: [speed(claim("c1", 100))] }),
      makeDrone("d", { ...merged("d", "k"), specs: [speed(claim("c2", 101))] }),
      makeDrone("x", { variantOfId: "d", counterpartIds: ["d", "y"], distinctFrom: ["d"] }),
      makeDrone("y"),
    ];
    const view = catalogueView(list);
    expect(view.map((d) => d.id)).toEqual(["k", "x", "y"]);
    expect(view[0]!.specs[0]!.claims).toHaveLength(2);
    const x = view[1]!;
    expect([x.variantOfId, x.counterpartIds, x.distinctFrom]).toEqual(["k", ["k", "y"], ["k"]]);
    expect(list[2]!.variantOfId).toBe("d");
  });

  it("is computed once per stored list, not per read", () => {
    const list = [makeDrone("k"), makeDrone("d", merged("d", "k"))];
    expect(catalogueView(list)).toBe(catalogueView(list));
    expect(catalogueView([...list])).not.toBe(catalogueView(list));
  });

  it("merge then undo leaves every stored document byte-equal", () => {
    const before = [makeDrone("k"), makeDrone("d", { aliases: ["Dee"] })];
    const snapshot = JSON.stringify(before);
    const after = before.map((d) => (d.id === "d" ? { ...d, ...merged("d", "k") } : d));
    catalogueView(after);
    const { mergedInto, mergedAt, mergedBy, ...cleared } = after[1]!;
    void [mergedInto, mergedAt, mergedBy];
    expect(JSON.stringify([after[0], cleared])).toBe(snapshot);
  });
});
