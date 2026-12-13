import { describe, expect, it } from "vitest";
import { normalizeExtraction } from "@/entities/normalization/apply";
import { comparableSpecs } from "@/shared/infra/evaluation/compare";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";

const h = new HeuristicExtractor(1);
const read = async (text: string) =>
  comparableSpecs(normalizeExtraction(await h.extract(text, [])).extraction).map((g) => ({
    semantic: g.semantic,
    value: g.value,
    unit: g.unit,
    canonical: Number(g.canonical?.toFixed(2)),
    canonicalUnit: g.canonicalUnit,
  }));

// Found by the known-answer probes' unit variants (2026-12-13): "lb" sat in the lexicon's kg list,
// so "4.41 lb" was stored as 4.41 kg, and a range in miles was not read at all.
describe("imperial units in the heuristic", () => {
  it("keeps pounds as pounds, so the mass is converted rather than relabelled", async () => {
    expect(await read("The Lancet-3 carries a payload of 6.61 lb.")).toEqual([
      { semantic: "payload.capacity", value: 6.61, unit: "lb", canonical: 3, canonicalUnit: "kg" },
    ]);
    expect(await read("The drone weighs 5 pounds.")).toEqual([
      { semantic: "weight.launch", value: 5, unit: "lb", canonical: 2.27, canonicalUnit: "kg" },
    ]);
  });

  it("still reads kilograms, spelled out or not", async () => {
    expect((await read("Payload 12 kilograms."))[0]).toMatchObject({ canonical: 12, unit: "kg" });
    expect((await read("Payload: 3 kg."))[0]).toMatchObject({ canonical: 3, unit: "kg" });
  });

  it("reads a range in statute miles and in nautical miles, each converted to km", async () => {
    expect(await read("The Shahed-136 has a range of 1553.43 miles.")).toEqual([
      { semantic: "range.max", value: 1553.43, unit: "mi", canonical: 2500, canonicalUnit: "km" },
    ]);
    expect((await read("Its range is 300 nautical miles."))[0]).toMatchObject({
      unit: "nmi",
      canonical: 555.6,
    });
  });

  it("does not take miles per hour for a range", async () => {
    const specs = await read("Top speed 115 miles per hour, range 400 km.");
    expect(specs.find((s) => s.semantic === "range.max")).toMatchObject({ canonical: 400 });
    expect(specs.find((s) => s.semantic === "speed.max")).toMatchObject({ unit: "mph" });
  });
});
