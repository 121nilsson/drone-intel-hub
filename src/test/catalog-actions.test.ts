// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type {
  CatalogAction,
  CatalogActionRepo,
  CatalogOp,
} from "@/shared/contracts/catalog-action-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import {
  decideIntent,
  decideRevert,
  forwardOpState,
} from "@/shared/infra/autonomy/catalog-action-plan";
import {
  recoverIntents,
  revertAction,
  runCatalogAction,
  type CatalogActionInput,
} from "@/shared/infra/autonomy/catalog-actions.server";
import { nullCatalogActionRepo } from "@/shared/infra/null-repos/catalogActions";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const drone = (id: string, name = id): Drone =>
  ({ id, name, aliases: [], specs: [], counterpartIds: [] }) as unknown as Drone;
const op = (id: string, expectedRevision: number | null, doc: Drone | null): CatalogOp => ({
  collection: "drones",
  id,
  expectedRevision,
  doc,
});

describe("what to do with a stored state (pure)", () => {
  const before = drone("a", "before");
  const after = drone("a", "after");
  const forward = [op("a", 0, after)];
  const inverse = [op("a", null, before)];

  it("reads an op as pending, applied or diverged by the stored copy", () => {
    expect(forwardOpState(forward[0]!, { rev: 0, doc: before })).toBe("pending");
    expect(forwardOpState(forward[0]!, { rev: 1, doc: after })).toBe("applied");
    expect(forwardOpState(forward[0]!, { rev: 5, doc: drone("a", "someone else") })).toBe(
      "diverged",
    );
    expect(forwardOpState(op("a", 0, null), null)).toBe("applied");
    expect(forwardOpState(op("n", null, drone("n")), null)).toBe("pending");
  });

  it("crash between intent and apply: nothing was written, so the action fails", () => {
    expect(decideIntent(forward, inverse, [{ rev: 0, doc: before }])).toEqual({
      do: "mark_failed",
      restore: [],
    });
  });

  it("crash after the whole write: the action is marked applied at the stored revisions", () => {
    expect(decideIntent(forward, inverse, [{ rev: 1, doc: after }])).toEqual({
      do: "mark_applied",
      left: { "drones/a": 1 },
    });
  });

  it("partial apply: restores only what was written, and never a document edited since", () => {
    const two = [op("a", 0, after), op("b", 0, drone("b", "after"))];
    const back = [op("a", null, before), op("b", null, drone("b", "before"))];
    const written = decideIntent(two, back, [
      { rev: 1, doc: after },
      { rev: 0, doc: drone("b", "before") },
    ]);
    expect(written).toEqual({
      do: "roll_back",
      restore: [{ op: back[0], expectedRevision: 1 }],
    });
    // The second document was edited by someone else: not ours to touch.
    const edited = decideIntent(two, back, [
      { rev: 1, doc: after },
      { rev: 9, doc: drone("b", "edited") },
    ]);
    expect(edited).toMatchObject({ do: "roll_back" });
    expect((edited as { restore: unknown[] }).restore).toHaveLength(1);
  });

  it("reverting twice does nothing the second time, and an unapplied action is refused", () => {
    expect(decideRevert("reverted", { "drones/a": 1 }, inverse, [{ rev: 2, doc: before }])).toEqual(
      { do: "noop" },
    );
    expect(decideRevert("failed", undefined, inverse, [])).toMatchObject({ do: "refuse" });
    expect(decideRevert("applied", undefined, inverse, [])).toMatchObject({ do: "refuse" });
  });

  it("a target that moved since the action is a conflict, never an overwrite", () => {
    expect(decideRevert("applied", { "drones/a": 1 }, inverse, [{ rev: 2, doc: after }])).toEqual({
      do: "conflict",
      targets: ["drones/a"],
    });
    expect(decideRevert("applied", { "drones/a": 1 }, inverse, [{ rev: 1, doc: after }])).toEqual({
      do: "apply",
      ops: [{ op: inverse[0], expectedRevision: 1 }],
    });
    // A document deleted by the action stays absent until it is restored.
    expect(decideRevert("applied", { "drones/a": null }, inverse, [null])).toMatchObject({
      do: "apply",
    });
    expect(
      decideRevert("applied", { "drones/a": null }, inverse, [{ rev: 0, doc: after }]),
    ).toEqual({ do: "conflict", targets: ["drones/a"] });
  });
});

