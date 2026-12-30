import { describe, expect, it, vi } from "vitest";
import type { Candidate, Drone, Extraction, SystemExtraction } from "@/entities/drone/types";
import { corroborationGroups } from "@/entities/drone/queue-standing";
import type { IntelExtractor } from "@/shared/contracts/ai";
import { autoTriage } from "@/shared/infra/ingest/auto-triage";
import { promote, runTwoTier, type PipelineDeps } from "@/shared/infra/ingest/pipeline";

/**
 * A report that may be on another system of the entry's name is filed once a model says so: Saildrone's
 * vessel Spectre had put its length, payloads and maker on Kronos Aerospace's jet drone Spectre.
 */

const entry = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "US",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-10-15T00:00:00.000Z",
  updatedAt: "2026-10-15T00:00:00.000Z",
  ...over,
});
const spectre = entry("spectre", "Spectre", { manufacturer: "Kronos Aerospace" });
const marauder = entry("marauder", "Marauder", { manufacturer: "Saronic", domain: "Sea" });

const POST =
  "Saildrone unveiled a 52-meter uncrewed surface vessel called Spectre this year. " +
  "Saronic builds the 55-meter Marauder vessel.";

const slice = (name: string, matchId: string, raw: string): SystemExtraction =>
  ({
    name,
    matchId,
    specs: [
      {
        key: "length",
        label: "Length",
        value: Number.parseInt(raw),
        unit: "m",
        raw,
        evidence: raw,
      },
    ],
    rfBands: [],
    confidence: 0.95,
  }) as unknown as SystemExtraction;

const reading = (e: Partial<Extraction>): IntelExtractor => ({
  tier: 1,
  label: "ai",
  extract: async () =>
    ({
      aliases: [],
      operators: [],
      specs: [],
      rfBands: [],
      systems: [],
      confidence: 0.95,
      rationale: "read",
      metadata: { schemaVersion: 1, engine: "ai", escalationReasons: [], analyzedAt: "" },
      ...e,
    }) as unknown as Extraction,
});

async function read(e: Partial<Extraction>, post = POST, more: Drone[] = []) {
  const drones = [spectre, marauder, ...more];
  const candidates: Candidate[] = [];
  const deps = {
    drones: {
      list: () => drones,
      get: (id: string) => drones.find((d) => d.id === id),
      remove: () => {},
      search: () => drones,
      upsert: (d: Drone) => {
        const i = drones.findIndex((x) => x.id === d.id);
        if (i >= 0) drones[i] = d;
        else drones.push(d);
      },
    },
    candidates: {
      list: () => candidates,
      add: (c: Candidate) => candidates.push(c),
      update: (id: string, p: Partial<Candidate>) => {
        const i = candidates.findIndex((c) => c.id === id);
        candidates[i] = { ...candidates[i]!, ...p };
      },
      remove: () => {},
    },
    tier1: reading(e),
    tier2: reading(e),
    escalationThreshold: 0.6,
    autoMergeThreshold: 0.85,
  } as unknown as PipelineDeps;
  await runTwoTier(post, "Defence Blog", deps, { dispatchId: "post" });
  return {
    deps,
    candidates,
    of: (id: string) => drones.find((d) => d.id === id)!,
    named: (name: string) => candidates.find((c) => c.extraction.name === name)!,
  };
}

const one = (name: string): Partial<Extraction> => ({
  name,
  matchId: "spectre",
  systems: [{ name, matchId: "spectre" }],
  specs: slice(name, "spectre", "52-meter").specs,
});

const adjudicator = (same: boolean) => vi.fn(async () => ({ same, confidence: 0.95 }));

