// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { Drone, Extraction, SpecClaim } from "@/entities/drone/types";
import { identityCheck } from "@/entities/drone/verification-identity";
import { catalogueView } from "@/entities/drone/identity-group";
import { createCatalogMutations } from "@/shared/infra/catalog/mutations";
import { runTwoTier } from "@/shared/infra/ingest/pipeline";
import { LocalCandidateRepository } from "@/shared/infra/storage/local-repository";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { browserDroneLock } from "./fixtures/browser-drone-lock";

const claim = (id: string, value: number, over: Partial<SpecClaim> = {}): SpecClaim =>
  ({
    id,
    value,
    source: "Outlet · https://example.test/a",
    date: "2026-02-01",
    ...over,
  }) as SpecClaim;

const makeDrone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "IR",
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

const speed = (...claims: SpecClaim[]) => ({
  key: "max_speed",
  label: "Max speed",
  unit: "km/h",
  discoveredBy: "ai" as const,
  claims,
});

const donorOver = (over: Partial<Drone> = {}) =>
  makeDrone("shahed", {
    name: "Shahed-136",
    mergedInto: "geran",
    mergedAt: "2026-02-01T00:00:00.000Z",
    mergedBy: "analyst",
    specs: [speed(claim("d1", 185))],
    aliasClaims: [
      {
        id: "alias-shahed-x",
        alias: "Shahed-X",
        status: "candidate",
        kind: "reporting_name",
        firstSeen: "2026-01-02",
      },
    ],
    ...over,
  });

async function setup(seed: Drone[] = [makeDrone("geran", { name: "Geran-2" }), donorOver()]) {
  localStorage.clear();
  const store = new LocalStorageStore(browserDroneLock());
  await store.seed("drones", seed);
  await store.seed("candidates", []);
  const drones = new LocalDroneRepository();
  const candidates = new LocalCandidateRepository();
  await Promise.all([drones.attach(store), candidates.attach(store)]);
  await drones.flush();
  return { drones, candidates, catalog: createCatalogMutations({ drones, candidates }) };
}

const claimIds = (d: Drone | undefined) =>
  (d?.specs ?? []).flatMap((s) => s.claims.map((c) => c.id));

beforeEach(() => localStorage.clear());

describe("writes in a merge group stay on the stored documents", () => {
  it("files a post matched to a merged-away entry under the entry it was merged into", async () => {
    const { drones, candidates } = await setup();
    const extraction: Extraction = {
      name: "Shahed-136",
      matchId: "shahed",
      aliases: [],
      operators: [],
      specs: [
        { key: "weight", label: "Weight", value: 200, unit: "kg", evidence: "weighs 200 kg" },
      ],
      rfBands: [],
      confidence: 0.95,
      rationale: "named",
    };
    const tier = { extract: async () => structuredClone(extraction), label: "t", tier: 1 as const };
    await runTwoTier("The Shahed-136 weighs 200 kg.", "Outlet · https://example.test/b", {
      drones,
      candidates,
      tier1: tier,
      tier2: { ...tier, tier: 2 },
      heuristic: tier,
      autoMergeThreshold: 0.85,
      autoPromoteThreshold: 0.9,
      escalationThreshold: 0.6,
    });
    const keeper = drones.get("geran")!;
    expect(keeper.specs.some((s) => s.key === "weight")).toBe(true);
    expect(drones.get("shahed")!.specs.map((s) => s.key)).toEqual(["max_speed"]);
    expect(candidates.list()[0]?.resolvedInto).toBe("geran");
  });

  it("reviews a claim that sits on a donor, without copying the group onto the kept entry", async () => {
    const { drones, catalog } = await setup();
    const view = drones.catalogueGet("geran")!;
    const shown = view.specs[0]!;
    expect(claimIds(view)).toEqual(["d1"]);
    await catalog.reviewClaim("geran", shown.key, shown.claims[0]!, { verdict: "confirmed" });
    expect(drones.get("shahed")!.specs[0]!.claims[0]!.review?.verdict).toBe("confirmed");
    expect(drones.get("geran")!.specs).toEqual([]);
  });

  it("reviews an alias claim that sits on a donor", () => {
    return setup().then(({ drones, catalog }) => {
      catalog.reviewAlias("geran", "alias-shahed-x", "confirmed");
      expect(
        drones.get("shahed")!.aliasClaims!.find((c) => c.id === "alias-shahed-x")?.review?.verdict,
      ).toBe("confirmed");
      expect(drones.get("geran")!.aliasClaims).toBeUndefined();
    });
  });

  it("links a merged-away id as its kept entry, and never writes the group's union", async () => {
    const { drones, catalog } = await setup([
      makeDrone("geran", { name: "Geran-2" }),
      donorOver(),
      makeDrone("lancet", { name: "Lancet" }),
    ]);
    catalog.linkSystems("shahed", "lancet", "counterpart_to");
    const keeper = drones.get("geran")!;
    expect(
      (keeper.relations ?? []).map((r) => r.targetSystemId).concat(keeper.counterpartIds),
    ).toContain("lancet");
    expect(drones.get("shahed")!.relations).toBeUndefined();
    // Neither stored document took the other's claims.
    expect(claimIds(keeper)).toEqual([]);
    expect(claimIds(drones.get("shahed"))).toEqual(["d1"]);
    expect(JSON.stringify(drones.list())).not.toContain("viewOf");
  });

  it("does not read a claim on a donor as naming a different system than the kept entry", () => {
    const keeper = makeDrone("geran", { name: "Geran-2" });
    const donor = donorOver();
    const text = "The Geran-2 reaches 185 km/h at most.";
    const quoted = claim("d1", 185, { evidence: "The Geran-2 reaches 185 km/h at most." });
    const view = catalogueView([keeper, donor, makeDrone("lancet", { name: "Lancet-3" })]);
    const check = identityCheck(donor, quoted, text, view, "2026-03-01T00:00:00.000Z");
    expect(check.verdict).toBe("pass");
    // Filed under its own, unmerged, the same sentence names another system.
    const { mergedInto, ...unmerged } = donor;
    void mergedInto;
    const alone = identityCheck(
      unmerged,
      quoted,
      text,
      [keeper, donor],
      "2026-03-01T00:00:00.000Z",
    );
    expect(alone).toMatchObject({ verdict: "uncertain", rule: "identity.other_named" });
  });
});
