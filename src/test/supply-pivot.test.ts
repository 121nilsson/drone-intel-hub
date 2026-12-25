import { describe, expect, it } from "vitest";
import {
  componentKey,
  foldSupplyName,
  makerKey,
  otherSystems,
  supplyPivot,
} from "@/entities/drone/supply-pivot";
import type { Drone, SupplyComponent } from "@/entities/drone/types";

const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id.toUpperCase(),
  aliases: [],
  domain: "Air",
  origin: "UA",
  operators: [],
  propulsion: "Electric",
  summary: "s",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const part = (over: Partial<SupplyComponent> = {}): SupplyComponent => ({
  part: "Engine",
  manufacturer: "Rotax",
  origin: "AT",
  ...over,
});

describe("supplyPivot", () => {
  it("folds case, space and punctuation but never by similarity", () => {
    expect(foldSupplyName("  Sony-IMX  ")).toBe("sony imx");
    expect(makerKey("Sony IMX")).not.toBe(makerKey("Sony"));
    expect(componentKey({ part: "Camera", model: "IMX-477" })).toBe("camera | imx 477");
  });

  it("puts a component two systems share in one row with both", () => {
    const p = supplyPivot([
      drone("a", { components: [part({ part: "Engine", model: "912" })] }),
      drone("b", { components: [part({ part: "ENGINE", model: "912 " })] }),
    ]);
    expect(p.components).toHaveLength(1);
    expect(p.components[0]!.systems.map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("keeps a different model of the same part as another row", () => {
    const p = supplyPivot([
      drone("a", { components: [part({ model: "912" })] }),
      drone("b", { components: [part({ model: "914" })] }),
    ]);
    expect(p.components).toHaveLength(2);
  });

  it("does not count a merged donor as a second system", () => {
    const p = supplyPivot([
      drone("keep", { components: [part()] }),
      drone("donor", { components: [part()], mergedInto: "keep" }),
    ]);
    expect(p.components).toHaveLength(1);
    expect(p.components[0]!.systems.map((s) => s.id)).toEqual(["keep"]);
  });

  it("keeps the Unknown maker as its own bucket, last, never shared", () => {
    const p = supplyPivot([
      drone("a", { operators: ["UA"], components: [part({ manufacturer: "Unknown" })] }),
      drone("b", {
        operators: ["RU"],
        components: [part({ part: "Gimbal", manufacturer: "Unknown" })],
      }),
      drone("c", { operators: ["RU"], components: [part({ sourceId: "s1" })] }),
      drone("d", { operators: ["UA"], components: [part({ sourceId: "s2" })] }),
    ]);
    const last = p.makers[p.makers.length - 1]!;
    expect(last.unknown).toBe(true);
    expect(last.systems).toHaveLength(2);
    expect(last.sharedAcrossSides).toBe(false);
    expect(p.makers.find((m) => m.key === "rotax")!.sharedAcrossSides).toBe(true);
  });

  it("flags a component used by a Russian-operated and a Ukrainian-operated system, not by one side", () => {
    const p = supplyPivot([
      drone("a", { origin: "CN", operators: ["UA"], components: [part({ sourceId: "s1" })] }),
      drone("b", { origin: "CN", operators: ["RU"], components: [part({ sourceId: "s2" })] }),
      drone("c", { origin: "UA", components: [part({ part: "Servo" })] }),
      drone("d", { origin: "UA", components: [part({ part: "Servo" })] }),
    ]);
    expect(p.components.find((c) => c.key === "engine")!.sharedAcrossSides).toBe(true);
    expect(p.components.find((c) => c.key === "servo")!.sharedAcrossSides).toBe(false);
  });

  it("counts distinct reports and says unknown when none is carried", () => {
    const p = supplyPivot([
      drone("a", { components: [part({ sourceId: "s1" }), part({ part: "Gimbal" })] }),
      drone("b", { components: [part({ sourceId: "s1" })] }),
      drone("c", { components: [part({ sourceId: "s2" })] }),
    ]);
    expect(p.components.find((c) => c.key === "engine")!.reportCount).toBe(2);
    expect(p.components.find((c) => c.key === "gimbal")!.reportCount).toBeNull();
  });

  it("keeps organisation roles per system", () => {
    const p = supplyPivot([
      drone("a", {
        manufacturer: "Acme Ltd",
        organizationLinks: [
          { organizationId: "acme-ltd", name: "Acme Ltd", role: "exporter" },
          { organizationId: "mil", name: "Mil", role: "operator" },
        ],
      }),
      drone("b", {
        organizationLinks: [{ organizationId: "acme-ltd", name: "Acme Ltd", role: "supplier" }],
      }),
    ]);
    const acme = p.organisations.find((o) => o.key === "acme-ltd")!;
    expect(acme.systems.find((s) => s.id === "a")!.roles).toEqual(["exporter", "manufacturer"]);
    expect(acme.systems.find((s) => s.id === "b")!.roles).toEqual(["supplier"]);
    expect(acme.roles).toEqual(["exporter", "manufacturer", "supplier"]);
  });

  it("counts other systems for the dossier link", () => {
    const p = supplyPivot([
      drone("a", { components: [part()] }),
      drone("b", { components: [part()] }),
    ]);
    expect(otherSystems(p.components[0], "a")).toBe(1);
    expect(otherSystems(undefined, "a")).toBe(0);
  });
});
