import { describe, expect, it } from "vitest";
import { counterpartIdsFor, familyIndex } from "@/entities/drone/relations";
import type { Drone, Extraction, SystemRelationClaim } from "@/entities/drone/types";
import type { DroneRepository, ProcurementRepository } from "@/shared/contracts/repository";
import { repairCatalog } from "@/shared/infra/ingest/repair-catalog";

/**
 * A counterpart is a peer or adversary system that reports name together. A system's own variant,
 * parent or sibling is a family member, never its counterpart: the write path leaves it out and
 * the repair takes it out of what is stored.
 */

const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "RU",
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
});

const extraction = (systems: Extraction["systems"]): Extraction => ({
  aliases: [],
  operators: [],
  specs: [],
  rfBands: [],
  confidence: 0.9,
  rationale: "test",
  ...(systems ? { systems } : {}),
});

const catalog = [
  drone("geran", { variantIds: ["geran-2", "geran-3"] }),
  drone("geran-2", { variantOfId: "geran" }),
  drone("geran-3", { variantOfId: "geran" }),
  drone("bayraktar"),
];

describe("counterparts written by a post", () => {
  it("links no counterpart between a system and its variant", () => {
    const e = extraction([{ name: "Geran-2", matchId: "geran-2" }, { name: "Geran" }]);
    expect(counterpartIdsFor(e, catalog, "geran")).toEqual([]);
    expect(counterpartIdsFor(e, catalog, "geran-2")).toEqual([]);
  });

  it("links none between siblings under one parent", () => {
    const e = extraction([{ name: "Geran-2" }, { name: "Geran-3" }]);
    expect(counterpartIdsFor(e, catalog, "geran-2")).toEqual([]);
  });

  it("links none to a parent the post itself states, before the catalogue holds the link", () => {
    const plain = [drone("geran"), drone("geran-4")];
    const e = extraction([{ name: "Geran-4", variantOf: "geran" }]);
    expect(counterpartIdsFor(e, plain, "geran-4")).toEqual([]);
    expect(counterpartIdsFor(e, plain, "geran")).toEqual([]);
  });

  it("still links an unrelated system named in the same post", () => {
    const e = extraction([{ name: "Geran-2" }, { name: "bayraktar" }]);
    expect(counterpartIdsFor(e, catalog, "geran-2")).toEqual(["bayraktar"]);
    expect(counterpartIdsFor(e, catalog, "bayraktar")).toEqual(["geran-2"]);
  });

  it("knows ancestors, descendants and siblings, and not the rest", () => {
    const deep = [
      drone("a"),
      drone("b", { variantOfId: "a" }),
      drone("c", { variantOfId: "b" }),
      drone("d", { variantOfId: "a" }),
      drone("x"),
    ];
    const idx = familyIndex(deep);
    expect([...idx.relativesOf("c")].sort()).toEqual(["a", "b"]);
    expect([...idx.relativesOf("d")].sort()).toEqual(["a", "b"]);
    expect([...idx.relativesOf("a")].sort()).toEqual(["b", "c", "d"]);
    expect(idx.relativesOf("x").size).toBe(0);
  });
});

describe("the repair of counterparts held in storage", () => {
  const typed = (target: string, over: Partial<SystemRelationClaim> = {}): SystemRelationClaim => ({
    id: `rel-${target}-counterpart_to`,
    targetSystemId: target,
    kind: "counterpart_to",
    status: "verified",
    date: "",
    ...over,
  });
  const setup = () => {
    let drones = [
      drone("geran", {
        variantIds: ["geran-2", "geran-3"],
        counterpartIds: ["geran-2", "geran-3", "bayraktar"],
        relations: [typed("geran-2"), typed("bayraktar")],
      }),
      drone("geran-2", {
        variantOfId: "geran",
        counterpartIds: ["geran", "geran-3", "bayraktar"],
      }),
      drone("geran-3", { variantOfId: "geran", counterpartIds: ["geran", "geran-2"] }),
      drone("bayraktar", { counterpartIds: ["geran", "geran-2"] }),
    ];
    const repo = {
      list: () => drones,
      get: (id: string) => drones.find((d) => d.id === id),
      upsert: (d: Drone) => {
        drones = drones.map((x) => (x.id === d.id ? d : x));
      },
    } as unknown as DroneRepository;
    const procs: ProcurementRepository = { list: () => [], add: () => {}, update: () => {} };
    return { repo, procs, drones: () => drones };
  };

  it("removes variant, parent and sibling ids on both ends and keeps the others", () => {
    const s = setup();
    const rep = repairCatalog(s.repo, s.procs);
    const by = new Map(s.drones().map((d) => [d.id, d]));
    expect(by.get("geran")!.counterpartIds).toEqual(["bayraktar"]);
    expect(by.get("geran-2")!.counterpartIds).toEqual(["bayraktar"]);
    expect(by.get("geran-3")!.counterpartIds).toEqual([]);
    expect(by.get("bayraktar")!.counterpartIds).toEqual(["geran", "geran-2"]);
    expect(
      by
        .get("geran")!
        .relations!.filter((r) => r.kind === "counterpart_to")
        .map((r) => r.targetSystemId),
    ).toEqual(["bayraktar"]);
    expect(rep.counterpartsRemoved).toBe(2 + 2 + 2);
    // What was taken out is kept whole for the ledger event.
    expect(rep.removed.counterparts).toEqual([
      { droneId: "geran", name: by.get("geran")!.name, ids: ["geran-2", "geran-3"] },
      { droneId: "geran-2", name: by.get("geran-2")!.name, ids: ["geran", "geran-3"] },
      { droneId: "geran-3", name: by.get("geran-3")!.name, ids: ["geran", "geran-2"] },
    ]);
    expect(rep.entries.some((e) => e.kind === "relations" && e.droneId === "geran")).toBe(true);
  });

  it("previews without writing, and changes nothing the second time", () => {
    const s = setup();
    const before = JSON.stringify(s.drones());
    const preview = repairCatalog(s.repo, s.procs, { apply: false });
    expect(preview.counterpartsRemoved).toBeGreaterThan(0);
    expect(JSON.stringify(s.drones())).toBe(before);
    repairCatalog(s.repo, s.procs);
    const once = JSON.stringify(s.drones());
    const again = repairCatalog(s.repo, s.procs);
    expect(again.counterpartsRemoved).toBe(0);
    expect(again.entries).toEqual([]);
    expect(JSON.stringify(s.drones())).toBe(once);
  });

  it("keeps a link an analyst confirmed", () => {
    const s = setup();
    const geran = s.drones()[0]!;
    s.repo.upsert({
      ...geran,
      relations: [
        typed("geran-2", { review: { verdict: "confirmed", by: "analyst", at: "2026-12-01" } }),
      ],
    });
    repairCatalog(s.repo, s.procs);
    const by = new Map(s.drones().map((d) => [d.id, d]));
    expect(by.get("geran")!.counterpartIds).toContain("geran-2");
    expect(by.get("geran-2")!.counterpartIds).toContain("geran");
    expect(by.get("geran")!.counterpartIds).not.toContain("geran-3");
  });
});
