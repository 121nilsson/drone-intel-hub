// @vitest-environment jsdom
import { LocalDroneRepository } from "@/shared/infra/storage/local/drone-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { browserDroneLock } from "./fixtures/browser-drone-lock";
import { describe, expect, it } from "vitest";
import { consensus } from "@/entities/drone/consensus";
import { distinctiveWords, splitSuggestion } from "@/entities/drone/variant-split";
import type { AliasClaim, Drone, SpecClaim } from "@/entities/drone/types";
import { splitVariant, undoSpecClaimToSystem } from "@/shared/infra/catalog-operations";

const AT = "2026-11-06T12:00:00.000Z";

const alias = (alias: string, id: string): AliasClaim =>
  ({ id, alias, status: "verified", firstSeen: AT }) as AliasClaim;

const claim = (id: string, value: number, evidence: string): SpecClaim => ({
  id,
  value,
  source: "Defense Express",
  date: AT,
  evidence,
  normalized: { raw: `${value} km`, canonicalValue: value, canonicalUnit: "km", confidence: 1 },
});

const pac3 = (): Drone => ({
  id: "pac-3-3f04",
  name: "PAC-3",
  aliases: ["PAC-3 MSE", "MIM-104F MSE", "Patriot PAC-3"],
  aliasClaims: [
    alias("PAC-3 MSE", "alias-pak3mse"),
    alias("MIM-104F MSE", "alias-mim104fms"),
    alias("Patriot PAC-3", "alias-patriotpak3"),
  ],
  domain: "Air",
  origin: "US",
  manufacturer: "Lockheed Martin",
  operators: ["UA"],
  propulsion: "solid rocket motor",
  summary: "",
  specs: [
    {
      key: "max_altitude",
      label: "Maximum altitude",
      unit: "km",
      discoveredBy: "ai",
      claims: [
        claim("a1", 30, "PAC-3 MSE is reported to have a maximum interception altitude of 30 km"),
        claim("a2", 20, "The PAC-3 reaches 20 km"),
      ],
    },
  ],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: AT,
  updatedAt: AT,
});

async function storedDrones(seed: Drone[]) {
  localStorage.clear();
  const store = new LocalStorageStore(browserDroneLock());
  await store.seed("drones", seed);
  const drones = new LocalDroneRepository();
  await drones.attach(store);
  await drones.flush();
  return drones;
}

describe("splitting a variant out of an entry", () => {
  it("finds the words that set the variant's name apart", () => {
    expect(distinctiveWords("PAC-3 MSE", "PAC-3")).toEqual(["mse"]);
    expect(distinctiveWords("Patriot PAC-3", "PAC-3")).toEqual(["patriot"]);
    expect(distinctiveWords("pac 3", "PAC-3")).toEqual([]);
  });

  it("suggests the aliases and claims that name the variant, and nothing that names the parent", () => {
    const s = splitSuggestion(pac3(), "alias-pak3mse");
    expect(s.aliasIds).toEqual(["alias-pak3mse", "alias-mim104fms"]);
    expect(s.claims.map((c) => c.claim.id)).toEqual(["a1"]);
  });

  it("creates the variant, moves what was picked onto it and links it to its parent", async () => {
    const drones = await storedDrones([pac3()]);
    const s = splitSuggestion(drones.get("pac-3-3f04")!, "alias-pak3mse");
    const created = (await splitVariant("pac-3-3f04", s.aliasIds, s.claims, { drones }, AT))!;

    expect(created.name).toBe("PAC-3 MSE");
    expect(created.id).toMatch(/^pac-3-mse-[0-9a-f]{4}$/);
    expect(created.origin).toBe("US");
    expect(created.operators).toEqual([]);
    expect(created.aliases).toContain("MIM-104F MSE");
    expect(created.relations?.find((r) => r.kind === "variant_of")?.targetSystemId).toBe(
      "pac-3-3f04",
    );
    expect(consensus(created.specs[0]!).median).toBe(30);

    const parent = drones.get("pac-3-3f04")!;
    expect(parent.aliases).not.toContain("PAC-3 MSE");
    expect(parent.aliases).toContain("Patriot PAC-3");
    // The moved claim stays on the parent as moved evidence and stops counting there.
    const moved = parent.specs[0]!.claims.find((c) => c.id === "a1")!;
    expect(moved.review?.movedToDroneId).toBe(created.id);
    expect(consensus(parent.specs[0]!).median).toBe(20);
  });

  it("lets a claim moved by mistake be returned the ordinary way", async () => {
    const drones = await storedDrones([pac3()]);
    const s = splitSuggestion(drones.get("pac-3-3f04")!, "alias-pak3mse");
    const created = (await splitVariant("pac-3-3f04", s.aliasIds, s.claims, { drones }, AT))!;
    const moved = drones.get("pac-3-3f04")!.specs[0]!.claims.find((c) => c.id === "a1")!;
    await undoSpecClaimToSystem("pac-3-3f04", "max_altitude", moved, { drones }, AT);
    expect(drones.get(created.id)!.specs[0]!.claims).toEqual([]);
    expect(drones.get("pac-3-3f04")!.specs[0]!.claims.find((c) => c.id === "a1")!.review).toBe(
      undefined,
    );
  });

  it("does not make a second entry of one that is merged into this", async () => {
    const drones = await storedDrones([
      pac3(),
      {
        ...pac3(),
        id: "mse",
        name: "PAC-3 MSE",
        aliasClaims: [],
        specs: [],
        mergedInto: "pac-3-3f04",
      },
    ]);
    await expect(splitVariant("pac-3-3f04", ["alias-pak3mse"], [], { drones }, AT)).rejects.toThrow(
      "PAC-3 MSE is an entry merged into this one",
    );
    expect(drones.list()).toHaveLength(2);
  });

  it("refuses an alias the entry does not have", async () => {
    const drones = await storedDrones([pac3()]);
    expect(await splitVariant("pac-3-3f04", ["alias-none"], [], { drones }, AT)).toBeUndefined();
    expect(drones.list()).toHaveLength(1);
  });
});
