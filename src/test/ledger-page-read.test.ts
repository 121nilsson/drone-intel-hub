import { afterEach, describe, expect, it } from "vitest";
import { AUTONOMY_EVENT_KINDS, type AutonomyEvent } from "@/shared/contracts/verification";
import type { LedgerPageQuery, LedgerRepo } from "@/shared/contracts/ledger-repo";
import { setServerServices } from "@/shared/infra/server-services.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { readLedgerCounts, readLedgerPage } from "@/shared/infra/autonomy/ledger.server";
import { checkLedgerPage, checkLedgerTarget } from "@/shared/infra/autonomy/ledger-query";
import { EVENT_CATEGORIES, eventCategory, eventLabel } from "@/features/autonomy/event-labels";

const ev = (id: string, at: string, action: string, targetId = "d1/x"): AutonomyEvent => ({
  id,
  at,
  action: action as AutonomyEvent["action"],
  actor: "t",
  actorKind: "system",
  targetCollection: "drones",
  targetId,
  reversible: true,
});

const onTarget = (e: AutonomyEvent, t?: string) =>
  !t || e.targetId === t || e.targetId.startsWith(`${t}/`);

/** An in-memory ledger that keeps the port's contract: (at, id) descending, cursor = last row. */
function memory(events: AutonomyEvent[]) {
  const calls: LedgerPageQuery[] = [];
  const order = (a: AutonomyEvent, b: AutonomyEvent) =>
    a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1;
  const repo: LedgerRepo = {
    ...nullLedgerRepo,
    async page(q) {
      calls.push(q);
      let rows = [...events]
        .sort(order)
        .filter((e) => !q.actions || q.actions.includes(e.action))
        .filter((e) => onTarget(e, q.target));
      if (q.before) {
        const [at, id] = q.before.split("|") as [string, string];
        rows = rows.filter((e) => e.at < at || (e.at === at && e.id < id));
      }
      const kept = rows.slice(0, q.limit);
      const last = kept[kept.length - 1];
      return {
        events: kept,
        nextCursor: rows.length > q.limit && last ? `${last.at}|${last.id}` : null,
      };
    },
    async countsByAction(target) {
      const out: Record<string, number> = {};
      for (const e of events) if (onTarget(e, target)) out[e.action] = (out[e.action] ?? 0) + 1;
      return out;
    },
  };
  return { repo, calls };
}

afterEach(() => setServerServices(null));

describe("ledger page read", () => {
  it("walks events that share a timestamp without skipping or repeating one", async () => {
    const same = "2026-12-01T00:00:00.000Z";
    const events = ["a", "b", "c", "d", "e"].map((id) => ev(id, same, "gap_searched"));
    events.push(ev("z", "2026-11-30T00:00:00.000Z", "merge_auto_applied"));
    setServerServices({ ledger: memory(events).repo });
    const seen: string[] = [];
    let before: string | undefined;
    for (let i = 0; i < 10; i++) {
      const p = await readLedgerPage({ limit: 2, ...(before ? { before } : {}) });
      seen.push(...p.events.map((e) => e.id));
      if (!p.nextCursor) break;
      before = p.nextCursor;
    }
    expect(seen).toEqual(["e", "d", "c", "b", "a", "z"]);
  });

  it("filters by action and by target, and a target also matches its sub-paths", async () => {
    const events = [
      ev("1", "2026-12-01T00:00:03Z", "merge_auto_applied", "d1"),
      ev("2", "2026-12-01T00:00:02Z", "gap_searched", "d1/range"),
      ev("3", "2026-12-01T00:00:01Z", "gap_searched", "d10/range"),
    ];
    setServerServices({ ledger: memory(events).repo });
    const byKind = await readLedgerPage({ actions: ["gap_searched"], limit: 10 });
    expect(byKind.events.map((e) => e.id)).toEqual(["2", "3"]);
    const byTarget = await readLedgerPage({ target: "d1", limit: 10 });
    expect(byTarget.events.map((e) => e.id)).toEqual(["1", "2"]);
    expect(await readLedgerCounts("d1")).toEqual({ merge_auto_applied: 1, gap_searched: 1 });
    expect(await readLedgerCounts()).toEqual({ merge_auto_applied: 1, gap_searched: 2 });
  });

  it("clamps the limit before it reaches the port", async () => {
    const m = memory([]);
    setServerServices({ ledger: m.repo });
    await readLedgerPage({ limit: 100000 });
    await readLedgerPage({ limit: 0 });
    expect(m.calls.map((c) => c.limit)).toEqual([200, 1]);
  });

  it("a storage failure reaches the caller instead of reading as an empty ledger", async () => {
    setServerServices({
      ledger: {
        ...nullLedgerRepo,
        page: async () => {
          throw new Error("db down");
        },
      },
    });
    await expect(readLedgerPage({ limit: 5 })).rejects.toThrow("db down");
  });
});

describe("ledger input validators", () => {
  it("clamps the limit, trims the target and keeps known kinds", () => {
    expect(checkLedgerPage({ limit: 9999, target: "  d1  ", actions: ["gap_searched"] })).toEqual({
      actions: ["gap_searched"],
      target: "d1",
      limit: 200,
    });
    expect(checkLedgerPage({ limit: -4 }).limit).toBe(1);
    expect(checkLedgerPage({}).limit).toBe(50);
    expect(checkLedgerPage({ target: "x".repeat(500) }).target).toHaveLength(200);
  });

  it("refuses an unknown or non-string kind rather than passing it to SQL", () => {
    expect(() => checkLedgerPage({ actions: ["gap_searched", "x'; drop table"] })).toThrow();
    expect(() => checkLedgerPage({ actions: [5] })).toThrow();
    expect(checkLedgerPage(null).limit).toBe(50);
    expect(checkLedgerTarget({ target: 7 })).toEqual({});
    expect(checkLedgerTarget({ target: "d1" })).toEqual({ target: "d1" });
  });
});

describe("event kinds", () => {
  it("every kind has a label and a category", () => {
    for (const kind of AUTONOMY_EVENT_KINDS) {
      expect(eventLabel(kind), kind).not.toBe(kind);
      expect(EVENT_CATEGORIES as readonly string[], kind).toContain(eventCategory(kind));
    }
  });
});
