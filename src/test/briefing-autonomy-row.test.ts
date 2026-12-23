import { describe, expect, it } from "vitest";
import { AUTONOMY_EVENT_KINDS } from "@/shared/contracts/verification";
import {
  APPLIED_KINDS,
  TAKEN_BACK_KINDS,
  summarizeAutonomy,
} from "@/features/briefing/autonomy-row";
import { checkLedgerWindow } from "@/shared/infra/autonomy/ledger-query";

describe("what the system did on its own, counted", () => {
  it("only names kinds the ledger writes, each once", () => {
    const known = new Set<string>(AUTONOMY_EVENT_KINDS);
    const all = [...APPLIED_KINDS, ...TAKEN_BACK_KINDS];
    for (const k of all) expect(known.has(k), k).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });

  it("adds up what was changed and what was taken back, and nothing else", () => {
    expect(
      summarizeAutonomy({
        candidate_auto_promoted: 98,
        alias_auto_applied: 12,
        alias_auto_unapplied: 1,
        split_auto_applied: 5,
        entry_auto_restored: 1,
        verification_run: 500,
      }),
    ).toEqual({ applied: 115, takenBack: 2 });
    expect(summarizeAutonomy({})).toEqual({ applied: 0, takenBack: 0 });
  });
});

describe("the ledger window input", () => {
  it("takes an ISO time and nothing else", () => {
    expect(checkLedgerWindow({ since: "2026-12-05T00:00:00Z" }).since).toBe(
      "2026-12-05T00:00:00.000Z",
    );
    expect(() => checkLedgerWindow({ since: "last week" })).toThrow();
    expect(() => checkLedgerWindow({})).toThrow();
    expect(() => checkLedgerWindow(null)).toThrow();
  });
});
