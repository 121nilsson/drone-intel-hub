import { describe, expect, it } from "vitest";
import { AUTONOMY_EVENT_KINDS } from "@/shared/contracts/verification";
import { AUTONOMY_CATEGORIES, summarizeAutonomy } from "@/features/briefing/autonomy-row";
import { checkLedgerWindow } from "@/shared/infra/autonomy/ledger-query";

describe("what the system did on its own, by category", () => {
  it("only names kinds the ledger writes", () => {
    const known = new Set<string>(AUTONOMY_EVENT_KINDS);
    for (const c of AUTONOMY_CATEGORIES)
      for (const k of [...c.applied, ...c.takenBack]) expect(known.has(k), k).toBe(true);
  });

  it("counts applied and taken back per category and links the kind that holds most", () => {
    const s = summarizeAutonomy({
      candidate_auto_promoted: 98,
      alias_auto_applied: 12,
      alias_auto_unapplied: 1,
      merge_auto_applied: 2,
      split_auto_applied: 5,
      split_auto_unapplied: 1,
      correction_applied: 3,
      origin_auto_applied: 9,
      entry_auto_retired: 4,
      entry_auto_restored: 1,
      verification_run: 500,
    });
    const row = (id: string) => s.rows.find((r) => r.id === id)!;
    expect(row("systems").applied).toEqual({ count: 98, kind: "candidate_auto_promoted" });
    expect(row("aliases").takenBack).toEqual({ count: 1, kind: "alias_auto_unapplied" });
    expect(row("merges").applied).toEqual({ count: 7, kind: "split_auto_applied" });
    expect(row("corrections").applied).toEqual({ count: 12, kind: "origin_auto_applied" });
    expect(row("retired").takenBack.count).toBe(1);
    expect(s.applied).toBe(98 + 12 + 7 + 12 + 4);
    expect(s.takenBack).toBe(3);
  });

  it("gives a category with nothing in the window a zero and no link", () => {
    const s = summarizeAutonomy({});
    expect(s.rows.every((r) => r.applied.count === 0 && r.applied.kind === null)).toBe(true);
    expect(s.applied).toBe(0);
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
