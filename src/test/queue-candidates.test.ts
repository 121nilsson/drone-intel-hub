import { afterEach, describe, expect, it, vi } from "vitest";
import {
  queueStandings,
  returnToQueuePatch,
  undoReturnPatch,
  withRevivable,
  type QueuedCandidate,
} from "@/entities/drone/queue-standing";
import {
  setAsideOf,
  settledFacts,
  stillSetAside,
  type SettledFacts,
} from "@/entities/drone/settled-facts";
import type { Candidate } from "@/entities/drone/types";
import { outletsReporting } from "@/features/intake/candidate-facts";
import {
  DocumentConflictError,
  type DocumentStore,
  type VersionedDoc,
} from "@/shared/contracts/store";
import { LocalCandidateRepository } from "@/shared/infra/storage/local-repository";
import { CANDIDATES_BEHIND_MS } from "@/shared/infra/storage/local/candidate-repository";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const DAY = 86_400_000;

const candidate = (id: string, over: Partial<Candidate> = {}, name = "Vampire"): Candidate => ({
  id,
  raw: "report",
  source: `Outlet ${id} · https://example.com/${id}`,
  createdAt: new Date(NOW - 2 * DAY).toISOString(),
  tier: 2,
  extraction: {
    name,
    aliases: [],
    operators: [],
    specs: [],
    rfBands: [],
    confidence: 0.7,
    rationale: "",
    metadata: { schemaVersion: 2, engine: "combined", analyzedAt: "" },
  },
  status: "pending",
  ...over,
});
const aged = (
  id: string,
  reason: NonNullable<Candidate["agedOut"]>["reason"],
  name?: string,
  day = 1,
) =>
  candidate(
    id,
    {
      status: "discarded",
      resolvedBy: "auto",
      agedOut: { at: `2026-12-${String(day).padStart(2, "0")}T00:00:00Z`, reason },
    },
    name,
  );

/** A server with every candidate, which can also tell the queue apart. */
function server(docs: Candidate[]) {
  const rows = new Map(docs.map((doc) => [doc.id, { doc, rev: 0 }]));
  const row = (id: string): VersionedDoc<Candidate> => {
    const r = rows.get(id)!;
    return { ...r, version: String(r.rev) };
  };
  const pick = (held: ReadonlyMap<string, VersionedDoc<Candidate>>, ids: string[]) =>
    ids.map((id) => (held.get(id)?.version === row(id).version ? held.get(id)! : row(id)));
  const store = {
    load: vi.fn(async () => [...rows.keys()].map(row)),
    seed: vi.fn(async () => {}),
    loadUpdated: vi.fn(async (_c: string, held: ReadonlyMap<string, VersionedDoc<Candidate>>) =>
      pick(held, [...rows.keys()]),
    ),
    loadById: vi.fn(async (_c: string, id: string) => (rows.has(id) ? row(id) : undefined)),
    put: vi.fn(async (_c: string, doc: Candidate, rev: number | null) => {
      if ((rows.get(doc.id)?.rev ?? null) !== rev)
        throw new DocumentConflictError("candidates", doc.id);
      rows.set(doc.id, { doc, rev: (rev ?? -1) + 1 });
      return (rev ?? -1) + 1;
    }),
    queueReader: {
      queue: vi.fn(
        async (held: ReadonlyMap<string, VersionedDoc<Candidate>>, also: readonly string[] = []) =>
          pick(
            held,
            [...rows.keys()].filter(
              (id) => rows.get(id)!.doc.status === "pending" || held.has(id) || also.includes(id),
            ),
          ),
      ),
      settledFacts: vi.fn(async (): Promise<SettledFacts> =>
        JSON.parse(JSON.stringify(settledFacts([...rows.values()].map((r) => r.doc)))),
      ),
    },
  };
  /** Another writer: the sync on the server. */
  const change = (id: string, patch: Partial<Candidate>) => {
    const r = rows.get(id)!;
    rows.set(id, { doc: { ...r.doc, ...patch }, rev: r.rev + 1 });
  };
  const stored = (id: string) => rows.get(id)!.doc;
  return { store: store as typeof store & DocumentStore, change, stored };
}
async function atTheQueue(docs: Candidate[]) {
  const s = server(docs);
  const repo = new LocalCandidateRepository();
  repo.attachLater(s.store);
  await repo.loadQueue();
  return { ...s, repo };
}
const ids = (cs: readonly { id: string }[]) => cs.map((c) => c.id).sort();