/** A journal that keeps rows in memory and enforces the same status moves as the SQL adapter. */
function memoryJournal(): CatalogActionRepo & { rows: Map<string, CatalogAction> } {
  const rows = new Map<string, CatalogAction>();
  let n = 0;
  const move = (id: string, from: CatalogAction["status"], patch: Partial<CatalogAction>) => {
    const row = rows.get(id);
    if (!row || row.status !== from) return false;
    rows.set(id, { ...row, ...patch });
    return true;
  };
  return {
    rows,
    async begin(a) {
      const id = `act-${++n}`;
      rows.set(id, {
        ...JSON.parse(JSON.stringify(a)),
        id,
        at: new Date().toISOString(),
        status: "intent",
        ledgerEventId: null,
        revertedAt: null,
        revertedBy: null,
      });
      return id;
    },
    async markApplied(id, left) {
      const row = rows.get(id);
      return move(id, "intent", {
        status: "applied",
        forward: { ...row!.forward, left },
      });
    },
    async markFailed(id) {
      return move(id, "intent", { status: "failed" });
    },
    async markReverted(id, by) {
      return move(id, "applied", { status: "reverted", revertedBy: by });
    },
    async linkLedgerEvent(id, eventId) {
      rows.set(id, { ...rows.get(id)!, ledgerEventId: eventId });
    },
    async get(id) {
      return rows.get(id) ?? null;
    },
    async openIntents() {
      return [...rows.values()].filter((r) => r.status === "intent");
    },
  };
}

async function setup(drones: Drone[]) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  await store.seed("candidates", []);
  await store.seed("dispatches", []);
  // The browser store has no by-id lookup; the server stores do, and the journal relies on it.
  Object.assign(store, {
    loadByIds: async (c: "drones", ids: string[]) =>
      ((await store.load(c)) ?? []).filter((v) => ids.includes(v.doc.id)),
  });
  const journal = memoryJournal();
  const ledger: string[] = [];
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({
    backend,
    catalogActions: journal,
    ledger: {
      ...nullLedgerRepo,
      append: async (r) => {
        ledger.push(r.action);
        return `ev-${ledger.length}`;
      },
    },
  });
  const read = async (id: string) =>
    ((await store.load("drones")) ?? []).find((d) => d.doc.id === id);
  return { store, journal, ledger, read };
}

const input = (forward: CatalogOp[], inverse: CatalogOp[]): CatalogActionInput => ({
  kind: "test_action",
  actor: "test",
  targets: forward.map((o) => ({ collection: "drones" as const, id: o.id })),
  postconditions: [],
  forward,
  inverse,
  evidence: {},
  ledger: {
    action: "alias_auto_applied",
    actor: "test",
    actorKind: "system",
    targetCollection: "drones",
    targetId: "a",
  },
});

