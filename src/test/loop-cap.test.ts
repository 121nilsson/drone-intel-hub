import { afterEach, describe, expect, it, vi } from "vitest";
import type { LedgerRepo } from "@/shared/contracts/ledger-repo";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { loopCap } from "@/shared/infra/autonomy/loop-cap";

const NOW = new Date("2026-12-07T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

let n = 0;
const applied = (ageMs: number, reversedBy?: string): AutonomyEvent => ({
  id: `a${++n}`,
  at: ago(ageMs),
  action: "alias_auto_applied",
  actor: "identity:aliases",
  actorKind: "system",
  targetCollection: "drones",
  targetId: `d${n}`,
  reversible: true,
  ...(reversedBy ? { reversedBy } : {}),
});
const withdrawal = (id: string, ageMs: number): AutonomyEvent => ({
  ...applied(ageMs),
  id,
  action: "alias_auto_unapplied",
});

/** `survived` old untouched events, then `reversed` old reversed ones, padded to `total`. */
const history = (survived: number, reversed: number, reversedAge = 2 * DAY) => {
  const out: AutonomyEvent[] = [];
  for (let i = 0; i < survived; i++) out.push(applied(10 * DAY + i * HOUR));
  for (let i = 0; i < reversed; i++) {
    out.push(applied(10 * DAY + i * HOUR, `w${i}`), withdrawal(`w${i}`, reversedAge));
  }
  return out;
};

describe("loopCap", () => {
  it("starts at 1 with no history", () => {
    expect(loopCap([], NOW, { max: 10 })).toMatchObject({ cap: 1, survived: 0 });
  });

  it("grows by one per ten survivors and stops at the ceiling", () => {
    expect(loopCap(history(9, 0), NOW, { max: 10 }).cap).toBe(1);
    expect(loopCap(history(10, 0), NOW, { max: 10 }).cap).toBe(2);
    expect(loopCap(history(35, 0), NOW, { max: 10 }).cap).toBe(4);
    expect(loopCap(history(500, 0), NOW, { max: 10 }).cap).toBe(10);
    expect(loopCap(history(500, 0), NOW, { max: 5 }).cap).toBe(5);
  });

  it("counts only applied events older than a day that were not reversed", () => {
    const events = [
      ...history(10, 0),
      applied(23 * HOUR), // not yet rechecked
      applied(30 * HOUR, "w-x"), // reversed
    ];
    expect(loopCap(events, NOW, { max: 10 }).survived).toBe(10);
  });

  it("falls back to 1 when more than 30 % of the last 20 were reversed", () => {
    // 14 survivors would earn cap 2; 7 of 20 reversed (35 %) holds it at 1.
    const held = loopCap(history(13, 7), NOW, { max: 10 });
    expect(held).toMatchObject({ cap: 1, reversalRate: 0.35 });
    // Exactly 30 % is not above the line.
    expect(loopCap(history(34, 6), NOW, { max: 10 }).cap).toBeGreaterThan(1);
  });

  it("reads the rate over the newest 20 applied events only", () => {
    const old = history(0, 8, 40 * DAY).map((e) => ({ ...e, at: ago(60 * DAY) }));
    const fresh = Array.from({ length: 20 }, (_, i) => applied(5 * DAY + i * HOUR));
    expect(loopCap([...old, ...fresh], NOW, { max: 10 }).reversalRate).toBe(0);
  });

  it("pauses at 0 when more than 50 % were reversed", () => {
    expect(loopCap(history(8, 12), NOW, { max: 10 })).toMatchObject({ cap: 0, reversalRate: 0.6 });
    // Exactly 50 % only holds at 1.
    expect(loopCap(history(10, 10), NOW, { max: 10 }).cap).toBe(1);
  });

  it("restarts at 1 once the newest reversal is a week old", () => {
    expect(loopCap(history(8, 12, 6 * DAY), NOW, { max: 10 }).cap).toBe(0);
    expect(loopCap(history(8, 12, 7 * DAY), NOW, { max: 10 }).cap).toBe(1);
  });

  it("does not restart on a reversal it cannot date", () => {
    const events = history(8, 12, 30 * DAY).filter((e) => e.action === "alias_auto_applied");
    expect(loopCap(events, NOW, { max: 10 }).cap).toBe(0);
  });

  it("reads no rate from fewer than five applied events", () => {
    const one = [applied(3 * DAY, "w0"), withdrawal("w0", 2 * DAY)];
    expect(loopCap(one, NOW, { max: 10 })).toMatchObject({ cap: 1, reversalRate: null });
  });
});

describe("readLoopCap", () => {
  const seen: string[][] = [];
  afterEach(() => {
    setServerServices(null);
    vi.restoreAllMocks();
  });
  const withLedger = (byActions: LedgerRepo["byActions"]) => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    setServerServices({ ledger: { ...nullLedgerRepo, byActions } });
  };

  it("reads the applied and withdrawal kinds of the loop and logs the cap", async () => {
    withLedger(async (kinds) => {
      seen.push([...kinds]);
      return history(12, 0);
    });
    const cap = await readLoopCap("identity:aliases", ["alias_auto_applied"], 10, NOW);
    expect(cap.cap).toBe(2);
    expect(seen.at(-1)).toEqual(["alias_auto_applied", "alias_auto_unapplied"]);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("cap 2 of 10"));
  });

  it("gives 1 when the ledger cannot be read", async () => {
    withLedger(async () => {
      throw new Error("down");
    });
    expect((await readLoopCap("identity:aliases", ["alias_auto_applied"], 10, NOW)).cap).toBe(1);
  });
});