afterEach(() => vi.restoreAllMocks());

/**
 * The Queue page fetched every stored candidate for the one in twenty that waits. What it holds now
 * is not all of them, and code that takes it for all would promote a name an analyst has rejected.
 */
describe("the candidates of the Queue page", () => {
  const settled = candidate("gone", { status: "merged" });

  it("are the waiting ones, and are not passed off as all of them", async () => {
    const { repo, store } = await atTheQueue([candidate("a"), settled]);
    expect(ids(repo.inQueue())).toEqual(["a"]);
    expect(repo.queueLoaded).toBe(true);
    expect(repo.loaded).toBe(false);
    expect(() => repo.list()).toThrow(/not been loaded/);
    expect(store.load).not.toHaveBeenCalled();
    expect(store.loadUpdated).not.toHaveBeenCalled();
  });

  it("can be edited, and one that is not at hand is not silently skipped", async () => {
    const { repo, stored } = await atTheQueue([candidate("a"), settled]);
    repo.update("a", { status: "discarded", resolvedBy: "analyst" });
    await repo.flush();
    expect(stored("a").status).toBe("discarded");
    expect(() => repo.update("gone", { status: "pending" })).toThrow(/not at hand/);
  });

  it("keep one that left the queue, so its undo still works after a refresh", async () => {
    const { repo, stored } = await atTheQueue([candidate("a"), candidate("b")]);
    repo.update("a", { status: "discarded", resolvedBy: "analyst" });
    await repo.flush();
    await repo.reload();
    await repo.reload();
    repo.update("a", { status: "pending" });
    await repo.flush();
    expect(stored("a").status).toBe("pending");
  });

  it("apply an analyst's decision to one the sync settled first", async () => {
    const { repo, change, stored } = await atTheQueue([candidate("a")]);
    const problems = vi.fn();
    repo.onStorageError(problems);
    change("a", { status: "merged", resolvedInto: "x" });
    repo.update("a", { status: "discarded", resolvedBy: "analyst" });
    await repo.flush();
    expect(stored("a")).toMatchObject({ status: "discarded", resolvedBy: "analyst" });
    expect(problems).not.toHaveBeenCalled();
  });

  it("take back one that was set aside, which the page never held", async () => {
    const { repo, stored } = await atTheQueue([candidate("a"), aged("old", "uncorroborated")]);
    await repo.editConfirmed("old", (c) => ({ ...c, status: "pending" }));
    expect(stored("old").status).toBe("pending");
    expect(ids(repo.inQueue())).toEqual(["a", "old"]);
  });

  it("keep one that was taken back and settled before the next refresh", async () => {
    const { repo, change, stored } = await atTheQueue([aged("old", "uncorroborated")]);
    const problems = vi.fn();
    repo.onStorageError(problems);
    await repo.editConfirmed("old", (c) => ({ ...c, status: "pending" }));
    change("old", { status: "merged", resolvedInto: "x" });
    repo.update("old", { status: "discarded", resolvedBy: "analyst" });
    await repo.flush();
    expect(stored("old")).toMatchObject({ status: "discarded", resolvedBy: "analyst" });
    expect(problems).not.toHaveBeenCalled();
    await repo.reload();
    repo.update("old", { status: "pending" });
    await repo.flush();
    expect(stored("old").status).toBe("pending");
  });

  it("do not leave a name rejected after the discard was undone", async () => {
    const { repo } = await atTheQueue([candidate("a")]);
    repo.update("a", { status: "discarded", resolvedBy: "analyst" });
    await repo.flush();
    await repo.reload(() => true);
    expect(repo.settled?.learned).toHaveLength(1);
    repo.update("a", { status: "pending", resolvedBy: undefined } as unknown as Partial<Candidate>);
    await vi.waitFor(() => expect(repo.settled?.learned).toEqual([]));
  });

  it("list one again as set aside when its return is undone after a refresh", async () => {
    const old = aged("old", "uncorroborated");
    const { repo } = await atTheQueue([old]);
    await repo.editConfirmed("old", (c) => ({ ...c, ...returnToQueuePatch("2027-01-01") }));
    await vi.waitFor(() => expect(repo.settled?.setAside.total).toBe(0));
    await repo.editConfirmed("old", (c) => ({ ...c, ...undoReturnPatch(old) }));
    await vi.waitFor(() => expect(repo.settled?.setAside.total).toBe(1));
  });

  it("do not show a discarded one as waiting after a refresh the discard overtook", async () => {
    const { repo, store } = await atTheQueue([candidate("a")]);
    let send = (_: VersionedDoc<Candidate>[]) => {};
    store.queueReader.queue.mockImplementationOnce(() => new Promise((r) => (send = r)));
    const refresh = repo.reload(() => !repo.busy);
    repo.update("a", { status: "discarded", resolvedBy: "analyst" });
    await repo.flush();
    send([{ doc: candidate("a"), rev: 0, version: "older" }]);
    await refresh;
    expect(repo.inQueue()[0]?.status).toBe("discarded");
  });

  it("tell the page when only the facts about the settled ones changed", async () => {
    const { repo, change } = await atTheQueue([candidate("a"), settled]);
    const seen = vi.fn();
    repo.subscribe(seen);
    await repo.reload();
    expect(seen).not.toHaveBeenCalled();
    change("gone", { status: "discarded", resolvedBy: "analyst" });
    await repo.reload();
    expect(seen).toHaveBeenCalled();
    expect(repo.settled?.learned).toHaveLength(1);
  });

  it("are compared with the store again when a page asks long after", async () => {
    const { repo, change } = await atTheQueue([candidate("a"), settled]);
    change("gone", { status: "pending" });
    await repo.loadQueue();
    expect(ids(repo.inQueue())).toEqual(["a"]);
    const later = Date.now() + CANDIDATES_BEHIND_MS + 1;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    expect(repo.behind).toBe(true);
    await repo.loadQueue();
    expect(ids(repo.inQueue())).toEqual(["a", "gone"]);
  });

  it("are not half read when what the settled ones say cannot be", async () => {
    const s = server([candidate("a")]);
    s.store.queueReader.settledFacts.mockRejectedValueOnce(new Error("timeout"));
    const repo = new LocalCandidateRepository();
    repo.attachLater(s.store);
    await expect(repo.loadQueue()).rejects.toThrow("timeout");
    expect(repo.queueLoaded).toBe(false);
    await repo.loadQueue();
    expect(ids(repo.inQueue())).toEqual(["a"]);
  });

  it("are all of them from a store that cannot tell which wait", async () => {
    const s = server([candidate("a"), settled]);
    const repo = new LocalCandidateRepository();
    repo.attachLater({ load: s.store.load, put: s.store.put } as unknown as DocumentStore);
    await repo.loadQueue();
    expect(repo.loaded).toBe(true);
    expect(repo.settled).toBeNull();
    expect(ids(repo.inQueue())).toEqual(["a", "gone"]);
  });
});

