import { describe, expect, it } from "vitest";
import { isNamedPart } from "@/entities/drone/named-part";
import { spellingGroups } from "@/entities/drone/spelling-groups";
import { supplyPivot } from "@/entities/drone/supply-pivot";
import type { Drone } from "@/entities/drone/types";
import { parseSupplySearch, rowFor, tabOf } from "@/features/supply-chain/supply-state";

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
const joined = (a: string, b: string, systems: [string[], string[]] = [["1"], ["2"]]) =>
  spellingGroups([
    { key: "a", label: a, systems: new Set(systems[0]) },
    { key: "b", label: b, systems: new Set(systems[1]) },
  ]).size > 0;

describe("spellings of one maker or organisation", () => {
  it("are joined across two alphabets, and with or without a space", () => {
    expect(joined("Kalashnikov", "Калашников")).toBe(true);
    expect(joined("Атлант-Аеро", "Атлант Аэро")).toBe(true);
    expect(joined("Fire Point", "FirePoint")).toBe(true);
  });

  it("are not joined when two Latin names only sound alike", () => {
    expect(joined("ENIKS", "Enix")).toBe(false);
    expect(joined("Gurzuf Defence", "Gurzuf Defense")).toBe(false);
  });

  it("join Rheinolds and Рейнольдс only when one system names both", () => {
    expect(joined("Рейнольдс", "Rheinolds")).toBe(false);
    expect(joined("Рейнольдс", "Rheinolds", [["Filin", "S-71K"], ["Filin"]])).toBe(true);
  });

  const catalog = [
    drone("Kub", { manufacturer: "Kalashnikov", operators: ["RU"] }),
    drone("Lancet", { manufacturer: "Kalashnikov" }),
    drone("Karakurt", { manufacturer: "Калашников", operators: ["UA"] }),
  ];

  it("become one row that counts every system and shows both sides", () => {
    const rows = supplyPivot(catalog, { joinSpellings: true }).organisations;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: "Kalashnikov", sharedAcrossSides: true });
    expect(rows[0]!.systems.map((s) => s.id)).toEqual(["Karakurt", "Kub", "Lancet"]);
    expect(rowFor(rows, "калашников")).toBe(rows[0]);
  });

  it("stay apart for a reader that looks rows up by their own key, as the dossier does", () => {
    expect(supplyPivot(catalog).organisations).toHaveLength(2);
  });
});

describe("a named part", () => {
  const systems = new Set(["shahed", "molnii13"]);
  const named = (part: string, model?: string, manufacturer?: string, category = "propulsion") =>
    isNamedPart(
      { part, category, ...(model ? { model } : {}), ...(manufacturer ? { manufacturer } : {}) },
      systems,
    );

  it("has a designation, a name of its own or a maker", () => {
    expect(named("Engine / motor", "R500", "Unknown")).toBe(true);
    expect(named("Engine MD-550 clone")).toBe(true);
    expect(named("Satellite navigation module", "Комета", "Unknown", "navigation")).toBe(true);
    expect(named("Camera module", undefined, "Sony")).toBe(true);
  });

  it("is not the airframe's name read as its engine, nor a word", () => {
    expect(named("Engine / motor", "Saab 340-based", "Unknown")).toBe(false);
    expect(named("Engine / motor", "Shahed", "Unknown")).toBe(false);
    expect(named("Optical fiber", undefined, "Chinese suppliers")).toBe(false);
    expect(named("20 mm automatic cannon")).toBe(false);
  });
});

describe("the tab a link opens", () => {
  const pivot = supplyPivot([
    drone("Lancet", {
      manufacturer: "Zala",
      components: [{ part: "Camera module", manufacturer: "Sony", origin: "JP" }],
    }),
  ]);

  it("is organisations when the link says nothing", () => {
    expect(tabOf(parseSupplySearch({}), pivot)).toBe("organisations");
    expect(tabOf(parseSupplySearch({ tab: "components" }), pivot)).toBe("components");
  });

  it("is components for an old link to a component, which carried no tab", () => {
    expect(tabOf(parseSupplySearch({ sel: "camera module" }), pivot)).toBe("components");
    expect(tabOf(parseSupplySearch({ sel: "zala" }), pivot)).toBe("organisations");
  });
});
