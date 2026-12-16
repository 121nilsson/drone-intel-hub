import { describe, expect, it } from "vitest";
import { duplicateGroups } from "@/entities/drone/duplicates";
import type { Drone } from "@/entities/drone/types";

const d = (name: string) => ({ id: name, name, aliases: [], specs: [] }) as unknown as Drone;
const grouped = (...names: string[]) =>
  duplicateGroups(names.map(d)).map((g) => g.drones.map((x) => x.name).sort());

describe("a name with one descriptive word added", () => {
  it("keeps the short-name order when a distinct pair blocks a transitive match", () => {
    const left = { ...d("River"), distinctFrom: ["Green"] };
    const groups = duplicateGroups([left, d("Green"), d("Green River"), d("River Green")]);
    expect(groups.map((g) => g.ids)).toEqual([["River", "Green River", "River Green"]]);
    expect(groups[0]?.reasons).toEqual([
      '"Green River" is "River" with the word "green" added',
      '"River Green" is "River" with the word "green" added',
    ]);
  });

  it("preserves token boundaries and skips short nonnumeric names", () => {
    expect(grouped("Oak", "Oak Forest", "Wildflower", "Wild Flower Meadow")).toEqual([]);
    expect(grouped("A1", "Garden A1")).toEqual([["A1", "Garden A1"]]);
  });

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
