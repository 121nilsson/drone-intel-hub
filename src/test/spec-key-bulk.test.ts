import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import {
  DocumentConflictError,
  PermanentStoreError,
  type DocumentStore,
} from "@/shared/contracts/store";
import {
  dropSpecKey,
  renameSpecKey,
  restoreSpecKey,
  withdrawSpecKey,
} from "@/shared/infra/catalog/spec-keys";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";

const role = (value: string): SpecAttribute => ({
  key: "role",
  label: "Role",
  semantic: "role",
  semanticAuto: { at: "2026-12-01", by: "spec-key-healing" } as never,
  claims: [{ id: value, value, source: "Outlet", date: "2026-12-01" }],
  discoveredBy: "ai",
});
const drone = (i: number) => ({ id: `d${i}`, name: `D${i}`, specs: [role("scout")] }) as Drone;

async function catalogue(size: number) {
  const rows = new Map(
    Array.from({ length: size }, (_, i) => [`d${i}`, { doc: drone(i), rev: 1 }]),
  );
  const store = {
    refuse: false,
    load: async () => [...rows.values()],
    loadByIds: async (_c: string, ids: string[]) => ids.flatMap((id) => rows.get(id) ?? []),
    put: async (c: "drones", doc: Drone, rev: number) => {
      if (store.refuse) throw new PermanentStoreError("disk full");
      if (rows.get(doc.id)?.rev !== rev) throw new DocumentConflictError(c, doc.id);
      rows.set(doc.id, { doc, rev: rev + 1 });
      return rev + 1;
    },
  };
  const drones = new LocalDroneRepository();
  await drones.attach(store as unknown as DocumentStore);
  let told = 0;
  drones.subscribe(() => told++);
  /** Another session's edit, which this one has not seen. */
  const elsewhere = (id: string, specs: SpecAttribute[]) =>
    rows.set(id, { doc: { ...rows.get(id)!.doc, specs }, rev: 9 });
  return { drones, store, rows, elsewhere, told: () => told };
}

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("a key changed on many entries", () => {
  it("tells the page twice however many entries there are", async () => {
    for (const size of [3, 60]) {
      const renamed = await catalogue(size);
      expect(await renameSpecKey("role", "Task", renamed)).toEqual({ changed: size, failed: 0 });
      expect(renamed.told()).toBe(2);

      const withdrawn = await catalogue(size);
      expect(withdrawSpecKey("role", withdrawn).restored).toBe(size);
      await withdrawn.drones.flush();
      expect(withdrawn.told()).toBeLessThanOrEqual(2);
      expect([...withdrawn.rows.values()].every((r) => r.doc.specs[0]!.keyVeto)).toBe(true);
    }
  });

  it("does so also when the store takes none of it, and shows the stored entries again", async () => {
    const c = await catalogue(60);
    c.store.refuse = true;
    expect(await renameSpecKey("role", "Task", c)).toEqual({ changed: 0, failed: 60 });
    expect(c.told()).toBe(2);
    expect(c.drones.list().every((d) => d.specs[0]!.label === "Role")).toBe(true);
  });

  it("keeps what another session wrote, and puts that back when undone", async () => {
    const c = await catalogue(3);
    const other = { ...role("strike"), key: "crew" };
    c.elsewhere("d1", [other, role("bomber")]);
    const { dropped, ...change } = await dropSpecKey("role", c);
    expect(change).toEqual({ changed: 3, failed: 0 });
    expect(c.rows.get("d1")!.doc.specs).toEqual([other]);
    expect(await restoreSpecKey(dropped, c)).toEqual({ changed: 3, failed: 0 });
    expect(c.rows.get("d1")!.doc.specs).toEqual([other, role("bomber")]);
  });

  it("puts a row back only for a scope the entry still lacks", async () => {
    const c = await catalogue(1);
    const wing: SpecAttribute = { ...role("carrier"), scope: "wing" } as SpecAttribute;
    c.drones.upsert({ ...drone(0), specs: [role("scout"), wing] });
    const { dropped } = await dropSpecKey("role", c);
    c.drones.upsert({ ...drone(0), specs: [{ ...role("newer"), label: "Task" }] });
    expect(await restoreSpecKey(dropped, c)).toEqual({ changed: 1, failed: 0 });
    const values = c.rows.get("d0")!.doc.specs.map((s) => s.claims[0]!.value);
    expect(values.sort()).toEqual(["carrier", "newer"]);
  });

  it("does not count an entry where another writer's row or a deletion came first", async () => {
    const c = await catalogue(3);
    const { dropped } = await dropSpecKey("role", c);
    c.elsewhere("d0", [role("newer")]);
    c.rows.delete("d1");
    expect(await restoreSpecKey(dropped, c)).toEqual({ changed: 1, failed: 0 });
    expect(c.rows.get("d0")!.doc.specs).toEqual([role("newer")]);
    expect(c.rows.get("d2")!.doc.specs).toEqual([role("scout")]);
  });
});
