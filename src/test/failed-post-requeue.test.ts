import { describe, expect, it } from "vitest";
import {
  PIPELINE_VERSION,
  isStale,
  processPending,
  requeueFailed,
  requeueStale,
} from "@/shared/infra/ingest/auto-ingest";
import { MAX_ATTEMPTS, type RawDispatch } from "@/entities/dispatch/types";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { PipelineDeps } from "@/shared/infra/ingest/pipeline";
import type { Candidate, Drone } from "@/entities/drone/types";

const failed = (over: Partial<RawDispatch> = {}): RawDispatch => ({
  id: "p1",
  sourceId: "s",
  sourceName: "Source",
  externalId: "p1",
  url: "https://example.com/p1",
  text: "A drone report that cannot be read",
  createdAt: "2026-10-09T10:00:00Z",
  status: "failed",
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

describe("a post that failed for good", () => {
  it("is not handed back under the same pipeline version, and is after the version changes", () => {
    const rows = [
      failed({ failedUnder: PIPELINE_VERSION }),
      failed({ id: "p2", failedUnder: "an-older-version" }),
      failed({ id: "p3" }),
    ];
    expect(rows.map(isStale)).toEqual([false, true, true]);
    expect(requeueStale(repo(rows), 10)).toBe(2);
    expect(rows.map((r) => r.status)).toEqual(["failed", "pending", "pending"]);
  });

  it("rests a week under the same version and is then tried once more", () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3_600_000).toISOString();
    const rows = [
      failed({ failedUnder: PIPELINE_VERSION, failedAt: daysAgo(6) }),
      failed({ id: "p2", failedUnder: PIPELINE_VERSION, failedAt: daysAgo(8) }),
    ];
    expect(rows.map((r) => isStale(r))).toEqual([false, true]);
  });

  it("is still handed back by the manual requeue of failed posts", () => {
    const rows = [failed({ failedUnder: PIPELINE_VERSION })];
    expect(requeueFailed(repo(rows))).toBe(1);
    expect(rows[0]).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("is stamped when its attempt budget is spent, and the stamp is cleared once it is processed", async () => {
    const rows = [failed({ status: "pending", attempts: MAX_ATTEMPTS - 1 })];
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
    };
    const broken = {
      tier: 1 as const,
      label: "broken",
      extract: async () => {
        throw new Error("Extraction produced an unexpected shape");
      },
    };
    await processPending(repo(rows), { ...base, tier1: broken, tier2: broken } as PipelineDeps, 1);
    expect(rows[0]).toMatchObject({ status: "failed", failedUnder: PIPELINE_VERSION });
    expect(isStale(rows[0]!)).toBe(false);

    const fine = {
      tier: 1 as const,
      label: "fine",
      extract: async () =>
        ({
          name: "Geran-2",
          aliases: [],
          operators: [],
          specs: [],
          rfBands: [],
          systems: [],
          confidence: 0.9,
          rationale: "test",
        }) as never,
    };
    rows[0]!.status = "pending";
    await processPending(repo(rows), { ...base, tier1: fine, tier2: fine } as PipelineDeps, 1);
    expect(rows[0]!.status).toBe("processed");
    expect(rows[0]!.failedUnder).toBeUndefined();
  });
});
