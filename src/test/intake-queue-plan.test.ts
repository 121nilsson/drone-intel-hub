import { describe, expect, it } from "vitest";
import type { QueueStanding, QueueStandingKind } from "@/entities/drone/queue-standing";
import type { Candidate } from "@/entities/drone/types";
import {
  groupByStanding,
  nextLine,
  resolvesAt,
  resolvesAtShort,
  rowSummary,
} from "@/features/intake/queue-plan";

const NOW = Date.parse("2026-12-12T12:00:00Z");
const DAY = 86_400_000;

const candidate = (id: string, over: Partial<Candidate> = {}, confidence = 0.6): Candidate => ({
  id,
  raw: "report",
  source: "Outlet A · https://example.com/" + id,
  createdAt: "2026-12-10T00:00:00.000Z",
  tier: 2,
  extraction: {
    name: id,
    aliases: [],
    operators: [],
    specs: [],
    rfBands: [],
    confidence,
    rationale: "",
  } as Candidate["extraction"],
  status: "pending",
  ...over,
});

const standing = (kind: QueueStandingKind, dueInDays?: number): QueueStanding => ({
  standing: kind,
  label: kind,
  resolves: `sentence of ${kind}${dueInDays === undefined ? "" : ` due ${dueInDays}`}`,
  ...(dueInDays === undefined
    ? {}
    : { ageOut: { reason: "uncorroborated" as const, due: NOW + dueInDays * DAY } }),
});

describe("when the system next acts", () => {
  it("is the next sync for a standing the sync resolves and for a due age-out", () => {
    expect(resolvesAt(standing("ready"), NOW)).toEqual({ kind: "sync" });
    expect(resolvesAt(standing("awaiting_second_outlet", -1), NOW)).toEqual({ kind: "sync" });
  });

  it("is the age-out date when one is set", () => {
    const at = resolvesAt(standing("awaiting_second_outlet", 29), NOW);
    expect(at).toEqual({ kind: "date", due: NOW + 29 * DAY });
    expect(resolvesAtShort(at)).toBe("2027-01-10");
  });

  it("is an analyst when nothing resolves it by itself", () => {
    expect(resolvesAt(standing("awaiting_second_outlet"), NOW)).toEqual({ kind: "analyst" });
    expect(resolvesAtShort({ kind: "analyst" })).toBe("analyst decides");
    expect(resolvesAtShort({ kind: "sync" })).toBe("next sync");
  });
});

describe("the standings, soonest first", () => {
  const cands = [
    candidate("a1"),
    candidate("a2"),
    candidate("a3"),
    candidate("w1"),
    candidate("r1"),
    candidate("l1", {}, 0.3),
    candidate("l2", {}, 0.4),
    candidate("m1"),
  ];
  const standings = new Map<string, QueueStanding>([
    ["a1", standing("awaiting_second_outlet", 29)],
    ["a2", standing("awaiting_second_outlet", 20)],
    ["a3", standing("awaiting_second_outlet", 20)],
    ["w1", standing("weak_outlets", 25)],
    ["r1", standing("ready")],
    ["l1", standing("low_confidence", 3)],
    ["l2", standing("low_confidence", 5)],
    ["m1", standing("unsettled_match")],
  ]);
  const groups = groupByStanding(cands, standings, NOW);

  it("puts what resolves on the next sync first, then dates ascending", () => {
    expect(groups.map((g) => g.standing)).toEqual([
      "ready",
      "unsettled_match",
      "low_confidence",
      "awaiting_second_outlet",
      "weak_outlets",
    ]);
  });

  it("puts the groups only an analyst resolves last", () => {
    const withManual = groupByStanding(
      [...cands, candidate("s1")],
      new Map([...standings, ["s1", standing("suppressed")]]),
      NOW,
    );
    expect(withManual.at(-1)?.standing).toBe("suppressed");
  });

  it("counts each group and how many fall due on its first day", () => {
    const second = groups.find((g) => g.standing === "awaiting_second_outlet")!;
    expect(second.count).toBe(3);
    expect(second.next).toEqual({ kind: "date", due: NOW + 20 * DAY });
    expect(second.nextCount).toBe(2);
    expect(nextLine(second)).toBe("2 on 2027-01-01");
    expect(nextLine(second, NOW + 20 * DAY + 3_600_000)).toBe("2 today");
    expect(nextLine(second, NOW)).toBe("2 on 2027-01-01");
    expect(nextLine(groups[0]!)).toBe("1 on the next sync");
    expect(nextLine({ next: { kind: "analyst" }, nextCount: 0, count: 4 })).toBe(
      "4 wait for an analyst",
    );
  });

  it("orders a group's candidates soonest first and carries the soonest one's sentence", () => {
    const second = groups.find((g) => g.standing === "awaiting_second_outlet")!;
    expect(second.candidates.map((c) => c.id)).toEqual(["a2", "a3", "a1"]);
    expect(second.resolves).toBe("sentence of awaiting_second_outlet due 20");
  });

  it("breaks a tie by the larger group", () => {
    const tie = groupByStanding(
      [candidate("x1"), candidate("y1"), candidate("y2")],
      new Map([
        ["x1", standing("weak_outlets", 10)],
        ["y1", standing("awaiting_second_outlet", 10)],
        ["y2", standing("awaiting_second_outlet", 10)],
      ]),
      NOW,
    );
    expect(tie.map((g) => g.standing)).toEqual(["awaiting_second_outlet", "weak_outlets"]);
  });

  it("leaves out a candidate that has no standing", () => {
    expect(groupByStanding([candidate("z")], new Map(), NOW)).toEqual([]);
  });
});

describe("the compact row", () => {
  it("shows name, outlet, confidence and the standing's date", () => {
    const row = rowSummary(
      candidate("Geran IV", {}, 0.62),
      standing("awaiting_second_outlet", 29),
      NOW,
    );
    expect(row).toEqual({
      name: "Geran IV",
      outlet: "Outlet A",
      confidencePct: 62,
      when: "2027-01-10",
    });
  });

  it("shows the next sync, and the status once a candidate is not pending", () => {
    expect(rowSummary(candidate("A"), standing("ready"), NOW).when).toBe("next sync");
    expect(rowSummary(candidate("A", { status: "merged" }), undefined, NOW).when).toBe("merged");
  });

  it("names an unnamed candidate", () => {
    const c = candidate("A");
    delete (c.extraction as { name?: string }).name;
    expect(rowSummary(c, undefined, NOW).name).toBe("Unnamed system");
  });
});
