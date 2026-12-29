import { describe, expect, it } from "vitest";
import type { SupportPost } from "@/entities/drone/alias-support";
import {
  autoApproveRelation,
  autoRevokeRelation,
  mayAutoRelate,
} from "@/entities/drone/relation-auto";
import {
  relationGate,
  relationSupport,
  statesVariant,
  statesVariantOf,
} from "@/entities/drone/relation-support";
import type { Drone } from "@/entities/drone/types";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone =>
  ({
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
    createdAt: "",
    updatedAt: "",
    ...over,
  }) as Drone;

const post = (id: string, outlet: string, text: string, contentHash?: string): SupportPost => ({
  id,
  outlet,
  text,
  ...(contentHash ? { contentHash } : {}),
});
const geran2 = drone("geran-2", "Geran-2");
const geran3 = drone("geran-3", "Geran-3");
const lancet = drone("lancet-3", "Lancet-3");
const catalog = [geran2, geran3, lancet];
const NOW = "2026-12-06T12:00:00Z";

describe("what says one system is a variant of another", () => {
  it("accepts the ways reports say it, variant first", () => {
    for (const between of [
      " is a variant of ",
      ", an upgraded version of the ",
      " (a jet-powered derivative of ",
      " was developed from the ",
    ])
      expect(statesVariant(between), between).toBe(between.includes("developed") ? false : true);
  });

  it("does not take a list or the wrong order", () => {
    expect(statesVariant(" and ")).toBe(false);
    expect(statesVariantOf("geran-2 is a variant of geran-3.", ["Geran-3"], ["Geran-2"])).toBe(
      false,
    );
    expect(statesVariantOf("geran-3 is a variant of geran-2.", ["Geran-3"], ["Geran-2"])).toBe(
      true,
    );
  });
});

describe("relation gate", () => {
  const posts = [
    post("1", "Militarnyi", "The Geran-3 is a jet-powered variant of the Geran-2."),
    post("2", "TWZ", "Geran-3, an upgraded version of Geran-2, flew again."),
    post("3", "Militarnyi", "The Geran-3 is a jet-powered variant of the Geran-2."),
  ];

  it("passes on two independent sources and counts one outlet once", () => {
    const support = relationSupport(geran3, geran2, [lancet], posts);
    expect(support.sources).toBe(2);
    expect(relationGate(support).pass).toBe(true);
  });

  it("is blocked by one source that says the reverse or names another parent", () => {
    const reverse = relationSupport(
      geran3,
      geran2,
      [lancet],
      [...posts, post("4", "Other", "The Geran-2 is a variant of the Geran-3.")],
    );
    expect(reverse.conflictSources).toBe(1);
    expect(relationGate(reverse).pass).toBe(false);
    const rival = relationSupport(
      geran3,
      geran2,
      [lancet],
      [...posts, post("5", "Another", "Geran-3 is a version of the Lancet-3.")],
    );
    expect(relationGate(rival).pass).toBe(false);
  });

  it("reads a large archive against the whole catalogue in seconds, not minutes", () => {
    // The hourly job took six minutes here on 2026-12-28 and the server was restarted as hung.
    const others = Array.from({ length: 1800 }, (_, i) =>
      drone(`o${i}`, `System ${i}`, { aliases: [1, 2, 3, 4].map((n) => `Alias ${n}-${i}`) }),
    );
    const many = Array.from({ length: 300 }, (_, i) =>
      post(`m${i}`, `Outlet ${i}`, "A Geran-3 flew over the coast at night. ".repeat(5)),
    );
    const start = performance.now();
    expect(relationSupport(geran3, geran2, others, many).reports).toBe(300);
    expect(performance.now() - start).toBeLessThan(4000);
  });

  it("is not enough with one source", () => {
    const one = relationSupport(geran3, geran2, [], posts.slice(0, 1));
    expect(relationGate(one).reasons[0]).toContain("1/2");
  });
});

describe("applying and withdrawing a relation", () => {
  const auto = { at: NOW, reports: 3, sources: 2, conflictSources: 0, quotes: [] };

  it("stores a verified claim with its basis and writes the legacy link", () => {
    const next = autoApproveRelation(geran3, geran2, catalog, auto, NOW)!;
    expect(next.variantOfId).toBe("geran-2");
    expect(next.relations?.[0]).toMatchObject({
      kind: "variant_of",
      status: "verified",
      auto,
      wroteLegacy: true,
    });
    expect(next.relations?.[0]?.review).toBeUndefined();
  });

  it("takes it back to a candidate and removes only the link it wrote", () => {
    const applied = autoApproveRelation(geran3, geran2, catalog, auto, NOW)!;
    const back = autoRevokeRelation(
      applied,
      applied.relations![0]!.id,
      "no source states it",
      NOW,
    )!;
    expect(back.variantOfId).toBeUndefined();
    expect(back.relations?.[0]).toMatchObject({ status: "candidate" });
    expect(back.relations?.[0]?.auto?.revokedAt).toBe(NOW);

    // A link that was already there is not the system's to make, nor to take back.
    expect(
      autoApproveRelation({ ...geran3, variantOfId: "geran-2" }, geran2, catalog, auto, NOW),
    ).toBeUndefined();
  });

  it("never overrides an analyst, a refusal, or a cycle", () => {
    const confirmed = {
      ...geran3,
      relations: [
        {
          id: "rel-geran-2-variant_of",
          targetSystemId: "geran-2",
          kind: "variant_of" as const,
          status: "candidate" as const,
          date: NOW,
          review: { verdict: "rejected" as const, by: "analyst" as const, at: NOW },
        },
      ],
    };
    expect(mayAutoRelate(confirmed, geran2, catalog)).toBe(false);
    expect(autoApproveRelation(confirmed, geran2, catalog, auto, NOW)).toBeUndefined();
    const child = { ...geran2, variantOfId: "geran-3" };
    expect(mayAutoRelate(geran3, child, [child, geran3])).toBe(false);
  });
});
