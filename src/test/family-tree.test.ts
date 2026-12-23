import { describe, expect, it } from "vitest";
import { familyTrees } from "@/entities/drone/family-tree";
import { parentOf } from "@/entities/drone/system-hierarchy";
import type { Drone, SpecAttribute } from "@/entities/drone/types";

const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
  ...over,
});
const confirmedRange = {
  key: "max_range",
  label: "Range",
  discoveredBy: "ai",
  claims: [{ value: "100 km", source: "A", verification: { state: "verified" } }],
} as unknown as SpecAttribute;

describe("the catalogue's families as trees", () => {
  const catalog = [
    drone("Geran", { systemClass: "family" }),
    drone("Geran-2", { variantOfId: "Geran", specs: [confirmedRange] }),
    drone("Geran-2K", { variantOfId: "Geran-2" }),
    drone("Geran-3"),
    drone("Lone"),
  ];

  it("puts a variant under the entry it descends from, and counts the confirmed ones", () => {
    const [tree, ...others] = familyTrees(catalog);
    expect(others).toEqual([]);
    expect(tree).toMatchObject({ variants: 2, confirmed: 1, suggested: 1 });
    const [two, three] = tree!.root.children;
    expect(two!.children.map((n) => n.drone.id)).toEqual(["Geran-2K"]);
    expect(three).toMatchObject({ drone: { id: "Geran-3" }, suggestion: { targetId: "Geran" } });
  });

  it("does not suggest what was turned down", () => {
    const no = drone("Geran-3", {
      relations: [
        {
          id: "r",
          targetSystemId: "Geran",
          kind: "variant_of",
          status: "rejected",
          date: "2026-12-01",
        },
      ],
    });
    expect(familyTrees([...catalog.filter((d) => d.id !== "Geran-3"), no])[0]!.suggested).toBe(0);
  });

  it("finds the parent the dossier finds, also one that only lists the child", () => {
    const listed = [drone("A", { variantIds: ["B"] }), drone("B"), drone("C")];
    expect(parentOf(listed[1]!, listed)?.id).toBe("A");
    expect(familyTrees(listed)[0]!.root.children[0]!.drone.id).toBe("B");
  });

  it("ends when links run in a circle", () => {
    const trees = familyTrees([drone("X", { variantOfId: "Y" }), drone("Y", { variantOfId: "X" })]);
    expect(trees).toHaveLength(1);
    expect(trees[0]!.variants).toBe(1);
  });
});
