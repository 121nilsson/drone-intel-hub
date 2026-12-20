import { describe, expect, it } from "vitest";
import type { ExtractedSpec, Extraction, SystemExtraction } from "@/entities/drone/types";
import { fileByRegion } from "@/shared/infra/ingest/region-filing";

const POST = [
  "The Zala-421 is a Russian reconnaissance drone. It has a range of 40 km.",
  "The Lancet-3 is a loitering munition. Its warhead weighs 3 kg.",
].join(" ");

const fig = (key: string, value: number, unit: string, evidence: string, over = {}) =>
  ({ key, label: key, value, unit, evidence, provenance: "ai", ...over }) as ExtractedSpec;

const slice = (name: string, specs: ExtractedSpec[], over: Partial<SystemExtraction> = {}) =>
  ({
    name,
    matchId: `id-${name}`,
    specs,
    rfBands: [],
    confidence: 0.9,
    ...over,
  }) as SystemExtraction;

const two = (zala: ExtractedSpec[], lancet: ExtractedSpec[], top: ExtractedSpec[] = []) =>
  ({
    name: "Zala-421",
    aliases: [],
    operators: [],
    specs: top,
    rfBands: [],
    confidence: 0.9,
    rationale: "test",
    systemExtractions: [slice("Zala-421", zala), slice("Lancet-3", lancet)],
  }) as Extraction;

const RANGE = fig("range", 40, "km", "It has a range of 40 km.");
const WARHEAD = fig("warhead", 3, "kg", "Its warhead weighs 3 kg.");
const specsOf = (e: Extraction, i: number) => e.systemExtractions![i]!.specs.map((s) => s.key);

describe("region filing (variant A)", () => {
  it("leaves a figure in its own system's region where it is", () => {
    const e = two([RANGE], [WARHEAD]);
    expect(fileByRegion(POST, POST, e)).toEqual({ moved: 0, dropped: 0, unplaced: 0, filed: 0 });
    expect(specsOf(e, 0)).toEqual(["range"]);
    expect(specsOf(e, 1)).toEqual(["warhead"]);
  });

  it("moves a figure filed under the wrong system to the one whose region holds its quote", () => {
    const e = two([RANGE, WARHEAD], []);
    expect(fileByRegion(POST, POST, e).moved).toBe(1);
    expect(specsOf(e, 0)).toEqual(["range"]);
    expect(specsOf(e, 1)).toEqual(["warhead"]);
  });

  it("does not file a moved figure twice when its system already has it", () => {
    const e = two([WARHEAD], [WARHEAD]);
    fileByRegion(POST, POST, e);
    expect(specsOf(e, 0)).toEqual([]);
    expect(specsOf(e, 1)).toEqual(["warhead"]);
  });

  it("drops a figure stated only in a sentence shared with an uncatalogued system", () => {
    const post = "The Zala-421 and the Orlan-30 both fly 120 km.";
    const both = fig("range", 120, "km", "both fly 120 km");
    const e = {
      ...two([both], []),
      systemExtractions: [slice("Zala-421", [both]), slice("Orlan-30", [])],
    } as Extraction;
    delete e.systemExtractions![1]!.matchId;
    expect(fileByRegion(post, post, e).dropped).toBe(1);
    expect(specsOf(e, 0)).toEqual([]);
  });

  it("keeps a figure in a shared sentence when both systems are catalogued", () => {
    const post = "The Zala-421 and the Orlan-30 both fly 120 km.";
    const both = fig("range", 120, "km", "both fly 120 km");
    const e = {
      ...two([both], []),
      systemExtractions: [slice("Zala-421", [both]), slice("Orlan-30", [])],
    } as Extraction;
    expect(fileByRegion(post, post, e).dropped).toBe(0);
    expect(specsOf(e, 0)).toEqual(["range"]);
  });

  it("leaves a figure stated before any system is named where the model filed it, counted", () => {
    const post = `Range 40 km and more.\n${POST}`;
    const early = fig("range", 40, "km", "Range 40 km and more.");
    const e = two([early], []);
    expect(fileByRegion(post, post, e).unplaced).toBe(1);
    expect(specsOf(e, 0)).toEqual(["range"]);
  });

  it("files a heuristic figure no slice carries under the system whose region holds it", () => {
    const heuristic = fig("warhead", 3, "kg", "Its warhead weighs 3 kg.", {
      provenance: "heuristic",
    });
    const e = two([RANGE], [], [RANGE, heuristic]);
    expect(fileByRegion(POST, POST, e).filed).toBe(1);
    expect(specsOf(e, 1)).toEqual(["warhead"]);
  });

  it("does not run a region from the post's own text into its image text", () => {
    const own = "The Zala-421 is a Russian reconnaissance drone.";
    const raw = `${own}\n\nWarhead 3 kg.`;
    const e = two([fig("warhead", 3, "kg", "Warhead 3 kg.")], []);
    expect(fileByRegion(raw, own, e).unplaced).toBe(1);
  });

  it("finds a system's region by its catalogue entry's names too", () => {
    const post = "The Shahed-136 flies 2500 km. The Lancet-3 is a loitering munition.";
    const range = fig("range", 2500, "km", "The Shahed-136 flies 2500 km.");
    const e = {
      ...two([], [range]),
      systemExtractions: [slice("Geran-2", []), slice("Lancet-3", [range])],
    } as Extraction;
    fileByRegion(post, post, e, (id) => (id === "id-Geran-2" ? ["Geran-2", "Shahed-136"] : []));
    expect(specsOf(e, 0)).toEqual(["range"]);
    expect(specsOf(e, 1)).toEqual([]);
  });

  it("does nothing on a post with one system", () => {
    const e = { ...two([WARHEAD], []), systemExtractions: [slice("Zala-421", [WARHEAD])] };
    expect(fileByRegion(POST, POST, e)).toEqual({ moved: 0, dropped: 0, unplaced: 0, filed: 0 });
  });
});
