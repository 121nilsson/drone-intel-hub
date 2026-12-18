// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { LocalDroneRepository } from "@/shared/infra/storage/local/drone-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { mergeDrones } from "@/shared/infra/catalog-operations";
import { duplicateGroups } from "@/entities/drone/duplicates";
import type { Drone, DroneReference } from "@/entities/drone/types";
import { browserDroneLock } from "./fixtures/browser-drone-lock";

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

// The candidate repository is only read when a candidate was resolved into the donor.
const noCandidates = {
  list: () => [],
  add: () => {},
  update: () => {},
  remove: () => {},
};

async function repoWith(seed: Drone[]) {
  localStorage.clear();
  const store = new LocalStorageStore(browserDroneLock());
  await store.seed("drones", seed);
  const drones = new LocalDroneRepository();
  await drones.attach(store);
  await drones.flush();
  return drones;
}

const claim = (country: string, at: string, candidateId?: string) => ({
  country,
  source: "feed",
  at,
  ...(candidateId ? { candidateId } : {}),
});

describe("a pair merge keeps every field of both entries", () => {
  it("unions origin reports, org links and keeps the reviews and the second Wikidata id", async () => {
    const keep = makeDrone("keep", {
      originClaims: [claim("IR", "2026-01-01", "c1")],
      originReview: { origin: "IR", turnedDown: [], at: "2026-02-01", by: "analyst" },
      identityReview: { at: "2026-01-05", claims: 1, posts: 1, aliases: 0, relations: [] },
      organizationLinks: [{ organizationId: "hesa", name: "HESA", role: "manufacturer" }],
      reference: ref("Q1"),
      summary: "Short",
    });
    const donor = makeDrone("donor", {
      originClaims: [
        claim("IR", "2026-01-01", "c1"),
        claim("RU", "2026-01-03"),
        claim("RU", "2026-01-04", "c2"),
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
    const repo = await repoWith([keep, donor]);

    const merged = await mergeDrones("keep", "donor", { drones: repo, candidates: noCandidates });

    expect(merged?.originClaims?.map((c) => c.candidateId ?? c.country)).toEqual([
      "c1",
      "RU",
      "c2",
    ]);
    // The analyst's later origin review, on the donor, decides the origin the entry shows.
    expect(merged?.originReview?.origin).toBe("RU");
    expect(merged?.origin).toBe("RU");
    expect(merged?.identityReview?.claims).toBe(9);
    expect(merged?.organizationLinks?.map((l) => l.organizationId)).toEqual(["hesa", "alabuga"]);
    expect(merged?.reference?.wikidataId).toBe("Q1");
    expect(merged?.reference?.alsoIds).toEqual(["Q2", "Q3"]);
    expect(merged?.summaryEnglish).toBe("A longer summary that wins (English)");
  });

  it("takes the donor's origin review and reference when the kept entry has none", async () => {
    const donor = makeDrone("donor", {
      originReview: { origin: "RU", turnedDown: ["IR"], at: "2026-03-01", by: "analyst" },
      reference: ref("Q2"),
    });
    const repo = await repoWith([makeDrone("keep"), donor]);
    const merged = await mergeDrones("keep", "donor", { drones: repo, candidates: noCandidates });
    expect(merged?.originReview?.origin).toBe("RU");
    expect(merged?.reference?.wikidataId).toBe("Q2");
  });
});

describe("distinctFrom", () => {
  it("refuses to merge a pair marked distinct, from either side", async () => {
    const repo = await repoWith([
      makeDrone("a", { distinctFrom: ["b"] }),
      makeDrone("b"),
      makeDrone("c"),
      makeDrone("d", { distinctFrom: ["c"] }),
    ]);
    await expect(mergeDrones("a", "b", { drones: repo, candidates: noCandidates })).rejects.toThrow(
      /different systems/,
    );
    await expect(mergeDrones("c", "d", { drones: repo, candidates: noCandidates })).rejects.toThrow(
      /different systems/,
    );
    expect(
      repo
        .list()
        .map((d) => d.id)
        .sort(),
    ).toEqual(["a", "b", "c", "d"]);
  });

  it("never puts a distinct pair in one duplicate group, even through a third entry", () => {
    const a = makeDrone("a", { name: "Lancet-3", distinctFrom: ["c"] });
    const b = makeDrone("b", { name: "Lancet 3", aliases: ["Izdeliye 53"] });
    const c = makeDrone("c", { name: "Izdeliye 53" });
    const groups = duplicateGroups([a, b, c]);
    for (const g of groups) expect(g.ids.includes("a") && g.ids.includes("c")).toBe(false);
    // The undisputed link still shows.
    expect(groups.some((g) => g.ids.includes("a") && g.ids.includes("b"))).toBe(true);
  });

  it("still groups a pair that is not marked", () => {
    const groups = duplicateGroups([
      makeDrone("a", { name: "Lancet-3" }),
      makeDrone("b", { name: "Lancet 3" }),
    ]);
    expect(groups).toHaveLength(1);
  });
});