describe("from the queue to every candidate", () => {
  const settled = candidate("gone", { status: "merged" });

  it("loads the rest when something needs them all", async () => {
    const { repo, store } = await atTheQueue([candidate("a"), settled]);
    await Promise.all([repo.load(), repo.load()]);
    expect(store.loadUpdated).toHaveBeenCalledTimes(1);
    expect(ids(repo.list())).toEqual(["a", "gone"]);
    expect(repo.settled).toBeNull();
  });

  it("starts a collection nobody has written to yet", async () => {
    const { repo, store } = await atTheQueue([]);
    store.loadUpdated.mockResolvedValueOnce(null as never);
    await repo.load();
    expect(store.seed).toHaveBeenCalledWith("candidates", []);
    expect(repo.list()).toEqual([]);
  });

  it("lets a page that only shows the queue go on meanwhile", async () => {
    const { repo, store } = await atTheQueue([candidate("a"), settled]);
    store.loadUpdated.mockImplementationOnce(() => new Promise(() => {}));
    void repo.load();
    const later = Date.now() + CANDIDATES_BEHIND_MS + 1;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    await repo.loadQueue();
    expect(repo.behind).toBe(false);
  });

  it("does not put an older answer over an edit made while they were read", async () => {
    const { repo, store, stored } = await atTheQueue([candidate("a"), settled]);
    const answer = await store.loadUpdated("candidates", new Map());
    let send = (_: VersionedDoc<Candidate>[]) => {};
    store.loadUpdated.mockImplementationOnce(() => new Promise((r) => (send = r)));
    const loading = repo.load();
    await vi.waitFor(() => expect(store.loadUpdated).toHaveBeenCalledTimes(2));
    repo.update("a", { status: "discarded", resolvedBy: "analyst" });
    await repo.flush();
    send(answer);
    await loading;
    expect(repo.list().find((c) => c.id === "a")?.status).toBe("discarded");
    repo.update("a", { status: "pending" });
    await repo.flush();
    expect(stored("a").status).toBe("pending");
  });

  it("is not undone by a refresh of the queue that was on its way", async () => {
    const { repo, store } = await atTheQueue([candidate("a"), settled]);
    let send = (_: VersionedDoc<Candidate>[]) => {};
    store.queueReader.queue.mockImplementationOnce(() => new Promise((r) => (send = r)));
    const refresh = repo.reload();
    await repo.load();
    send([{ doc: candidate("a"), rev: 0, version: "0" }]);
    await refresh;
    expect(ids(repo.list())).toEqual(["a", "gone"]);
  });

  it("waits for the queue when both are asked for at once", async () => {
    const s = server([candidate("a"), settled]);
    const repo = new LocalCandidateRepository();
    repo.attachLater(s.store);
    await Promise.all([repo.loadQueue(), repo.load()]);
    expect(repo.loaded).toBe(true);
    expect(ids(repo.list())).toEqual(["a", "gone"]);
    await repo.loadQueue();
    expect(repo.loaded).toBe(true);
  });
});

