import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Candidate, Drone } from "@/entities/drone/types";
import { RemoteStore } from "@/shared/infra/storage/remote-store";

const {
  storeLoadPage,
  storeLoadVersions,
  storeLoadDocuments,
  storeQueueVersions,
  storeSettledFacts,
} = vi.hoisted(() => ({
  storeQueueVersions: vi.fn(),
  storeSettledFacts: vi.fn(),
  storeLoadPage: vi.fn(),
  storeLoadVersions: vi.fn(),
  storeLoadDocuments: vi.fn(),
}));

vi.mock("@/shared/infra/storage/store.functions", () => ({
  storeLoadPage,
  storeLoadVersions,
  storeLoadDocuments,
  storeQueueVersions,
  storeSettledFacts,
  storeSeed: vi.fn(),
  storePut: vi.fn(),
  storeRemove: vi.fn(),
  storeClaim: vi.fn(),
  storeRelease: vi.fn(),
}));

const drone = (id: string) => ({ id }) as Drone;

describe("RemoteStore.load", () => {
  beforeEach(() => storeLoadPage.mockReset());

  it("resumes at the server cursor and counts only delivered documents toward the cap", async () => {
    const next = { createdAt: "2026-01-01T00:00:00.123456Z", id: "a" };
    const item = (id: string) => ({ doc: { id }, rev: 1 });
    storeLoadPage
      .mockResolvedValueOnce(
        JSON.stringify({ initialized: true, items: [item("a")], hasMore: true, next }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({ initialized: true, items: [item("b")], hasMore: false }),
      );
    expect(await new RemoteStore().load("dispatches")).toEqual([item("a"), item("b")]);
    expect(storeLoadPage).toHaveBeenLastCalledWith({
      data: { c: "dispatches", offset: 1, after: next },
    });
  });

  it("walks bounded pages instead of asking the transport for the whole catalog", async () => {
    storeLoadPage
      .mockResolvedValueOnce(
        JSON.stringify({
          initialized: true,
          items: [{ doc: drone("a"), rev: 1 }],
          hasMore: true,
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          initialized: true,
          items: [{ doc: drone("b"), rev: 2 }],
          hasMore: false,
        }),
      );

    const loaded = await new RemoteStore().load("drones");
    expect(loaded).toEqual([
      { doc: drone("a"), rev: 1 },
      { doc: drone("b"), rev: 2 },
    ]);
    expect(storeLoadPage).toHaveBeenNthCalledWith(1, { data: { c: "drones", offset: 0 } });
    expect(storeLoadPage).toHaveBeenNthCalledWith(2, { data: { c: "drones", offset: 1 } });
  });

  it("keeps one copy when an insert shifts a page boundary", async () => {
    storeLoadPage
      .mockResolvedValueOnce(
        JSON.stringify({
          initialized: true,
          items: [{ doc: drone("a"), rev: 1 }],
          hasMore: true,
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          initialized: true,
          items: [
            { doc: drone("a"), rev: 1 },
            { doc: drone("b"), rev: 2 },
          ],
          hasMore: false,
        }),
      );

    await expect(new RemoteStore().load("drones")).resolves.toEqual([
      { doc: drone("a"), rev: 1 },
      { doc: drone("b"), rev: 2 },
    ]);
  });

  it("keeps null as an uninitialised collection rather than an empty catalog", async () => {
    storeLoadPage.mockResolvedValue(
      JSON.stringify({ initialized: false, items: [], hasMore: false }),
    );
    await expect(new RemoteStore().load("sources")).resolves.toBeNull();
  });

  it("refuses a page that claims more data but makes no progress", async () => {
    storeLoadPage.mockResolvedValue(
      JSON.stringify({ initialized: true, items: [], hasMore: true }),
    );
    await expect(new RemoteStore().load("candidates")).rejects.toThrow(/made no progress/);
  });
});

describe("RemoteStore.loadUpdated", () => {
  const entry = (id: string, version: string, rev = 0) => ({ doc: drone(id), rev, version });
  const held = (...entries: ReturnType<typeof entry>[]) =>
    new Map(entries.map((e) => [e.doc.id, e]));
  const versions = (...rows: [string, string][]) =>
    storeLoadVersions.mockResolvedValue(JSON.stringify(rows));

  beforeEach(() => {
    storeLoadPage.mockReset();
    storeLoadVersions.mockReset();
    storeLoadDocuments.mockReset();
  });

  it("reads only what changed or is new, in the stored order, and drops what is gone", async () => {
    const same = entry("a", "0.1");
    versions(["new", "0.9"], ["a", "0.1"], ["b", "1.8"]);
    storeLoadDocuments.mockResolvedValue(
      JSON.stringify({ items: [entry("b", "1.8", 1), entry("new", "0.9")], rest: [] }),
    );

    const loaded = await new RemoteStore(true).loadUpdated(
      "drones",
      held(same, entry("b", "0.2"), entry("deleted", "0.3")),
    );

    expect(loaded?.map((e) => [e.doc.id, e.rev])).toEqual([
      ["new", 0],
      ["a", 0],
      ["b", 1],
    ]);
    expect(loaded?.[1]).toBe(same);
    expect(storeLoadDocuments.mock.calls).toEqual([[{ data: { c: "drones", ids: ["new", "b"] } }]]);
    expect(storeLoadPage).not.toHaveBeenCalled();
  });

  it("reads an entry that was deleted and added again at the same revision", async () => {
    versions(["a", "0.7"]);
    storeLoadDocuments.mockResolvedValue(JSON.stringify({ items: [entry("a", "0.7")], rest: [] }));
    await new RemoteStore(true).loadUpdated("drones", held(entry("a", "0.1")));
    expect(storeLoadDocuments).toHaveBeenCalledTimes(1);
  });

  it("asks again for what did not fit, and leaves out one deleted in between", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `d${i}`);
    versions(...ids.map((id): [string, string] => [id, "1.5"]));
    storeLoadDocuments.mockImplementation(({ data }: { data: { ids: string[] } }) => {
      const kept = data.ids.filter((id) => id !== "d3");
      return Promise.resolve(
        JSON.stringify({
          items: kept.slice(0, 120).map((id) => entry(id, "1.5", 1)),
          rest: kept.slice(120),
        }),
      );
    });

    const loaded = await new RemoteStore(true).loadUpdated("drones", held(entry("d0", "0.1")));

    expect(loaded?.map((e) => e.doc.id)).toEqual(ids.filter((id) => id !== "d3"));
    expect(
      storeLoadDocuments.mock.calls.every(([call]) => (call.data.ids as string[]).length <= 200),
    ).toBe(true);
  });

  it("stops when the server keeps sending the ids back", async () => {
    versions(["a", "1.5"]);
    storeLoadDocuments.mockResolvedValue(JSON.stringify({ items: [], rest: ["a"] }));
    await expect(
      new RemoteStore(true).loadUpdated("drones", held(entry("a", "0.1"))),
    ).rejects.toThrow(/made no progress/);
  });

  it("loads the whole collection from a store without revisions, or with nothing held", async () => {
    storeLoadPage.mockResolvedValue(
      JSON.stringify({ initialized: true, items: [entry("a", "0.1")], hasMore: false }),
    );
    await new RemoteStore(false).loadUpdated("drones", held(entry("a", "0.1")));
    await new RemoteStore(true).loadUpdated("drones", new Map());
    expect(storeLoadPage).toHaveBeenCalledTimes(2);
    expect(storeLoadVersions).not.toHaveBeenCalled();
  });
});

