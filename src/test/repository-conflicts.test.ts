import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  DocumentConflictError,
  type Collection,
  type CollectionMap,
  type DocumentStore,
  type VersionedDoc,
} from "@/shared/contracts/store";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";

/**
 * A store two writers share, whose `load` gives only the newest posts, as Postgres does. `elsewhere`
 * is the other writer. `hold` keeps the next write waiting, so that edits can queue up behind it.
 */
class SharedStore implements DocumentStore {
  rows = new Map<string, { doc: RawDispatch; rev: number }>();
  window = 2;
  loads = 0;
  private gate: Promise<void> | null = null;
  failNextPut: Error | null = null;
  failNextRemove: Error | null = null;
  loseNextReply = false;

  hold() {
    let open = () => {};
    this.gate = new Promise((resolve) => (open = resolve));
    return () => {
      this.gate = null;
      open();
    };
  }
  elsewhere(id: string, patch: Partial<RawDispatch>) {
    const row = this.rows.get(id)!;
    this.rows.set(id, { doc: { ...row.doc, ...patch }, rev: row.rev + 1 });
  }
  async load<C extends Collection>() {
    this.loads++;
    return [...this.rows.values()]
      .sort((a, b) => b.doc.createdAt.localeCompare(a.doc.createdAt))
      .slice(0, this.window) as unknown as VersionedDoc<CollectionMap[C]>[];
  }
  async loadByIds<C extends Collection>(_c: C, ids: string[]) {
    return ids.flatMap((id) => this.rows.get(id) ?? []) as unknown as VersionedDoc<
      CollectionMap[C]
    >[];
  }
  async seed() {}
  async put<C extends Collection>(c: C, doc: CollectionMap[C], expected: number | null) {
    await this.gate;
    if (this.failNextPut) {
      const e = this.failNextPut;
      this.failNextPut = null;
      throw e;
    }
    const d = doc as unknown as RawDispatch;
    const row = this.rows.get(d.id);
    if ((row?.rev ?? null) !== expected) throw new DocumentConflictError(c, d.id);
    const rev = (expected ?? 0) + 1;
    this.rows.set(d.id, { doc: d, rev });
    if (this.loseNextReply) {
      this.loseNextReply = false;
      throw new DocumentConflictError(c, d.id);
    }
    return rev;
  }
  async remove(_c: Collection, id: string) {
    if (this.failNextRemove) {
      const e = this.failNextRemove;
      this.failNextRemove = null;
      throw e;
    }
    this.rows.delete(id);
  }
}

class Repo extends LocalDispatchRepository {
  confirmed(id: string, patch: Partial<RawDispatch>) {
    return this.editConfirmed(id, (fresh) => ({ ...fresh, ...patch }));
  }
  protected override retryDelaysMs = [];
  remove(id: string) {
    this.items = this.items.filter((d) => d.id !== id);
    this.drop(id);
  }
  /** An edit that cannot be made again on another copy. */
  replace(doc: RawDispatch) {
    this.items = this.items.map((d) => (d.id === doc.id ? doc : d));
    this.save(doc);
  }
}

const post = (id: string, day: number, over: Partial<RawDispatch> = {}): RawDispatch => ({
  id,
  sourceId: "s",
  sourceName: "Source",
  externalId: id,
  url: `https://example.com/${id}`,
  text: `Text of ${id}`,
  createdAt: `2026-12-0${day}T00:00:00Z`,
  status: "pending",
  ...over,
});