describe("the catalogue action journal", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => {
    setServerServices(null);
    vi.restoreAllMocks();
  });

  it("applies with a revision check, records the ledger event id, and reverts exactly", async () => {
    const { read, journal } = await setup([drone("a", "before")]);
    const start = (await read("a"))!;
    const result = await runCatalogAction(
      input([op("a", start.rev, drone("a", "after"))], [op("a", null, start.doc)]),
    );
    expect(result).toMatchObject({ status: "applied", ledgerEventId: "ev-1" });
    if (result.status !== "applied") return;
    expect((await read("a"))!.doc.name).toBe("after");
    expect(journal.rows.get(result.id)).toMatchObject({
      status: "applied",
      ledgerEventId: "ev-1",
    });

    expect(await revertAction(result.id, { by: "analyst" })).toMatchObject({ status: "reverted" });
    expect((await read("a"))!.doc).toEqual(start.doc);
    expect(journal.rows.get(result.id)).toMatchObject({
      status: "reverted",
      revertedBy: "analyst",
    });
    // A second undo does nothing.
    expect(await revertAction(result.id)).toEqual({ status: "noop" });
    expect((await read("a"))!.doc).toEqual(start.doc);
  });

  it("refuses an undo when the document changed since, and overwrites nothing", async () => {
    const { read, store } = await setup([drone("a", "before")]);
    const start = (await read("a"))!;
    const result = await runCatalogAction(
      input([op("a", start.rev, drone("a", "after"))], [op("a", null, start.doc)]),
    );
    if (result.status !== "applied") throw new Error("expected applied");
    const mid = (await read("a"))!;
    await store.put("drones", drone("a", "edited by an analyst"), mid.rev);
    expect(await revertAction(result.id)).toEqual({ status: "conflict", targets: ["drones/a"] });
    expect((await read("a"))!.doc.name).toBe("edited by an analyst");
  });

  it("a stale forward write is a conflict: the earlier documents of the action are put back", async () => {
    const { read, store, journal } = await setup([drone("a"), drone("b")]);
    const a = (await read("a"))!;
    const b = (await read("b"))!;
    await store.put("drones", drone("b", "moved on"), b.rev);
    const result = await runCatalogAction(
      input(
        [op("a", a.rev, drone("a", "after")), op("b", b.rev, drone("b", "after"))],
        [op("a", null, a.doc), op("b", null, b.doc)],
      ),
    );
    expect(result).toMatchObject({ status: "conflict", targets: ["drones/b"] });
    expect((await read("a"))!.doc).toEqual(a.doc);
    expect((await read("b"))!.doc.name).toBe("moved on");
    expect([...journal.rows.values()][0]!.status).toBe("failed");
  });

  it("deletes and restores a document, and creates and removes one", async () => {
    const { read, store } = await setup([drone("a")]);
    const a = (await read("a"))!;
    const gone = await runCatalogAction(input([op("a", a.rev, null)], [op("a", null, a.doc)]));
    if (gone.status !== "applied") throw new Error("expected applied");
    expect(await read("a")).toBeUndefined();
    expect(await revertAction(gone.id)).toMatchObject({ status: "reverted" });
    expect((await read("a"))!.doc).toEqual(a.doc);

    const made = await runCatalogAction(input([op("n", null, drone("n"))], [op("n", null, null)]));
    if (made.status !== "applied") throw new Error("expected applied");
    expect(await read("n")).toBeDefined();
    expect(await revertAction(made.id)).toMatchObject({ status: "reverted" });
    expect(await read("n")).toBeUndefined();
    expect(await store.load("drones")).toHaveLength(1);
  });

  it("recovers a crash between intent and apply by closing the action as failed", async () => {
    const { read, journal } = await setup([drone("a", "before")]);
    const a = (await read("a"))!;
    const id = await journal.begin({
      kind: "test_action",
      actor: "test",
      targets: [{ collection: "drones", id: "a" }],
      postconditions: [],
      forward: { ops: [op("a", a.rev, drone("a", "after"))] },
      inverse: { ops: [op("a", null, a.doc)] },
      evidence: {},
    });
    expect(await recoverIntents()).toEqual({ applied: [], failed: [id], stuck: [] });
    expect((await read("a"))!.doc).toEqual(a.doc);
    expect(journal.rows.get(id)!.status).toBe("failed");
  });

  it("recovers a write that landed but was never marked, as applied", async () => {
    const { read, store, journal } = await setup([drone("a", "before")]);
    const a = (await read("a"))!;
    const id = await journal.begin({
      kind: "test_action",
      actor: "test",
      targets: [{ collection: "drones", id: "a" }],
      postconditions: [],
      forward: { ops: [op("a", a.rev, drone("a", "after"))] },
      inverse: { ops: [op("a", null, a.doc)] },
      evidence: {},
    });
    await store.put("drones", drone("a", "after"), a.rev);
    expect(await recoverIntents()).toEqual({ applied: [id], failed: [], stuck: [] });
    const row = journal.rows.get(id)!;
    expect(row.status).toBe("applied");
    // And it can now be undone exactly.
    expect(await revertAction(id)).toMatchObject({ status: "reverted" });
    expect((await read("a"))!.doc).toEqual(a.doc);
  });

  it("recovers a partial apply by restoring the part that was written", async () => {
    const { read, store, journal } = await setup([drone("a", "before"), drone("b", "before")]);
    const a = (await read("a"))!;
    const b = (await read("b"))!;
    const id = await journal.begin({
      kind: "test_action",
      actor: "test",
      targets: [
        { collection: "drones", id: "a" },
        { collection: "drones", id: "b" },
      ],
      postconditions: [],
      forward: {
        ops: [op("a", a.rev, drone("a", "after")), op("b", b.rev, drone("b", "after"))],
      },
      inverse: { ops: [op("a", null, a.doc), op("b", null, b.doc)] },
      evidence: {},
    });
    await store.put("drones", drone("a", "after"), a.rev); // crash before b
    expect(await recoverIntents()).toEqual({ applied: [], failed: [id], stuck: [] });
    expect((await read("a"))!.doc).toEqual(a.doc);
    expect((await read("b"))!.doc).toEqual(b.doc);
  });

  it("does nothing without a database", async () => {
    setServerServices({
      backend: {
        kind: "none",
        capabilities: { revisions: false, sql: false },
        serverStorage: false,
        documents: async () => {
          throw new Error("unused");
        },
        archiveCounts: async () => null,
      },
      catalogActions: nullCatalogActionRepo,
    });
    expect(await runCatalogAction(input([op("a", 0, drone("a"))], [op("a", null, null)]))).toEqual({
      status: "unavailable",
      reason: "no database configured",
    });
    expect(await recoverIntents()).toEqual({ applied: [], failed: [], stuck: [] });
  });
});
