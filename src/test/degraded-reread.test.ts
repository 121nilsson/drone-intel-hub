import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEGRADED_REREAD_WAIT_MS,
  MAX_DEGRADED_REREADS,
  processPending,
  requeueDegraded,
} from "@/shared/infra/ingest/auto-ingest";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { rereadDegraded } from "@/shared/infra/ingest/degraded-reread.server";
import type { AutonomyEventInput } from "@/shared/infra/autonomy/ledger.server";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";
import { AUTONOMY_EVENT_KINDS } from "@/shared/contracts/verification";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { PipelineDeps } from "@/shared/infra/ingest/pipeline";
import type { Candidate, Drone } from "@/entities/drone/types";

/**
 * A post read while a model it was owed did not answer keeps a fallback reading. It is marked
 * when filed and handed back by the sync, whatever kind the failure was.
 */
const NOW = Date.parse("2026-12-19T12:00:00Z");
const HOUR = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();

const post = (over: Partial<RawDispatch> = {}): RawDispatch => ({
  id: "p1",
  sourceId: "s",
  sourceName: "Source",
  externalId: "p1",
  url: "https://example.com/p1",
  text: "The Geran-2 has a range of 2000 km.",
  createdAt: "2026-12-19T05:00:00Z",
  status: "processed",
  ...over,
});
const marked = (hoursAgo: number, rereads = 0, over: Partial<RawDispatch> = {}) =>
  post({
    degradedRead: {
      at: iso(NOW - hoursAgo * HOUR),
      notes: ["tier-1 AI unavailable — kept heuristic"],
      rereads,
    },
    ...over,
  });

const repo = (rows: RawDispatch[]) =>
  ({
    list: () => rows,
    pending: (n: number) => rows.filter((r) => r.status === "pending").slice(0, n),
    update: (id: string, patch: Partial<RawDispatch>) => {
      const r = rows.find((x) => x.id === id);
      if (r) Object.assign(r, patch);
    },
    add: () => true,
  }) as unknown as DispatchRepository;

const none = { list: () => [] as Candidate[] };
const candidate = (id: string, rationale: string) =>
  ({ id, createdAt: iso(NOW - 90 * HOUR), extraction: { rationale } }) as unknown as Candidate;

afterEach(() => vi.unstubAllEnvs());

describe("handing back a post read without a model", () => {
  it("waits an hour, then hands it back for a re-analysis that replaces the earlier reading", () => {
    const rows = [marked(0.5), marked(2, 0, { id: "p2", attempts: 2, error: "old" })];
    const out = requeueDegraded(repo(rows), 10, NOW);
    expect(out.map((o) => o.id)).toEqual(["p2"]);
    expect(rows[0]!.status).toBe("processed");
    expect(rows[1]).toMatchObject({ status: "pending", attempts: 0, reanalyze: true });
    expect(rows[1]!.error).toBeUndefined();
    expect(rows[1]!.degradedRead!.rereads).toBe(1);
    // What is returned is the mark as it stood, for the ledger.
    expect(out[0]!.rereads).toBe(0);
  });

  it("waits four times longer each time and stops after four", () => {
    const due = (hoursAgo: number, rereads: number) =>
      requeueDegraded(repo([marked(hoursAgo, rereads)]), 10, NOW).length;
    expect([due(3, 1), due(5, 1), due(15, 2), due(17, 2)]).toEqual([0, 1, 0, 1]);
    expect([due(63, 3), due(65, 3)]).toEqual([0, 1]);
    expect(due(1000, MAX_DEGRADED_REREADS)).toBe(0);
    expect(DEGRADED_REREAD_WAIT_MS).toBe(HOUR);
  });

  it("leaves a post without the mark, without text, or not filed", () => {
    const rows = [
      post(),
      marked(5, 0, { id: "p2", text: " " }),
      marked(5, 0, { id: "p3", status: "pending" }),
      marked(5, 0, { id: "p4", status: "failed" }),
    ];
    expect(requeueDegraded(repo(rows), 10, NOW)).toEqual([]);
  });

  it("hands back the newest first, up to the limit", () => {
    const rows = [
      marked(5, 0, { id: "old", publishedAt: "2026-12-01T00:00:00Z" }),
      marked(5, 0, { id: "new", publishedAt: "2026-12-18T00:00:00Z" }),
    ];
    expect(requeueDegraded(repo(rows), 1, NOW).map((o) => o.id)).toEqual(["new"]);
    expect(requeueDegraded(repo(rows), 0, NOW)).toEqual([]);
  });

  it("hands back once a fallback reading filed before there was a mark", () => {
    const old = { pipelineVersion: "drone-osint-v10/2" };
    const rows = [
      post({ ...old, candidateIds: ["c1"] }),
      // Read since, and the earlier candidate kept its place: its note is not this reading's.
      post({ ...old, id: "p2", candidateIds: ["c3"] }),
      // Read under this version, which writes the mark itself: no mark means every model answered.
      post({ id: "p3", candidateIds: ["c4"], pipelineVersion: PIPELINE_VERSION }),
    ];
    const note = "tier-2 AI unavailable — kept tier 1";
    const candidates = [
      candidate("c1", `Named. · ${note}`),
      candidate("c2", note),
      candidate("c3", "Named."),
      candidate("c4", note),
    ];
    const out = requeueDegraded(repo(rows), 10, NOW, candidates);
    expect(out).toEqual([{ id: "p1", at: iso(NOW - 90 * HOUR), notes: [note], rereads: 0 }]);
    expect(rows[0]).toMatchObject({ status: "pending", reanalyze: true });
    expect(rows[0]!.degradedRead).toMatchObject({ notes: [note], rereads: 1 });

    // Every model answered this time: the mark is off and the post is not taken again.
    Object.assign(rows[0]!, {
      status: "processed",
      degradedRead: undefined,
      pipelineVersion: PIPELINE_VERSION,
    });
    expect(requeueDegraded(repo(rows), 10, NOW, candidates)).toEqual([]);
  });
});

