import { describe, expect, it } from "vitest";
import { supplyPivot, warSide } from "@/entities/drone/supply-pivot";
import type { Drone } from "@/entities/drone/types";

const AT = "2026-12-01T00:00:00.000Z";
const drone = (id: string, origin: string, operators: string[], over = {}): Drone =>
  ({
    id,
    name: id.toUpperCase(),
    aliases: [],
    domain: "Air",
    origin,
    manufacturer: "Acme",
    operators,
    propulsion: "Unknown",
    summary: "",
    specs: [],
    rf: [],
    components: [
      {
        part: "Motor",
        model: "2807",
        manufacturer: "T-Motor",
        category: "Motor",
        origin: "CN",
        sourceId: `post|${id}`,
      },
    ],
    evolution: [],
    counterpartIds: [],
    createdAt: AT,
    updatedAt: AT,
    ...over,
  }) as Drone;
const motor = (drones: Drone[]) => supplyPivot(drones).components[0]!;

describe("shared across sides", () => {
  it("is set when one Russian-operated and one Ukrainian-operated system carry the part", () => {
    expect(motor([drone("a", "CN", ["RU"]), drone("b", "CN", ["UA"])]).sharedAcrossSides).toBe(
      true,
    );
  });

  it("is not set by a part no report states, as the starting data's", () => {
    const seeded = drone("b", "CN", ["UA"]);
    const { sourceId: _none, ...bare } = seeded.components[0]!;
    void _none;
    const pivot = supplyPivot([drone("a", "CN", ["RU"]), { ...seeded, components: [bare] }]);
    expect(pivot.components[0]).toMatchObject({ sharedAcrossSides: false, reportCount: 1 });
    expect(pivot.makers[0]!.sharedAcrossSides).toBe(false);
  });

  it("is not set by systems of several origins that are not on both sides", () => {
    const row = motor([
      drone("a", "CN", ["UA"]),
      drone("b", "US", ["UA"]),
      drone("c", "DE", ["PL"]),
    ]);
    expect(row.sharedAcrossSides).toBe(false);
    expect(row.mixedOrigins).toEqual(["CN", "DE", "US"]);
  });

  it("is not set by one system that both sides operate", () => {
    expect(motor([drone("a", "TR", ["RU", "UA"])]).sharedAcrossSides).toBe(false);
    expect(
      motor([drone("a", "TR", ["RU", "UA"]), drone("b", "TR", ["UA"])]).sharedAcrossSides,
    ).toBe(false);
    expect(warSide(["Russia", "UA"])).toBe("both");
    expect(warSide(["GB"])).toBe("neither");
  });

  it("gives an organisation its country with what it rests on", () => {
    const drones = ["a", "b", "c"].map((id) => drone(id, "TR", ["UA"]));
    const row = supplyPivot(drones).organisations.find((o) => o.label === "Acme")!;
    expect(row.country).toMatchObject({ country: "TR", basis: "systems", agree: 3, of: 3 });
  });
});
