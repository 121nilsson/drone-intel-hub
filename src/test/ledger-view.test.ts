import { describe, expect, it } from "vitest";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import {
  collectionName,
  coverageOf,
  dayLabel,
  groupByDay,
  reasonText,
  shortId,
  ruleTracks,
  shadowDays,
  subjectOf,
  whenText,
  type RuleDecisionRow,
} from "@/features/autonomy/ledger-view";

let n = 0;
/** Shaped like the pipeline's merge rows: a before and after, and "Name: ..." as the reason. */
const merged = (name: string, id: string, over: Partial<AutonomyEvent> = {}): AutonomyEvent => ({
  id: `e${++n}`,
  at: "2026-12-19T21:29:10.000Z",
  action: "candidate_auto_merged" as AutonomyEvent["action"],
  actor: "pipeline",
  actorKind: "pipeline" as AutonomyEvent["actorKind"],
  targetCollection: "drones",
  targetId: id,
  before: { reports: 3 },
  after: { reports: 4 },
  reason: `${name}: report merged by pipeline`,
  reversible: true,
  ...over,
});

const now = new Date(2026, 11, 19, 22, 0);

describe("ledger day headers", () => {
  it("names today and yesterday, and adds the year only for another year", () => {
    expect(dayLabel(new Date(2026, 11, 19, 9).toISOString(), now)).toBe(
      "Today, Saturday 19 December",
    );
    expect(dayLabel(new Date(2026, 11, 18, 23).toISOString(), now)).toBe(
      "Yesterday, Friday 18 December",
    );
    expect(dayLabel(new Date(2026, 11, 17, 8).toISOString(), now)).toBe("Thursday 17 December");
    expect(dayLabel(new Date(2025, 11, 17, 8).toISOString(), now)).toBe(
      "Wednesday 17 December 2025",
    );
  });

  it("keeps one header for a day that runs across loaded pages", () => {
    const rows = [
      merged("HAVOC", "havoc-53e4", { at: new Date(2026, 11, 19, 10).toISOString() }),
      merged("RAVEN", "raven-594e", { at: new Date(2026, 11, 18, 23).toISOString() }),
      merged("Patriot", "patriot-97a5", { at: new Date(2026, 11, 18, 22).toISOString() }),
    ];
    const days = groupByDay(rows, true, now);
    expect(days.map((d) => d.label)).toEqual([
      "Today, Saturday 19 December",
      "Yesterday, Friday 18 December",
    ]);
    expect(days[1]!.lines).toHaveLength(2);
  });

  it("gives the last decision a date unless it was today", () => {
    expect(whenText(new Date(2026, 11, 19, 21, 35).toISOString(), now)).toBe("21:35");
    expect(whenText(new Date(2026, 11, 16, 14, 2).toISOString(), now)).toBe("16 Dec 14:02");
  });
});

describe("folding repeats", () => {
  it("folds rows that say the same thing about different entries in the same minute", () => {
    const rows = [
      merged("Лінза 3.0", "linza-3-0-598f"),
      merged("HAVOC", "havoc-53e4"),
      merged("MQ-9A", "mq-9a-2f6c"),
    ];
    const [day] = groupByDay(rows, true, now);
    expect(day!.lines).toHaveLength(1);
    expect(day!.lines[0]!.type).toBe("fold");
    expect(groupByDay(rows, false, now)[0]!.lines).toHaveLength(3);
  });

  it("never folds a row that was taken back, carries coverage, or says something else", () => {
    const rows = [
      merged("A", "a-0001"),
      merged("B", "b-0002", { reversedBy: "x" }),
      merged("C", "c-0003", { after: { verified: 1 } }),
      merged("D", "d-0004", { reason: "D: report merged by triage" }),
      merged("E", "e-0005", { verdict: "kept" }),
    ];
    expect(groupByDay(rows, true, now)[0]!.lines.map((l) => l.type)).toEqual([
      "one",
      "one",
      "one",
      "one",
      "one",
    ]);
  });

  it("does not fold across a different actor or minute", () => {
    const rows = [
      merged("A", "a-0001"),
      merged("B", "b-0002", { actor: "triage:corroboration" }),
      merged("C", "c-0003", { at: "2026-12-19T21:30:00.000Z" }),
    ];
    expect(groupByDay(rows, true, now)[0]!.lines).toHaveLength(3);
  });
});

