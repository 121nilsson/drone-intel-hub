import { describe, expect, it } from "vitest";
import { pictureChanges, undatedOperators } from "@/entities/drone/picture-changes";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";

const claim = (id: string, value: number, date: string, state?: string) =>
  ({
    id,
    value,
    raw: `${value} km`,
    sourceUnit: "km",
    sourceUnitBasis: "value_text",
    source: `${id} · https://${id}.example/1`,
    sourceId: `${id}|1`,
    date: `${date}T00:00:00.000Z`,
    ...(state ? { verification: { state, checks: [] } } : {}),
  }) as unknown as SpecClaim;
const range = (...claims: SpecClaim[]) =>
  ({
    key: "range",
    label: "Range",
    semantic: "range.max",
    unit: "km",
    discoveredBy: "ai",
    claims,
  }) as SpecAttribute;
const drone = (over: Partial<Drone>) =>
  ({ specs: [], operators: [], evolution: [], ...over }) as unknown as Drone;
const changes = (d: Drone) => pictureChanges(d, {}, "2026-12-23");

describe("what changed the picture", () => {
  it("tells the first figure, then when a report confirmed it, newest first", () => {
    const list = changes(
      drone({
        specs: [
          range(
            claim("a", 100, "2026-10-01", "uncertain"),
            claim("b", 100, "2026-11-01", "verified"),
          ),
        ],
      }),
    );
    expect(list).toMatchObject([
      { kind: "standing", change: "confirmed", date: "2026-11-01" },
      { kind: "figure", display: "100 km", standing: "unconfirmed", date: "2026-10-01" },
    ]);
  });

  it("tells a figure that moved with what it was before", () => {
    const list = changes(
      drone({
        specs: [
          range(
            claim("a", 100, "2026-10-01", "uncertain"),
            claim("b", 300, "2026-11-01", "verified"),
          ),
        ],
      }),
    );
    expect(list[0]).toMatchObject({ kind: "figure", previous: "100 km", display: "300 km" });
  });

  it("is silent about a repeated figure and never shows a rejected one", () => {
    const list = changes(
      drone({
        specs: [
          range(
            claim("a", 100, "2026-10-01", "verified"),
            claim("b", 100, "2026-10-05", "verified"),
            claim("c", 9000, "2026-10-09", "rejected"),
          ),
        ],
      }),
    );
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain("9000");
  });

  it("leaves the intake's own notes out but keeps the user a merge added", () => {
    const d = drone({
      operators: ["UA", "PL"],
      evolution: [
        {
          date: "2026-11-02T10:00:00.000Z",
          kind: "other",
          description: "Merged intake: https://a.example/very/long",
          source: "A · https://a.example/1",
          intake: { added: ["operator|UA", "operator|RU"] },
        },
      ] as unknown as Drone["evolution"],
    });
    const list = changes(d);
    // Russia was taken off the entry again, so it is no user of it.
    expect(list).toMatchObject([{ kind: "operator", name: "Ukraine", date: "2026-11-02" }]);
    expect(undatedOperators(d)).toEqual(["Poland"]);
  });

  it("keeps a note about the hardware, without the address in its text", () => {
    const evolution = [
      {
        date: "2026-11-02",
        kind: "motor",
        description: "New motor (https://a.example/x)",
        source: "A",
      },
    ] as unknown as Drone["evolution"];
    expect(changes(drone({ evolution }))).toMatchObject([{ kind: "note", text: "New motor" }]);
  });

  it("counts a month's events on one line, and none that lie ahead", () => {
    const event = (id: string, kind: string, date: string) => ({
      id,
      kind,
      date,
      sources: [{ source: "A · https://a.example", evidence: id, date: "2026-12-01" }],
    });
    const reportedEvents = [
      event("a", "strike", "2026-12-01"),
      event("b", "strike", "2026-12-09"),
      event("c", "test", "2026-12-10"),
      event("d", "delivery", "2027-03"),
    ] as unknown as NonNullable<Drone["reportedEvents"]>;
    expect(changes(drone({ reportedEvents }))).toEqual([
      expect.objectContaining({
        kind: "events",
        month: "2026-12",
        events: [
          { kind: "strike", count: 2 },
          { kind: "test", count: 1 },
        ],
      }),
    ]);
  });
});
