import { describe, expect, it } from "vitest";
import type { Drone, EvolutionEvent } from "@/entities/drone/types";
import { catalogChanges, changesByDay, localTime } from "@/features/briefing/catalog-changes";

const drone = (id: string) => ({ id, name: id }) as Drone;
const ev = (
  id: string,
  date: string,
  description: string,
  over: Partial<EvolutionEvent> = {},
): EvolutionEvent & { drone: Drone } => ({
  drone: drone(id),
  date,
  description,
  kind: "other",
  source: "Outlet A · https://a.example/1",
  ...over,
});

describe("the briefing's catalogue changes", () => {
  it("takes the intake's words and the skipped model steps out of the sentence", () => {
    const [c] = catalogChanges([
      ev(
        "geran",
        "2026-12-21T12:00:00.000Z",
        "Merged intake: Facts attributed from the clause naming this system. · tier-1 AI unavailable — kept heuristic · tier-2 AI unavailable — kept tier 1",
      ),
    ]);
    expect(c!.kind).toBe("report");
    expect(c!.notes).toEqual(["Facts attributed from the clause naming this system."]);
    expect(c!.degraded).toEqual([
      "tier-1 AI unavailable — kept heuristic",
      "tier-2 AI unavailable — kept tier 1",
    ]);
  });

  it("marks a skipped model step however the pipeline wrote it", () => {
    const changes = catalogChanges([
      ev("a", "2026-12-21T12:00:00.000Z", "Merged intake: tier-1 AI unavailable — kept heuristic"),
      ev(
        "b",
        "2026-12-21T11:00:00.000Z",
        "Merged intake: Named. · tier-1 AI unavailable — heuristic",
      ),
    ]);
    expect(changes.map((c) => c.degraded)).toEqual([
      ["tier-1 AI unavailable — kept heuristic"],
      ["tier-1 AI unavailable — heuristic"],
    ]);
    expect(changes.map((c) => c.summary)).toEqual(["No rationale was recorded.", "Named."]);
  });

  it("keeps an event's key when a newer one arrives, and tells exact duplicates apart", () => {
    const old = ev("a", "2026-12-21T12:00:00.000Z", "Merged intake: Named.");
    const before = catalogChanges([old, old]).map((c) => c.key);
    const after = catalogChanges([ev("b", "2026-12-21T13:00:00.000Z", "x"), old, old]);
    expect(after.slice(1).map((c) => c.key)).toEqual(before);
    expect(new Set(before).size).toBe(2);
  });

  it("counts an entry split off by the system as new and a mention as a report", () => {
    const changes = catalogChanges([
      ev("a", "2026-12-21T12:00:00.000Z", "Split from B by the system: two figures"),
      ev("b", "2026-12-21T11:00:00.000Z", "Mentioned in source: Outlet", { kind: "mention" }),
    ]);
    expect(changes.map((c) => c.kind)).toEqual(["new", "report"]);
  });

  it("shows a new system once, with what its first report said", () => {
    const changes = catalogChanges([
      ev("fp", "2026-12-21T12:00:01.000Z", "Merged intake: Named as a strike drone."),
      ev("fp", "2026-12-21T12:00:00.000Z", "Promoted from intake queue"),
    ]);
    expect(changes.map((c) => [c.kind, c.summary])).toEqual([["new", "Named as a strike drone."]]);
  });

  it("keeps every note and leads with the one about the system", () => {
    const [c] = catalogChanges([
      ev("x", "2026-12-21T12:00:00.000Z", "Merged intake: Tier 1 screening: 1 system. · Named."),
    ]);
    expect(c!.notes).toEqual(["Tier 1 screening: 1 system.", "Named."]);
    expect(c!.summary).toBe("Named.");
  });

  it("keeps a promotion apart from another report's merge", () => {
    const changes = catalogChanges([
      ev("fp", "2026-12-21T12:00:01.000Z", "Merged intake: B.", { source: "Outlet B" }),
      ev("fp", "2026-12-21T12:00:00.000Z", "Promoted from intake queue"),
      ev("fp", "2026-12-20T12:00:00.000Z", "Merged intake: Older."),
    ]);
    expect(changes.map((c) => c.kind)).toEqual(["report", "new", "report"]);
  });

  it("groups by local day and shows no time for a date without one", () => {
    const days = changesByDay(
      catalogChanges([
        ev("a", "2026-12-21", "First cataloged"),
        ev("b", "2026-12-21", "First cataloged"),
        ev("c", "2026-12-20", "First cataloged"),
        ev("d", "2026-12-21", "First cataloged"),
      ]),
    );
    expect(days.map((d) => [d.day, d.changes.length])).toEqual([
      ["2026-12-21", 3],
      ["2026-12-20", 1],
    ]);
    expect(localTime("2026-12-21")).toBe("");
    expect(localTime("2026-12-21T12:34:00")).toBe("12:34");
  });
});