describe("what a row is about", () => {
  it("reads the system's name from the reason and the spec field from the target", () => {
    const e = merged("Marauder", "marauder-59e9/payload_capacity/eb597146", {
      reason: "Marauder: implausible correction (bounds) now read by consensus",
    });
    expect(subjectOf(e)).toEqual({
      name: "Marauder",
      droneId: "marauder-59e9",
      field: "payload capacity",
    });
    expect(reasonText(e)).toBe("Implausible correction (bounds) now read by consensus");
  });

  it("does not take a sentence about the entry for its name", () => {
    const e = merged("", "shahed-136-1a2b", { reason: "Shahed-136 is a family: 4 variants" });
    expect(subjectOf(e).name).toBe("shahed-136-1a2b");
    expect(reasonText(e)).toBe("Shahed-136 is a family: 4 variants");
  });

  it("keeps the whole reason on a catalogue-wide row", () => {
    const e = merged("", "catalogue", { reason: "duplicate jury: 3 pair(s) read" });
    expect(subjectOf(e)).toEqual({ name: "Catalogue" });
    expect(reasonText(e)).toBe("Duplicate jury: 3 pair(s) read");
  });

  it("reads a pair of entries and ignores a claim id", () => {
    expect(subjectOf(merged("A", "a-0001/b-0002"))).toMatchObject({
      droneId: "a-0001",
      otherDroneId: "b-0002",
    });
    expect(subjectOf(merged("A", "a-0001/eb597146-af05-4f29-aad7-4c13f5f9c2f4"))).toEqual({
      name: "A",
      droneId: "a-0001",
    });
  });

  it("names other collections in words and keeps their id", () => {
    expect(
      subjectOf(merged("", "hyp-add_stopword-67o0df", { targetCollection: "dynamic_rules" })),
    ).toEqual({ name: "Rule", id: "hyp-add_stopword-67o0df" });
    expect(collectionName("candidates")).toBe("Intake queue");
    expect(subjectOf(merged("", "queue", { targetCollection: "candidates" }))).toEqual({
      name: "Intake queue",
    });
    expect(shortId("f5ce80b0f18632383b2a0de2c5211162603cf2649619176ed26379145d727a17")).toBe(
      "f5ce80b0f186…",
    );
    expect(collectionName("brand_new_things")).toBe("Brand new things");
  });
});

describe("verification coverage", () => {
  it("reads before and after, and only after when that is all the row has", () => {
    expect(
      coverageOf(
        merged("", "catalogue", {
          before: { verified: 1190, uncertain: 2300, rejected: 302 },
          after: { verified: 996, uncertain: 2494, rejected: 302 },
        }),
      ),
    ).toEqual({
      before: { verified: 1190, uncertain: 2300, rejected: 302 },
      after: { verified: 996, uncertain: 2494, rejected: 302 },
    });
    expect(coverageOf(merged("", "catalogue", { before: {}, after: { verified: 5 } }))).toEqual({
      after: { verified: 5, uncertain: 0, rejected: 0 },
    });
    expect(coverageOf(merged("A", "a-0001"))).toBeUndefined();
  });
});

describe("rule tracks", () => {
  const d = (ruleId: string, decision: string, at: string): RuleDecisionRow => ({
    ruleId,
    decision,
    actor: "autonomous",
    note: null,
    at,
  });
  const nowIso = "2026-12-19T00:00:00Z";

  it("joins a rule's decisions into one track, newest start first", () => {
    const tracks = ruleTracks([
      d("hyp-add_stopword-67o0df", "auto_activated", "2026-12-16T00:00:00Z"),
      d("hyp-add_stopword-harns", "shadowed", "2026-12-02T00:00:00Z"),
      d("hyp-add_stopword-67o0df", "shadowed", "2026-12-13T00:00:00Z"),
      d("manual-rule", "quarantined", "2026-12-14T00:00:00Z"),
    ]);
    expect(tracks.map((t) => t.short)).toEqual(["manual-rule", "67o0df", "harns"]);
    expect(tracks[1]).toMatchObject({ kind: "Add stopword", state: "live" });
    expect(shadowDays(tracks[1]!, nowIso)).toBe(3);
    expect(tracks[0]).toMatchObject({ state: "stopped", short: "manual-rule" });
    expect(shadowDays(tracks[2]!, nowIso)).toBe(17);
  });

  it("reads a rule sent back to shadow, or stopped and started again", () => {
    const [back] = ruleTracks([
      d("r", "auto_activated", "2026-12-10T00:00:00Z"),
      d("r", "shadowed", "2026-12-15T00:00:00Z"),
    ]);
    expect(back!.state).toBe("shadow");
    expect(back!.segments.map((s) => s.state)).toEqual(["live", "shadow"]);
    expect(shadowDays(back!, nowIso)).toBe(4);

    const [again] = ruleTracks([
      d("q", "activated", "2026-12-01T00:00:00Z"),
      d("q", "quarantined", "2026-12-05T00:00:00Z"),
      d("q", "activated", "2026-12-08T00:00:00Z"),
    ]);
    expect(again!.state).toBe("live");
    expect(shadowDays(again!, nowIso)).toBeUndefined();
  });
});
