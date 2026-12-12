import { describe, expect, it } from "vitest";
import { consensus } from "@/entities/drone/consensus";
import { familyFigures, familyGroups, familyHeadlines } from "@/entities/drone/family-figures";
import { mergeSpecs } from "@/entities/drone/spec-engine";
import type { Drone, ExtractedSpec } from "@/entities/drone/types";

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
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const figure = (key: string, label: string, value: number, unit: string): ExtractedSpec => ({
  key,
  label,
  value,
  unit,
  evidence: `${label} of ${value} ${unit}`,
});

const withFigures = (d: Drone, specs: ExtractedSpec[], source = "Outlet A") =>
  mergeSpecs(d, specs, source);

const speed = (v: number) => figure("max_speed", "Maximum speed", v, "km/h");
const range = (v: number) => figure("range", "Range", v, "km");

const geran = () => drone("geran", { systemClass: "family", variantIds: ["geran-2", "geran-3"] });
const geran2 = () =>
  withFigures(drone("geran-2", { variantOfId: "geran" }), [speed(185), range(1500)]);
const geran3 = () => withFigures(drone("geran-3", { variantOfId: "geran" }), [speed(600)]);

describe("family figures", () => {
  it("gives the range across variants and one line per variant with its own consensus", () => {
    const fam = withFigures(geran(), [speed(450)]);
    const catalog = [fam, geran2(), geran3()];
    const f = familyFigures(fam, catalog)!;
    expect(f.variants.map((v) => v.name)).toEqual(["geran-2", "geran-3"]);
    const s = f.attributes.find((a) => a.spec.key === "max_speed")!;
    expect(s.lines.map((l) => l.name)).toEqual(["geran-2", "geran-3"]);
    // The one consensus function, per variant.
    expect(s.lines[0]!.consensus.display).toBe(consensus(geran2().specs[0]!).display);
    expect(s.lines[1]!.consensus.median).toBe(consensus(geran3().specs[0]!).median);
    expect(s.range?.low.name).toBe("geran-2");
    expect(s.range?.high.name).toBe("geran-3");
    expect(s.range?.display).toBe(
      `${s.lines[0]!.consensus.display} – ${s.lines[1]!.consensus.display}`,
    );
  });

  it("keeps an attribute only one variant has, without a range", () => {
    const fam = geran();
    const f = familyFigures(fam, [fam, geran2(), geran3()])!;
    const r = f.attributes.find((a) => a.spec.key === "range")!;
    expect(r.lines.map((l) => l.name)).toEqual(["geran-2"]);
    expect(r.range).toBeUndefined();
  });

  it("keeps the family's own figures apart, as reported for the family as a whole", () => {
    const fam = withFigures(geran(), [speed(450)]);
    const f = familyFigures(fam, [fam, geran2(), geran3()])!;
    expect(f.own).toBe(fam.specs);
    // Nothing the family holds leaks into a variant's line.
    const s = f.attributes.find((a) => a.spec.key === "max_speed")!;
    expect(s.lines.every((l) => l.id !== "geran")).toBe(true);
  });

  it("is nothing for a family whose variants hold no figures", () => {
    const fam = withFigures(geran(), [speed(450)]);
    const bare = [
      drone("geran-2", { variantOfId: "geran" }),
      drone("geran-3", { variantOfId: "geran" }),
    ];
    expect(familyFigures(fam, [fam, ...bare])).toBeUndefined();
    expect(familyFigures(fam, [fam])).toBeUndefined();
  });

  it("leaves an entry that is not a family alone", () => {
    const platform = { ...withFigures(geran(), [speed(450)]), systemClass: "platform" as const };
    expect(familyFigures(platform, [platform, geran2(), geran3()])).toBeUndefined();
    const unclassed = drone("geran", { variantIds: ["geran-2"] });
    expect(familyFigures(unclassed, [unclassed, geran2()])).toBeUndefined();
  });

  it("ranks the headline attributes and groups the table like a single entry's specs", () => {
    const fam = geran();
    const f = familyFigures(fam, [fam, geran2(), geran3()])!;
    expect(familyHeadlines(f, 4).map((a) => a.spec.key)).toContain("max_speed");
    const groups = familyGroups(f);
    expect(groups.flatMap((g) => g.attributes)).toHaveLength(f.attributes.length);
  });
});