describe("RemoteStore.queueReader", () => {
  const entry = (id: string, version: string, status = "pending") => ({
    doc: { id, status } as Candidate,
    rev: 0,
    version,
  });
  const held = (...entries: ReturnType<typeof entry>[]) =>
    new Map(entries.map((e) => [e.doc.id, e]));

  beforeEach(() => {
    storeLoadPage.mockReset();
    storeLoadDocuments.mockReset();
    storeQueueVersions.mockReset();
  });

  it("reads the waiting ones by id and never a page of the collection", async () => {
    storeQueueVersions.mockResolvedValue(JSON.stringify([["a", "0.1"]]));
    storeLoadDocuments.mockResolvedValue(JSON.stringify({ items: [entry("a", "0.1")], rest: [] }));
    const rows = await new RemoteStore(true).queueReader!.queue(new Map());
    expect(rows.map((r) => r.doc.id)).toEqual(["a"]);
    expect(storeQueueVersions).toHaveBeenCalledWith({ data: { also: [] } });
    expect(storeLoadPage).not.toHaveBeenCalled();
  });

  it("follows one that left the queue, and reads it once", async () => {
    const reader = new RemoteStore(true).queueReader!;
    storeQueueVersions.mockResolvedValue(JSON.stringify([["a", "0.1"]]));
    storeLoadDocuments.mockResolvedValue(
      JSON.stringify({ items: [entry("b", "1.5", "merged")], rest: [] }),
    );
    // "deleted" was waiting too; the server has no such document any more.
    const first = await reader.queue(
      held(entry("a", "0.1"), entry("b", "0.2"), entry("deleted", "0.3")),
    );
    expect(storeLoadDocuments).toHaveBeenCalledWith({
      data: { c: "candidates", ids: ["b", "deleted"] },
    });
    expect(first.map((r) => [r.doc.id, r.doc.status])).toEqual([
      ["a", "pending"],
      ["b", "merged"],
    ]);

    storeQueueVersions.mockResolvedValue(
      JSON.stringify([
        ["a", "0.1"],
        ["b", "1.5"],
      ]),
    );
    const second = await reader.queue(new Map(first.map((r) => [r.doc.id, r])));
    expect(storeQueueVersions).toHaveBeenLastCalledWith({ data: { also: ["b"] } });
    expect(storeLoadDocuments).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it("asks for one the tab read by itself", async () => {
    storeQueueVersions.mockResolvedValue(JSON.stringify([["x", "2.1"]]));
    storeLoadDocuments.mockResolvedValue(
      JSON.stringify({ items: [entry("x", "2.1", "merged")], rest: [] }),
    );
    const rows = await new RemoteStore(true).queueReader!.queue(new Map(), ["x"]);
    expect(storeQueueVersions).toHaveBeenCalledWith({ data: { also: ["x"] } });
    expect(rows.map((r) => r.doc.id)).toEqual(["x"]);
  });

  it("is absent where the store has no versions", () => {
    expect(new RemoteStore(false).queueReader).toBeUndefined();
  });
});