async function setUp() {
  const store = new SharedStore();
  for (const d of [post("old", 1), post("a", 2), post("b", 3)])
    store.rows.set(d.id, { doc: d, rev: 1 });
  const repo = new Repo();
  await repo.attach(store);
  const problems: string[] = [];
  repo.onStorageError((m) => problems.push(m));
  const cached = (id: string) => repo.list().find((d) => d.id === id);
  const stored = (id: string) => store.rows.get(id)?.doc;
  return { store, repo, problems, cached, stored };
}

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("a save that meets another writer's change", () => {
  it("keeps the other's change under every edit that waited behind it", async () => {
    const { store, repo, stored, cached, problems } = await setUp();
    const release = store.hold();
    repo.update("a", { status: "processed" });
    repo.update("a", { outcome: "queued" });
    store.elsewhere("a", { error: "written elsewhere" });
    release();
    await repo.flush();
    const whole = { status: "processed", outcome: "queued", error: "written elsewhere" };
    expect(stored("a")).toMatchObject(whole);
    expect(cached("a")).toMatchObject(whole);
    expect(problems).toEqual([]);
  });

  it("leaves other documents alone: their unsaved edits and the next ones are kept", async () => {
    const { store, repo, stored, cached } = await setUp();
    const release = store.hold();
    repo.update("a", { status: "processed" });
    repo.update("b", { outcome: "queued" });
    store.elsewhere("a", { error: "written elsewhere" });
    release();
    repo.update("b", { status: "processed" });
    await repo.flush();
    repo.update("b", { processedAt: "2027-01-02" });
    await repo.flush();
    const whole = { status: "processed", outcome: "queued", processedAt: "2027-01-02" };
    expect(stored("b")).toMatchObject(whole);
    expect(cached("b")).toMatchObject(whole);
    expect(store.loads).toBe(1);
  });

  it("does not drop a post older than the window from the cache", async () => {
    const { store, repo, stored, cached } = await setUp();
    await repo.preload(["old"]);
    store.elsewhere("a", { error: "written elsewhere" });
    repo.update("a", { status: "processed" });
    await repo.flush();
    repo.update("old", { status: "processed" });
    await repo.flush();
    expect(cached("old")?.status).toBe("processed");
    expect(stored("old")?.status).toBe("processed");
  });

  it("says so when an edit cannot be made again, and saves the ones behind it that can", async () => {
    const { store, repo, stored, problems } = await setUp();
    const release = store.hold();
    repo.update("a", { status: "processed" });
    repo.replace({ ...post("a", 2), text: "Rewritten" });
    repo.update("a", { outcome: "queued" });
    store.elsewhere("a", { error: "written elsewhere" });
    release();
    await repo.flush();
    expect(stored("a")).toMatchObject({
      text: "Text of a",
      status: "processed",
      outcome: "queued",
      error: "written elsewhere",
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/your edit was reloaded, not saved/);
  });

  it("knows its own write when only the answer was lost", async () => {
    const { store, repo, stored, problems } = await setUp();
    store.loseNextReply = true;
    repo.update("a", { status: "processed" });
    repo.update("a", { outcome: "queued" });
    await repo.flush();
    expect(stored("a")).toMatchObject({ status: "processed", outcome: "queued" });
    expect(problems).toEqual([]);
  });

  it("saves a post added again after a delete, whatever became of the save before", async () => {
    const { store, repo, stored, cached } = await setUp();
    const release = store.hold();
    repo.update("a", { status: "processed" });
    repo.remove("a");
    repo.add(post("a", 2, { text: "Added again" }));
    store.elsewhere("a", { error: "written elsewhere" });
    release();
    await repo.flush();
    expect(stored("a")).toEqual(post("a", 2, { text: "Added again" }));
    expect(cached("a")?.text).toBe("Added again");
  });

  it("shows the document again when its delete failed", async () => {
    const { store, repo, cached, problems } = await setUp();
    store.failNextRemove = new Error("connection lost");
    repo.remove("a");
    expect(cached("a")).toBeUndefined();
    await repo.flush();
    expect(cached("a")?.text).toBe("Text of a");
    expect(problems[0]).toMatch(/could not delete/);
  });

  it("keeps an edit under way when the collection is read again", async () => {
    const { store, repo, stored, cached } = await setUp();
    const release = store.hold();
    repo.update("a", { status: "processed" });
    store.elsewhere("a", { error: "written elsewhere" });
    await repo.attach(store);
    expect(cached("a")?.status).toBe("processed");
    release();
    await repo.flush();
    expect(stored("a")).toMatchObject({ status: "processed", error: "written elsewhere" });
  });
});

describe("a confirmed edit among others", () => {
  it("is kept by the edits made while it waited, and keeps them", async () => {
    const { store, repo, stored, cached, problems } = await setUp();
    const release = store.hold();
    repo.update("a", { status: "processed" });
    const confirmed = repo.confirmed("a", { error: "confirmed" });
    repo.update("a", { outcome: "queued" });
    release();
    await confirmed;
    await repo.flush();
    const whole = { status: "processed", error: "confirmed", outcome: "queued" };
    expect(stored("a")).toMatchObject(whole);
    expect(cached("a")).toMatchObject(whole);
    expect(problems).toEqual([]);
  });
});

describe("a delete while a confirmed edit is under way", () => {
  it.each([0, 1, 2])("is followed by the post added again (%s ticks in)", async (ticks) => {
    const { repo, stored, cached, problems } = await setUp();
    const confirmed = repo.confirmed("a", { error: "confirmed" });
    for (let i = 0; i < ticks; i++) await Promise.resolve();
    repo.remove("a");
    const again = post("a", 2, { text: "Added again" });
    repo.add(again);
    await confirmed;
    await repo.flush();
    expect(stored("a")).toEqual(again);
    expect(cached("a")).toEqual(again);
    expect(problems).toEqual([]);
  });

  it("does not bring the deleted post back", async () => {
    const { repo, stored, cached } = await setUp();
    const confirmed = repo.confirmed("a", { error: "confirmed" });
    repo.remove("a");
    await confirmed;
    await repo.flush();
    expect(stored("a")).toBeUndefined();
    expect(cached("a")).toBeUndefined();
  });
});

describe("an update of a post that is not in the cache", () => {
  it("shows in the cache when the post was read in meanwhile", async () => {
    const { store, repo, cached, stored } = await setUp();
    const release = store.hold();
    repo.update("old", { status: "processed" });
    await repo.preload(["old"]);
    expect(cached("old")?.status).toBe("pending");
    release();
    await repo.flush();
    expect(cached("old")?.status).toBe("processed");
    repo.update("old", { outcome: "queued" });
    await repo.flush();
    expect(stored("old")).toMatchObject({ status: "processed", outcome: "queued" });
  });

  it("is stored", async () => {
    const { repo, stored, problems } = await setUp();
    repo.update("old", { status: "processed" });
    await repo.flush();
    expect(stored("old")).toMatchObject({ status: "processed", text: "Text of old" });
    expect(problems).toEqual([]);
  });

  it("is reported when it cannot be", async () => {
    const { store, repo, problems } = await setUp();
    store.failNextPut = new Error("connection lost");
    repo.update("old", { status: "processed" });
    await repo.flush();
    expect(problems).toHaveLength(1);
  });
});
