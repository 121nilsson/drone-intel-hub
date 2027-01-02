import { describe, expect, it, vi } from "vitest";
import type { Procurement } from "@/entities/procurement/types";
import type { Candidate } from "@/entities/drone/types";
import type { DocumentStore, VersionedDoc } from "@/shared/contracts/store";
import {
  LocalCandidateRepository,
  LocalProcurementRepository,
} from "@/shared/infra/storage/local-repository";
import { CANDIDATES_BEHIND_MS } from "@/shared/infra/storage/local/candidate-repository";

/**
 * A reload asks the store for what changed and keeps the rest of what it read before. The risk is an
 * edit that never reached the store: it must not pass for the stored copy.
 */
const contract = (id: string, company: string, version: string): VersionedDoc<Procurement> => ({
  doc: { id, company } as Procurement,
  rev: 0,
  version,
});

function attached(first: VersionedDoc<Procurement>[]) {
  const stored = { rows: first };
  const loadUpdated = vi.fn(
    async (_c: string, held: ReadonlyMap<string, VersionedDoc<Procurement>>) =>
      stored.rows.map((row) => {
        const have = held.get(row.doc.id);
        return have?.version === row.version ? have : row;
      }),
  );
  const put = vi.fn();
  const load = vi.fn(async () => stored.rows);
  const store = { load, loadUpdated, put } as unknown as DocumentStore;
  return { store, stored, load, loadUpdated, put };
}

describe("reload with a store that knows what changed", () => {
  it("keeps the documents that did not change and takes the one that did", async () => {
    const s = attached([contract("a", "A", "0.1"), contract("b", "B", "0.2")]);
    const repo = new LocalProcurementRepository();
    await repo.attach(s.store);
    const [a] = repo.list();
    s.stored.rows = [contract("a", "A", "0.1"), contract("b", "B2", "1.3")];

    await repo.reload();

    expect(s.load).toHaveBeenCalledTimes(1);
    expect(repo.list()[0]).toBe(a);
    expect(repo.list()[1]?.company).toBe("B2");
  });

  it("renders nothing again when nothing changed", async () => {
    const s = attached([contract("a", "A", "0.1")]);
    const repo = new LocalProcurementRepository();
    await repo.attach(s.store);
    const before = repo.list();
    const seen = vi.fn();
    repo.subscribe(seen);

    await repo.reload();

    expect(repo.list()).toBe(before);
    expect(seen).not.toHaveBeenCalled();
  });

  it("drops a deleted document", async () => {
    const s = attached([contract("a", "A", "0.1"), contract("b", "B", "0.2")]);
    const repo = new LocalProcurementRepository();
    await repo.attach(s.store);
    s.stored.rows = [contract("b", "B", "0.2")];
    await repo.reload();
    expect(repo.list().map((p) => p.id)).toEqual(["b"]);
  });

  it("puts the stored copy back after a write that failed, though its version is the same", async () => {
    const s = attached([contract("a", "A", "0.1")]);
    s.put.mockRejectedValue(new Error("offline"));
    const repo = new LocalProcurementRepository();
    Object.assign(repo, { retryDelaysMs: [] });
    await repo.attach(s.store);

    repo.update({ id: "a", company: "edited" } as Procurement);
    expect(repo.list()[0]?.company).toBe("edited");
    await repo.flush();

    expect(repo.list()[0]?.company).toBe("A");
    await repo.reload();
    expect(s.loadUpdated).toHaveBeenCalled();
    expect(repo.list()[0]?.company).toBe("A");
  });
});

describe("candidates nobody has followed for a while", () => {
  const row = (id: string, version: string) => ({
    doc: { id, status: "pending" } as Candidate,
    rev: 0,
    version,
  });

  it("are read again when a write overtook the first read", async () => {
    vi.useFakeTimers();
    try {
      let rows = [row("a", "0.1")];
      let during = () => {};
      const loadUpdated = vi.fn(async () => {
        const answer = [...rows];
        during();
        during = () => {};
        return answer;
      });
      const put = vi.fn(async (_c: string, doc: Candidate) => {
        rows = rows.map((r) => (r.doc.id === doc.id ? { doc, rev: 1, version: "1.9" } : r));
        return 1;
      });
      const repo = new LocalCandidateRepository();
      repo.attachLater({
        load: async () => [...rows],
        loadUpdated,
        put,
      } as unknown as DocumentStore);
      await repo.load();
      await vi.advanceTimersByTimeAsync(CANDIDATES_BEHIND_MS + 1);
      rows = [row("b", "0.2"), ...rows];
      during = () => repo.update("a", { status: "discarded" });

      await repo.load();

      expect(loadUpdated).toHaveBeenCalledTimes(2);
      expect(repo.list().map((c) => [c.id, c.status])).toEqual([
        ["b", "pending"],
        ["a", "discarded"],
      ]);
      expect(repo.behind).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("are caught up by load, and not before", async () => {
    vi.useFakeTimers();
    try {
      const rows = [row("a", "0.1")];
      const loadUpdated = vi.fn(async () => [...rows]);
      const repo = new LocalCandidateRepository();
      repo.attachLater({ load: async () => [...rows], loadUpdated } as unknown as DocumentStore);
      await repo.load();
      expect(repo.unfollowed).toBe(true);
      rows.unshift(row("b", "0.2"));

      await vi.advanceTimersByTimeAsync(CANDIDATES_BEHIND_MS);
      expect(repo.behind).toBe(false);
      await repo.load();
      expect(loadUpdated).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(repo.behind).toBe(true);
      await Promise.all([repo.load(), repo.load()]);
      expect(loadUpdated).toHaveBeenCalledTimes(1);
      expect(repo.list().map((c) => c.id)).toEqual(["b", "a"]);
      expect(repo.behind).toBe(false);

      const stop = repo.subscribe(() => {});
      expect(repo.unfollowed).toBe(false);
      stop();
      expect(repo.unfollowed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