describe("what the settled candidates say about the queue", () => {
  const all = [
    candidate("waiting"),
    // A second outlet that was set aside for want of one.
    aged("first", "uncorroborated"),
    candidate("named", {}, "Ghost"),
    candidate("rejected", { status: "discarded", resolvedBy: "analyst" }, "Ghost"),
    candidate("lonely", {}, "Kestrel"),
    candidate("entry", { status: "merged" }, "Kestrel"),
  ];
  const pending = all.filter((c) => c.status === "pending");
  const facts = settledFacts(all);

  it("gives every waiting candidate the standing it has with all of them at hand", () => {
    const context = { drones: [], now: NOW };
    const whole = queueStandings({ ...context, candidates: all });
    expect(whole.get("waiting")?.standing).toBe("ready");
    expect(whole.get("named")?.standing).toBe("suppressed");
    expect(queueStandings({ ...context, candidates: pending, settled: facts })).toEqual(whole);
    expect(queueStandings({ ...context, candidates: pending })).not.toEqual(whole);
  });

  it("counts the same outlets", () => {
    const whole = outletsReporting(all);
    const part = outletsReporting(withRevivable(pending, facts));
    expect(pending.map(part)).toEqual(pending.map(whole));
    expect(part(pending[0]!)).toBe(2);
  });

  it("counts one that is back in the queue once", () => {
    const back = { ...all[1]!, status: "pending" } as Candidate;
    expect(withRevivable([back], facts)).toEqual([back]);
  });

  it("lists the newest with a name and counts the rest", () => {
    const set = setAsideOf([
      aged("x", "not_a_system", "", 3),
      aged("y", "uncorroborated", "Older", 1),
      aged("z", "uncorroborated", "Newer", 2),
      candidate("mine", { status: "discarded", resolvedBy: "analyst" }),
    ]);
    expect(set).toMatchObject({ total: 3, named: 2 });
    expect(set.items.map((c: QueuedCandidate) => c.id)).toEqual(["z", "y"]);

    const left = stillSetAside(set, [candidate("z")]);
    expect(left).toMatchObject({ total: 2, named: 1 });
    expect(left.byReason.find((r) => r.reason === "uncorroborated")?.count).toBe(1);
    expect(stillSetAside(set, [aged("z", "uncorroborated", "Newer", 2)])).toBe(set);
  });
});
