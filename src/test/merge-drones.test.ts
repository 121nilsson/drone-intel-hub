// @vitest-environment jsdom
import { LocalDroneRepository } from "@/shared/infra/storage/local/drone-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { browserDroneLock } from "./fixtures/browser-drone-lock";
import { describe, expect, it } from "vitest";
import { mergeDrones, removeDrone, unmergeDrone } from "@/shared/infra/catalog-operations";
import type { Candidate, Drone, SpecAttribute } from "@/entities/drone/types";

const makeDrone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "IR",
  operators: ["RU"],
  propulsion: "Piston (MD-550)",
  summary: "Sample drone summary",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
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

describe("mergeDrones", () => {
  it("merges two duplicate drones, preserving distinct specs, RF links, and components", async () => {
    const spec1: SpecAttribute = {
      key: "speed",
      label: "Speed",
      unit: "km/h",
      discoveredBy: "seed",
      claims: [{ value: 180, source: "Source A", date: "2026-01-01" }],
    };
    const spec2: SpecAttribute = {
      key: "speed",
      label: "Speed",
      unit: "km/h",
      discoveredBy: "ai",
      claims: [{ value: 190, source: "Source B", date: "2026-01-02" }],
    };
    const specRange: SpecAttribute = {
      key: "range",
      label: "Range",
      unit: "km",
      discoveredBy: "ai",
      claims: [{ value: 2000, source: "Source C", date: "2026-01-03" }],
    };

    const droneA = makeDrone("geran-2", {
      name: "Geran-2",
      aliases: ["Shahed-136"],
      specs: [spec1],
      rf: [{ role: "uplink", band: "868 MHz" }],
      components: [{ part: "Engine", manufacturer: "MD550", origin: "IR" }],
      evolution: [{ date: "2026-01-01", kind: "other", description: "Created", source: "A" }],
      counterpartIds: ["lyutyi"],
    });

    const droneB = makeDrone("geran-2-dup", {
      name: "Geran-2",
      cyrillic: "Герань-2",
      aliases: ["Moped"],
      specs: [spec2, specRange],
      rf: [
        { role: "uplink", band: "868 MHz" }, // Duplicate RF band
        { role: "gnss", band: "CRPA" },
      ],
      components: [{ part: "CRPA", manufacturer: "Kometa", origin: "RU" }],
      evolution: [
        { date: "2026-01-02", kind: "payload", description: "Warhead upgrade", source: "B" },
      ],
      counterpartIds: ["warmate"],
    });

    const thirdDrone = makeDrone("third-drone", {
      counterpartIds: ["geran-2-dup"],
    });

    const dronesRepo = await storedDrones([droneA, droneB, thirdDrone]);
    const candidates: Candidate[] = [
      {
        id: "cand-1",
        raw: "report",
        source: "feed",
        createdAt: "2026-01-01",
        tier: 1,
        status: "merged",
        resolvedInto: "geran-2-dup",
        extraction: {
          aliases: [],
          operators: [],
          specs: [],
          rfBands: [],
          confidence: 1,
          rationale: "",
        },
      },
    ];
    const candidateRepo = {
      list: () => candidates,
      add: (c: Candidate) => candidates.push(c),
      update: (id: string, patch: Partial<Candidate>) => {
        const item = candidates.find((c) => c.id === id);
        if (item) Object.assign(item, patch);
      },
      remove: () => {},
      editConfirmed: async (id: string, apply: (candidate: Candidate) => Candidate) => {
        const index = candidates.findIndex((c) => c.id === id);
        const next = apply(candidates[index]!);
        candidates[index] = next;
        return next;
      },
    };

    const before = structuredClone(dronesRepo.list());
    const merged = await mergeDrones("geran-2", "geran-2-dup", {
      drones: dronesRepo,
      candidates: candidateRepo,
    });

    // The entry readers see: the union of both.
    expect(merged).toBeDefined();
    expect(merged?.id).toBe("geran-2");
    expect(merged?.cyrillic).toBe("Герань-2");
    expect(merged?.aliases).toEqual(expect.arrayContaining(["Shahed-136", "Moped"]));
    const speedSpec = merged?.specs.find((s) => s.key === "speed");
    expect(speedSpec?.claims.map((c) => c.value)).toEqual([180, 190]);
    expect(merged?.specs.find((s) => s.key === "range")?.claims[0]?.value).toBe(2000);
    expect(merged?.rf.map((r) => r.band)).toEqual(["868 MHz", "CRPA"]);
    expect(merged?.components).toHaveLength(2);
    expect(merged?.counterpartIds).toEqual(expect.arrayContaining(["lyutyi", "warmate"]));
    expect(merged?.counterpartIds).not.toContain("geran-2-dup");
    expect(merged?.counterpartIds).not.toContain("geran-2");

    // Readers: the donor is hidden and another entry's link to it points at the kept entry.
    const catalogue = dronesRepo.catalogue();
    expect(catalogue.map((d) => d.id)).toEqual(["geran-2", "third-drone"]);
    expect(catalogue.find((d) => d.id === "third-drone")?.counterpartIds).toEqual(["geran-2"]);

    // Storage: nothing moved, nothing deleted; only the donor gained the redirect.
    expect(dronesRepo.list().map((d) => d.id)).toEqual(["geran-2", "geran-2-dup", "third-drone"]);
    expect(dronesRepo.get("third-drone")?.counterpartIds).toEqual(["geran-2-dup"]);
    expect(candidates[0]?.resolvedInto).toBe("geran-2-dup");
    const donor = dronesRepo.get("geran-2-dup")!;
    expect(donor).toMatchObject({ mergedInto: "geran-2", mergedBy: "analyst" });
    const { mergedInto, mergedAt, mergedBy, updatedAt, ...rest } = donor;
    void [mergedInto, mergedAt, mergedBy, updatedAt];
    const { updatedAt: _u, ...original } = before[1]!;
    void _u;
    expect(rest).toEqual(original);
    expect(dronesRepo.get("geran-2")).toEqual(before[0]);
  });

  it("undoes a merge exactly, and keeps a claim filed on the kept entry afterwards", async () => {
    const speed = (id: string, value: number): SpecAttribute => ({
      key: "speed",
      label: "Speed",
      unit: "km/h",
      discoveredBy: "ai",
      claims: [{ id, value, source: "Outlet", date: "2026-01-01" }],
    });
    const keep = makeDrone("keep", { specs: [speed("k1", 100)] });
    const donor = makeDrone("donor", { aliases: ["Dee"], specs: [speed("d1", 110)] });
    const repo = await storedDrones([keep, donor]);
    const deps = { drones: repo };
    // An undo leaves `mergeUndone` until the identity loop has re-filed the posts and removed it.
    const strip = ({ updatedAt, mergeUndone, ...doc }: Drone) => (
      void [updatedAt, mergeUndone],
      doc
    );
    const stored = () => repo.list().map(strip);
    const before = structuredClone(stored());

    await mergeDrones("keep", "donor", deps, "same system");
    expect(repo.get("donor")?.mergeReason).toBe("same system");
    // Merging again is a no-op.
    expect(await mergeDrones("keep", "donor", deps)).toMatchObject({ id: "keep" });

    // A claim filed after the merge goes to the kept entry's document.
    const filed = speed("k2", 120).claims[0]!;
    await repo.confirmed.edit("keep", (doc) => ({
      ...doc,
      specs: [{ ...doc.specs[0]!, claims: [...doc.specs[0]!.claims, filed] }],
    }));
    expect(repo.catalogueGet("keep")?.specs[0]?.claims.map((c) => c.id)).toEqual([
      "k1",
      "k2",
      "d1",
    ]);

    expect((await unmergeDrone("donor", deps))?.mergedInto).toBeUndefined();
    expect(await unmergeDrone("donor", deps)).toBeUndefined();
    expect(repo.catalogue().map((d) => d.id)).toEqual(["keep", "donor"]);
    expect(repo.get("keep")?.specs[0]?.claims.map((c) => c.id)).toEqual(["k1", "k2"]);
    // Undo left the donor byte-equal to what it was, and the kept entry with its new claim only.
    expect(stored()[1]).toEqual(before[1]);
    expect(stored()[0]!.specs[0]!.claims).toHaveLength(2);
  });

  it("shows a group with a broken claim without throwing", async () => {
    const row = (claims: object[]) =>
      ({
        key: "speed",
        label: "Speed",
        unit: "km/h",
        discoveredBy: "ai",
        claims,
      }) as SpecAttribute;
    const repo = await storedDrones([
      makeDrone("keep", { specs: [row([{ id: "x", value: 1, source: "A", date: "2026-01-01" }])] }),
      makeDrone("donor", {
        specs: [row([{ id: "x", value: 2, source: "B", date: "2026-01-01" }, { value: "??" }])],
      }),
    ]);
    await mergeDrones("keep", "donor", { drones: repo });
    expect(() => repo.catalogue()).not.toThrow();
    expect(repo.catalogueGet("keep")?.specs[0]?.claims).toHaveLength(2);
  });

  it("refuses to delete an entry that others are merged into, and merges chains", async () => {
    const repo = await storedDrones([makeDrone("a"), makeDrone("b"), makeDrone("c")]);
    const deps = { drones: repo, candidates: { list: () => [] } as never };
    await mergeDrones("b", "c", deps);
    await mergeDrones("a", "b", deps);
    expect(repo.catalogue().map((d) => d.id)).toEqual(["a"]);
    // The kept entry first, then the entries merged into it (their order follows merge time).
    expect(repo.catalogueGet("a")?.viewOf?.[0]).toBe("a");
    expect([...(repo.catalogueGet("a")?.viewOf ?? [])].sort()).toEqual(["a", "b", "c"]);
    expect(() => removeDrone("a", deps)).toThrow(/Unmerge its merged entries first/);
    expect(repo.get("a")).toBeDefined();
    // Undo peels the outermost merge: c stays with b.
    await unmergeDrone("b", deps);
    expect(repo.catalogue().map((d) => d.id)).toEqual(["a", "b"]);
    expect(repo.catalogueGet("b")?.viewOf).toEqual(["b", "c"]);
  });

  it("returns undefined if keepId and mergeId are identical or not found", async () => {
    const drone = makeDrone("drone-1");
    const repo = await storedDrones([drone]);
    const candRepo = { list: () => [], add: () => {}, update: () => {}, remove: () => {} };

    expect(
      await mergeDrones("drone-1", "drone-1", { drones: repo, candidates: candRepo }),
    ).toBeUndefined();
    expect(
      await mergeDrones("drone-1", "nonexistent", { drones: repo, candidates: candRepo }),
    ).toBeUndefined();
  });
});
