import type { Drone } from "@/entities/drone/types";
import { describe, expect, it } from "vitest";
import {
  designationRelation,
  designationsApart,
  namedAsModelOf,
  parseDesignation,
} from "@/entities/drone/designation";
import { relationCandidates } from "@/shared/infra/identity/relation-promotion.server";

describe("parseDesignation", () => {
  it("reads base, model, suffix, block and modification", () => {
    expect(parseDesignation("Lancet-3M")).toMatchObject({
      base: "lanset",
      model: "3m",
      number: "3",
      suffix: "m",
    });
    expect(parseDesignation("Orlan-10")).toMatchObject({ base: "orlan", number: "10" });
    expect(parseDesignation("Patriot Block II")).toMatchObject({ base: "patriot", block: "2" });
    expect(parseDesignation("Mavic 3 Pro")).toMatchObject({
      base: "mavik",
      number: "3",
      modification: "pro",
    });
    expect(parseDesignation("Bayraktar TB2").model).toBe("tb2");
  });

  it("leaves descriptors and trademark signs out of the base", () => {
    expect(parseDesignation("LOCUST® Laser Weapon System")).toEqual({ base: "lokust" });
    expect(
      parseDesignation("LOCUST® X3 Modular Directed Energy Laser Weapon System"),
    ).toMatchObject({ base: "lokust", model: "ks3" });
    expect(parseDesignation("Лазерна система LOCUST X3")).toMatchObject({
      base: "lokust",
      model: "ks3",
    });
    expect(parseDesignation("Lancet loitering munition")).toEqual({ base: "lanset" });
  });

  it("reads across scripts and ignores a parenthesised second name", () => {
    expect(parseDesignation("Ланцет-3М")).toEqual(parseDesignation("Lancet-3M"));
    expect(parseDesignation("Geran-2 (Shahed-136)")).toMatchObject({ base: "geran", number: "2" });
  });
});

describe("designationRelation", () => {
  it("tells a bare base from a numbered model of it", () => {
    expect(designationRelation("LOCUST® Laser Weapon System", "LOCUST X3")).toBe("base_and_model");
    expect(designationRelation("Lancet", "Lancet-3")).toBe("base_and_model");
  });

  it("tells numbered siblings and modifications apart", () => {
    expect(designationRelation("Shahed-136", "Shahed-238")).toBe("different_model");
    expect(designationRelation("Lancet-3", "Lancet-3M")).toBe("different_modification");
    expect(designationRelation("X-3", "X-3M")).toBe("different_modification");
    expect(designationRelation("Mavic 3", "Mavic 3 Pro")).toBe("different_modification");
    expect(designationRelation("Patriot Block II", "Patriot Block III")).toBe(
      "different_modification",
    );
  });

  it("calls the same designation the same, and different bases unrelated", () => {
    expect(designationRelation("Geran-2", "Герань-2")).toBe("same");
    expect(designationRelation("Shahed-136 drone", "Shahed 136")).toBe("same");
    expect(designationRelation("Geran-2", "Shahed-136")).toBe("unrelated");
    expect(designationRelation("Lancet", "Ланцет")).toBe("same");
  });

  it("settles on one shared designation across two lists of names", () => {
    expect(designationsApart(["LOCUST X3"], ["LOCUST® Laser Weapon System"])).toBe(
      "base_and_model",
    );
    expect(designationsApart(["Lancet-3", "Ланцет-3"], ["Lancet-3M", "Ланцет-3"])).toBeUndefined();
    expect(designationsApart(["Geran-2"], ["Shahed-136"])).toBeUndefined();
  });

  it("names a numbered model of a bare base as a relation candidate, never the reverse", () => {
    expect(namedAsModelOf("LOCUST X3", "LOCUST® Laser Weapon System")).toBe(true);
    expect(namedAsModelOf("LOCUST® Laser Weapon System", "LOCUST X3")).toBe(false);
    expect(namedAsModelOf("Lancet-3", "Orlan")).toBe(false);
  });
});

describe("relation candidates from designations", () => {
  const entry = (id: string, name: string) =>
    ({
      id,
      name,
      aliases: [],
      domain: "Air",
      origin: "US",
      operators: [],
      propulsion: "Unknown",
      summary: "",
      specs: [],
      rf: [],
      components: [],
      evolution: [],
      counterpartIds: [],
    }) as unknown as Drone;

  it("asks the archive whether a numbered model is a variant of its bare base", () => {
    const pairs = relationCandidates([
      entry("locust", "LOCUST® Laser Weapon System"),
      entry("locust-x3", "LOCUST X3"),
      entry("orlan-10", "Orlan-10"),
    ]).map((p) => `${p.child.id}>${p.parent.id}`);
    expect(pairs).toEqual(["locust-x3>locust"]);
  });
});
