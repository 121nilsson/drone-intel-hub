import { describe, expect, it } from "vitest";
import { runTwoTier, type PipelineDeps } from "@/shared/infra/ingest/pipeline";
import { applyNormalization } from "@/shared/infra/ingest/pipeline-internal";
import { repairCategories } from "@/entities/drone/category-repair";
import { SEEDED_TERMS, type TaxonomyTerm } from "@/entities/normalization/taxonomy";
import type { IntelExtractor } from "@/shared/contracts/ai";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";

/**
 * An alias an analyst maps on the Taxonomy page must reach the next report and the stored entries
 * that carry it. Before this, ingest and the catalogue repair read only the seed terms, so a
 * mapping changed nothing and the same string kept arriving as a new candidate.
 */

const RAW = "Hirth 3503 engine";

/** The seed terms with RAW mapped onto piston, the way `mapTo` on the Taxonomy page stores it. */
const mapped: TaxonomyTerm[] = SEEDED_TERMS.map((t) =>
  t.taxonomy === "propulsion" && t.canonicalId === "piston"
    ? { ...t, aliases: [...t.aliases, RAW], origin: "db" as const }
    : t,
);

const extraction = (over: Partial<Extraction> = {}): Extraction =>
  ({
    name: "Testbird",
    aliases: [],
    operators: [],
    specs: [],
    rfBands: [],
    systems: [],
    confidence: 0.3,
    rationale: "test",
    propulsion: RAW,
    ...over,
  }) as Extraction;

describe("stored taxonomy terms in ingest", () => {
  it("leaves a string the seed terms do not know as an unknown", () => {
    const n = applyNormalization(extraction());
    expect(n.extraction.propulsionId).toBeUndefined();
    expect(n.unknowns).toEqual([{ taxonomy: "propulsion", rawTerm: RAW }]);
  });

  it("files the same string under the term an analyst mapped it to", () => {
    const n = applyNormalization(extraction(), mapped);
    expect(n.extraction.propulsionId).toBe("piston");
    expect(n.unknowns).toEqual([]);
  });

  it("ignores a stored term that is not active", () => {
    const rejected = mapped.map((t) =>
      t.canonicalId === "piston" ? { ...t, status: "rejected" as const } : t,
    );
    expect(applyNormalization(extraction(), rejected).extraction.propulsionId).toBeUndefined();
  });
});

describe("the pipeline reads the stored taxonomy", () => {
  const drones = () => {
    const items: Drone[] = [];
    return {
      list: () => items,
      get: (id: string) => items.find((d) => d.id === id),
      remove: () => {},
      search: () => items,
      upsert: (d: Drone) => {
        items.push(d);
      },
    };
  };
  const extractor: IntelExtractor = {
    tier: 1,
    label: "fixed",
    extract: async () => extraction(),
  };
  const deps = (terms?: TaxonomyTerm[]) => {
    const cands: Candidate[] = [];
    const recorded: string[] = [];
    const d: PipelineDeps = {
      drones: drones(),
      candidates: {
        list: () => cands,
        add: (c) => cands.push(c),
        update: () => {},
        remove: () => {},
      },
      taxonomyCandidates: {
        list: () => [],
        record: (raw) => {
          recorded.push(raw);
          return {} as never;
        },
        resolve: () => {},
        change: () => {},
      },
      ...(terms ? { taxonomies: { terms: () => terms.map((t) => ({ ...t, id: "" })) } } : {}),
      tier1: extractor,
      tier2: extractor,
      escalationThreshold: 0.6,
      autoMergeThreshold: 0.85,
    };
    return { d, cands, recorded };
  };

  it("records an unknown term when only the seed terms are known", async () => {
    const { d, recorded } = deps();
    await runTwoTier("A post about the Testbird.", "test-source", d);
    expect(recorded).toEqual([RAW]);
  });

  it("files a mapped term and records no candidate for it", async () => {
    const { d, cands, recorded } = deps(mapped);
    await runTwoTier("A post about the Testbird.", "test-source", d);
    expect(recorded).toEqual([]);
    expect(cands[0]?.extraction.propulsionId).toBe("piston");
  });
});

describe("the catalogue repair reads the stored taxonomy", () => {
  const entry = { propulsion: RAW } as Drone;

  it("fills a missing propulsion id from a mapped alias", () => {
    expect(repairCategories(entry).propulsionId).toBeUndefined();
    expect(repairCategories(entry, mapped).propulsionId).toBe("piston");
  });
});
