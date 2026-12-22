import { describe, expect, it } from "vitest";
import type { AutonomyEvent, AutonomyEventKind } from "@/shared/contracts/verification";
import { WITHDRAWAL_OF } from "@/shared/contracts/verification";
import {
  APPLIED_KINDS,
  finderOf,
  finderReport,
  INDEPENDENT_FINDERS,
} from "@/shared/infra/autonomy/finders";

const NOW = new Date("2026-12-13T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

let n = 0;
const ev = (over: Partial<AutonomyEvent>): AutonomyEvent => ({
  id: `e${++n}`,
  at: daysAgo(1),
  action: "alias_auto_applied",
  actor: "identity:aliases",
  actorKind: "system",
  targetCollection: "drones",
  targetId: "x",
  reversible: true,
  ...over,
});

describe("who found the error", () => {
  const applied = { actor: "identity:aliases" };
  it("tells a person, the probes and an outside reference from the system's own checks", () => {
    expect(finderOf({ actor: "analyst:catalog", actorKind: "analyst" }, applied)).toBe("analyst");
    expect(finderOf({ actor: "evaluation:probes", actorKind: "system" }, applied)).toBe("probe");
    expect(finderOf({ actor: "external:wikidata", actorKind: "system" }, applied)).toBe("external");
    expect(finderOf({ actor: "identity:aliases", actorKind: "system" }, applied)).toBe(
      "self_recheck",
    );
    expect(
      finderOf({ actor: "identity:invariants", actorKind: "system", reason: "breaker: paused" }),
    ).toBe("breaker");
    expect(
      finderOf({ actor: "identity:invariants", actorKind: "system", reason: "invariant cycle" }),
    ).toBe("invariant");
    expect(finderOf({ actor: "identity:jury", actorKind: "system" })).toBe("ai_brake");
    expect(finderOf({ actor: "catalog:repair", actorKind: "system" }, applied)).toBe("other");
  });

  it("counts only a finder outside the system as independent", () => {
    expect([...INDEPENDENT_FINDERS].sort()).toEqual(["analyst", "external", "probe"]);
  });

  it("covers every kind a withdrawal can take back", () => {
    expect([...APPLIED_KINDS].sort()).toEqual([...new Set(Object.values(WITHDRAWAL_OF))].sort());
  });
});

describe("the finder report", () => {
  it("counts the window's decisions and who took each back, and bounds only the independent ones", () => {
    const self = ev({ action: "alias_auto_unapplied", actor: "identity:aliases" });
    const person = ev({ action: "alias_auto_unapplied", actor: "analyst", actorKind: "analyst" });
    const brake = ev({ action: "alias_auto_unapplied", actor: "identity:jury" });
    const decisions = [
      ev({ reversedBy: self.id }),
      ev({ reversedBy: person.id }),
      ev({ reversedBy: brake.id }),
      ev({}),
      ev({ at: daysAgo(40), reversedBy: person.id }),
      // Nobody could have taken this one back, so it says nothing about the error rate.
      ev({ reversible: false }),
      // This one was taken back, so it counts whatever its flag says now.
      ev({ reversible: false, reversedBy: person.id }),
    ];
    const r = finderReport({
      now: NOW,
      windowDays: 30,
      applied: new Map<AutonomyEventKind, { events: AutonomyEvent[]; truncated: boolean }>([
        ["alias_auto_applied", { events: decisions, truncated: false }],
        ["merge_auto_applied", { events: [], truncated: false }],
      ]),
      withdrawals: [self, person, brake],
    });
    expect(r.rows).toHaveLength(1);
    const row = r.rows[0]!;
    expect(row.made).toBe(5);
    expect(row.takenBack).toMatchObject({ self_recheck: 1, analyst: 2, ai_brake: 1 });
    expect(row.independent).toBe(2);
    expect(row.bound).toBeGreaterThan(0.25);
    expect(row.truncated).toBe(false);
  });

  it("says when the read was cut inside the window", () => {
    const r = finderReport({
      now: NOW,
      windowDays: 30,
      applied: new Map<AutonomyEventKind, { events: AutonomyEvent[]; truncated: boolean }>([
        ["alias_auto_applied", { events: [ev({}), ev({ at: daysAgo(3) })], truncated: true }],
      ]),
      withdrawals: [],
    });
    expect(r.rows[0]!.truncated).toBe(true);
  });
});
