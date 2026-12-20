import { describe, expect, it } from "vitest";
import {
  quoteSpans,
  sentenceSpans,
  systemRegions,
  systemsHolding,
} from "@/entities/drone/system-regions";

const sys = (name: string, ...names: string[]) => ({ name, names: [name, ...names] });
const holder = (text: string, systems: ReturnType<typeof sys>[], quote: string) =>
  systemsHolding(systemRegions(text, systems), quoteSpans(text, quote));

describe("sentences", () => {
  it("end at a line break or at .!? before whitespace, not inside a decimal", () => {
    const text = "Range is 1.5 km. Speed 90 km/h!\nLength: 2 m";
    expect(sentenceSpans(text).map((s) => text.slice(s.start, s.end).trim())).toEqual([
      "Range is 1.5 km.",
      "Speed 90 km/h!",
      "Length: 2 m",
    ]);
  });
});

describe("regions of a post that names several systems", () => {
  const POST =
    "The Lancet-3 is a loitering munition. It has a range of 40 km. " +
    "The Zala-421 is a reconnaissance drone. Its endurance is 2 hours.";
  const both = [sys("Lancet-3"), sys("Zala-421")];

  it("files a sentence under the last system named before it", () => {
    expect([...holder(POST, both, "range of 40 km").systems]).toEqual(["Lancet-3"]);
    expect([...holder(POST, both, "endurance is 2 hours").systems]).toEqual(["Zala-421"]);
  });

  it("marks a sentence that names two systems, and what follows it, as shared", () => {
    const text = "The Lancet-3 and the Zala-421 were shown. Both fly 100 km/h.";
    const h = holder(text, both, "fly 100 km/h");
    expect([...h.systems].sort()).toEqual(["Lancet-3", "Zala-421"]);
    expect(h.shared).toBe(true);
  });

  it("finds a name written in another script", () => {
    const text = "Ланцет-3 має дальність 40 км. Zala-421 летить 2 години.";
    expect([...holder(text, both, "дальність 40 км").systems]).toEqual(["Lancet-3"]);
  });

  it("files the lines of a spec table under the heading that names the system", () => {
    const text =
      "Lancet-3 specifications\nRange: 40 km\nWarhead: 3 kg\n\nZala-421 specifications\nEndurance: 2 h";
    expect([...holder(text, both, "Warhead: 3 kg").systems]).toEqual(["Lancet-3"]);
    expect([...holder(text, both, "Endurance: 2 h").systems]).toEqual(["Zala-421"]);
  });

  it("puts a sentence before any system is named in no region", () => {
    const text = "Drones flew 300 km overnight. The Lancet-3 hit a target.";
    expect(holder(text, both, "flew 300 km").systems.size).toBe(0);
  });

  it("never crosses a boundary, such as the start of the image text", () => {
    const text = "The Lancet-3 was shown.\nRange 40 km";
    const regions = systemRegions(text, both, [text.indexOf("Range")]);
    expect(systemsHolding(regions, quoteSpans(text, "Range 40 km")).systems.size).toBe(0);
  });

  it("locates a quote the way the evidence brake does, whitespace and case folded", () => {
    expect(quoteSpans("The  RANGE\nis 40 km.", "range is 40 km")).toHaveLength(1);
    expect(quoteSpans("abc", "not there")).toEqual([]);
  });

  it("locates a quote written with a letter and its combining mark apart (и + breve for й)", () => {
    const text = "Дальність бо\u0438\u0306ової частини 40 км.";
    const spans = quoteSpans(text, "бойової частини 40 км");
    expect(spans).toHaveLength(1);
    expect(text.slice(spans[0]!.start, spans[0]!.end)).toBe("бо\u0438\u0306ової частини 40 км");
  });
});
