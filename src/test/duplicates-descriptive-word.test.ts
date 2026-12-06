import { describe, expect, it } from "vitest";
import { duplicateGroups } from "@/entities/drone/duplicates";
import type { Drone } from "@/entities/drone/types";

const d = (name: string) => ({ id: name, name, aliases: [], specs: [] }) as unknown as Drone;
const grouped = (...names: string[]) =>
  duplicateGroups(names.map(d)).map((g) => g.drones.map((x) => x.name).sort());

describe("a name with one descriptive word added", () => {
  it("suggests AIM-120 and AIM-120 AMRAAM as one system", () => {
    expect(grouped("AIM-120", "AIM-120 AMRAAM", "Lancet-3")).toEqual([
      ["AIM-120", "AIM-120 AMRAAM"],
    ]);
  });

  it("does not suggest a system and its variant or model", () => {
    expect(grouped("AASM Hammer", "AASM Hammer XLR")).toEqual([]);
    expect(grouped("Switchblade", "Switchblade 300")).toEqual([]);
    expect(grouped("Bayraktar", "Bayraktar TB2")).toEqual([]);
  });
});