describe("the sync's step", () => {
  it("changes nothing and records nothing with the switch off", async () => {
    vi.stubEnv(AUTONOMY_SWITCHES.degraded_reread.env, "off");
    const rows = [marked(5)];
    const record = vi.fn(async () => null);
    expect(await rereadDegraded(repo(rows), none, 10, { now: NOW, record })).toBe(0);
    expect(rows[0]!.status).toBe("processed");
    expect(record).not.toHaveBeenCalled();
  });

  it("records one event with each post's mark as it stood, and none when nothing is due", async () => {
    const events: AutonomyEventInput[] = [];
    const record = async (e: AutonomyEventInput) => void events.push(e);
    expect(await rereadDegraded(repo([marked(0.1)]), none, 10, { now: NOW, record })).toBe(0);
    expect(events).toEqual([]);

    const rows = [marked(5), marked(5, 1, { id: "p2" })];
    expect(await rereadDegraded(repo(rows), none, 10, { now: NOW, record })).toBe(2);
    expect(events).toHaveLength(1);
    expect(AUTONOMY_EVENT_KINDS).toContain(events[0]!.action);
    expect(events[0]).toMatchObject({
      action: "degraded_read_requeued",
      targetCollection: "dispatches",
      after: { requeued: 2 },
      reversible: false,
    });
    expect((events[0]!.before as { posts: { id: string; rereads: number }[] }).posts).toEqual([
      expect.objectContaining({ id: "p1", rereads: 0 }),
      expect.objectContaining({ id: "p2", rereads: 1 }),
    ]);
  });
});

describe("filing a post", () => {
  const extraction = {
    name: "Geran-2",
    aliases: [],
    operators: [],
    specs: [],
    rfBands: [],
    systems: [],
    confidence: 0.2,
    rationale: "test",
  };
  const base = {
    drones: {
      list: () => [] as Drone[],
      get: () => undefined,
      upsert: () => {},
      remove: () => {},
      search: () => [] as Drone[],
    },
    candidates: {
      list: () => [] as Candidate[],
      add: () => {},
      update: () => {},
      remove: () => {},
    },
    escalationThreshold: 0.6,
    autoMergeThreshold: 0.85,
    heuristic: { tier: 1 as const, label: "heuristic", extract: async () => extraction as never },
  };
  const answers = { tier: 1 as const, label: "model", extract: async () => extraction as never };
  const silent = {
    tier: 1 as const,
    label: "model",
    extract: async () => {
      throw new Error("Provider timeout");
    },
  };

  it("marks a reading the model did not answer for, and keeps the count of hand-backs", async () => {
    const rows = [
      post({
        status: "pending",
        degradedRead: { at: iso(NOW - 5 * HOUR), notes: ["earlier"], rereads: 2 },
      }),
    ];
    vi.spyOn(console, "error").mockImplementation(() => {});
    await processPending(repo(rows), { ...base, tier1: silent, tier2: silent } as PipelineDeps, 1);
    expect(rows[0]!.status).toBe("processed");
    expect(rows[0]!.degradedRead).toMatchObject({ rereads: 2 });
    expect(rows[0]!.degradedRead!.notes.join(" ")).toContain("tier-1 AI unavailable");
    expect(Date.parse(rows[0]!.degradedRead!.at)).toBeGreaterThan(NOW - HOUR);
  });

  it("takes the mark off when every model answered", async () => {
    const rows = [post({ status: "pending", degradedRead: marked(5).degradedRead })];
    await processPending(
      repo(rows),
      { ...base, tier1: answers, tier2: answers } as PipelineDeps,
      1,
    );
    expect(rows[0]!.status).toBe("processed");
    expect(rows[0]!.degradedRead).toBeUndefined();
  });
});
