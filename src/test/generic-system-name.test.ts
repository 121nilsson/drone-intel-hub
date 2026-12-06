import { describe, expect, it } from "vitest";
import { catalogNames } from "@/entities/drone/catalog-names";
import type { Drone } from "@/entities/drone/types";

const drone = (name: string, aliases: string[] = []) =>
  ({ id: name, name, aliases }) as unknown as Drone;

describe("a class word is not a system's name", () => {
  it("drops 'Droni', which would match every Ukrainian report that says 'дрони'", () => {
    expect(catalogNames(drone("Droni"))).toEqual([]);
  });
  it("keeps a real name beside a generic alias", () => {
    expect(catalogNames(drone("Lancet-3", ["дрони"]))).toContain("Lancet-3");
    expect(catalogNames(drone("Lancet-3", ["дрони"]))).not.toContain("дрони");
  });
});