describe("a report that may be on a namesake of another medium", () => {
  it("waits with its match for the model instead of being filed", async () => {
    const { of, named } = await read(one("Spectre"));
    expect(of("spectre")).toBe(spectre);
    const c = named("Spectre");
    expect(c).toMatchObject({ status: "pending", extraction: { matchId: "spectre" } });
    expect(c.refusedEntryId).toBeUndefined();
    expect(c.extraction.rationale).toContain(
      "may not be Spectre: the post calls Spectre a craft at sea",
    );
  });

  it("is filed when the model says it is the entry after all", async () => {
    const { deps, of, named } = await read(one("Spectre"));
    await autoTriage(deps, { adjudicate: adjudicator(true) });
    expect(named("Spectre").status).toBe("merged");
    expect(of("spectre").specs).toHaveLength(1);
  });

  it("is kept out for good when the model says it is not", async () => {
    const { deps, of, named, candidates } = await read(one("Spectre"));
    await autoTriage(deps, { adjudicate: adjudicator(false) });
    expect(named("Spectre")).toMatchObject({ status: "pending", refusedEntryId: "spectre" });
    expect(corroborationGroups(candidates, new Set()).size).toBe(0);
    expect(of("spectre")).toBe(spectre);
  });

  it("becomes an entry of its own without a link to the namesake", async () => {
    const name = "Saildrone Spectre";
    const systems = [{ name, matchId: "spectre", variantOf: "spectre" }];
    const { deps, candidates, named, of } = await read({ ...one(name), systems });
    await autoTriage(deps, { adjudicate: adjudicator(false) });
    const c = named(name);
    expect(c.extraction.systems).toEqual([{ name, variantOf: "spectre" }]);
    expect(c.refusedEntryId).toBeUndefined();
    expect(corroborationGroups(candidates, new Set()).size).toBe(1);
    const own = promote(c, deps);
    expect(own.counterpartIds).toEqual([]);
    expect(of(own.id).variantOfId).toBeUndefined();
    expect(of("spectre").variantIds ?? []).toEqual([]);
  });

  it("waits as one system of several, and gives the others no link to the entry", async () => {
    const systems = [
      slice("Marauder", "marauder", "55-meter"),
      slice("Spectre", "spectre", "52-meter"),
    ];
    const { of, named } = await read({
      name: "Marauder",
      matchId: "marauder",
      systems: systems.map(({ name, matchId }) => ({ name, matchId: matchId! })),
      systemExtractions: systems,
    });
    expect(of("spectre")).toBe(spectre);
    expect(named("Spectre")).toMatchObject({
      status: "pending",
      extraction: { matchId: "spectre" },
    });
    expect(of("marauder").specs).toHaveLength(1);
    expect(of("marauder").counterpartIds).toEqual([]);
  });

  it("is filed at once where the post is about the entry", async () => {
    const { of } = await read(one("Spectre"), "Kronos Aerospace showed the 52-meter Spectre.");
    expect(of("spectre").specs).toHaveLength(1);
  });

  it("is asked about, not merged on the name, when two outlets report it unmatched", async () => {
    const { matchId: _none, ...unmatched } = one("Spectre");
    void _none;
    const { deps, of, candidates } = await read({ ...unmatched, systems: [] });
    candidates.push({
      ...candidates[0]!,
      id: "second",
      source: "Naval News",
      status: "discarded",
      resolvedBy: "auto",
      agedOut: { at: "2026-12-01T00:00:00.000Z", reason: "uncorroborated" },
    });
    const adjudicate = adjudicator(false);
    const report = await autoTriage(deps, { adjudicate, drain: true });
    expect(report.corroborated).toBe(0);
    expect(of("spectre")).toBe(spectre);
    await autoTriage(deps, { adjudicate });
    await autoTriage(deps, { adjudicate });
    expect(adjudicate).toHaveBeenCalledTimes(2);
    expect(candidates.map((c) => c.refusedEntryId)).toEqual(["spectre", "spectre"]);
  });

  it("reads the names an entry took over from the ones merged into it", async () => {
    const donor = entry("donor", "Phantasm", { mergedInto: "spectre" } as Partial<Drone>);
    const { named } = await read(
      { ...one("Phantasm"), matchId: "donor", systems: [] },
      "Saildrone unveiled a 52-meter vessel called Phantasm.",
      [donor],
    );
    expect(named("Phantasm").status).toBe("pending");
  });
});
