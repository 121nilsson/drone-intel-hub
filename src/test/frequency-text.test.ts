import { describe, expect, it } from "vitest";
import { mergeLinks, toRFLink } from "@/entities/normalization/apply";
import { statedFrequencies, statesBandsAnew } from "@/entities/normalization/frequency-text";
import { normalizeRF, parseFrequencies } from "@/entities/normalization/rf";
import type { RFLink } from "@/entities/drone/types";
import { extractRfBands } from "@/shared/infra/heuristics";

const labels = (text: string) => statedFrequencies(text).map((f) => f.label);

describe("the frequencies a text states", () => {
  // Each wording is from a post in the archive.
  it.each([
    ["a spectrum analyzer operating in the 5 MHz-6 GHz spectrum", ["5 MHz–6 GHz"]],
    ["operates in the Ku-band between 15.4 GHz and 16.6 GHz", ["15.4–16.6 GHz"]],
    ["in the C-band, specifically between 5.25 and 5.925 GHz", ["5.25–5.925 GHz"]],
    ["The H band (6GHz to 8GHz) radar", ["6–8 GHz"]],
    ["on frequencies between 540 megahertz and 6 gigahertz", ["540 MHz–6 GHz"]],
    ["Рабочий диапазон — 200–8800 МГц.", ["200–8800 MHz"]],
    ["антеною XF — від 200 МГц до 6 ГГц", ["200 MHz–6 GHz"]],
    ["на діапазон 14,0–14,5 ГГц", ["14.0–14.5 GHz"]],
    ["2.400-2.4835 GHz5.725-5.850 GHz", ["2.400–2.4835 GHz", "5.725–5.850 GHz"]],
  ])("reads a span as one figure: %s", (text, expected) => {
    expect(labels(text)).toEqual(expected);
  });

  it.each([
    [
      "диапазоны – 400-1020, 2100-2800 и 5680-5900 МГц",
      ["400–1020 MHz", "2100–2800 MHz", "5680–5900 MHz"],
    ],
    ["виявлення: 2,4; 5,2 та 5,8 ГГц", ["2.4 GHz", "5.2 GHz", "5.8 GHz"]],
    ["на частотах 1,2, 3,3, 5,8 та 8,5 ГГц", ["1.2 GHz", "3.3 GHz", "5.8 GHz", "8.5 GHz"]],
    ["Remote ID on both 2.4 and 5 GHz", ["2.4 GHz", "5 GHz"]],
    ["433, 868 and 915 MHz", ["433 MHz", "868 MHz", "915 MHz"]],
  ])("gives a list the unit after its last figure: %s", (text, expected) => {
    expect(labels(text)).toEqual(expected);
  });

  it.each([
    ["both 2.4 GHz and 5.8 GHz", ["2.4 GHz", "5.8 GHz"]],
    ["In 2026, 800 MHz was opened", ["800 MHz"]],
    ["It weighs 540, 2.4 GHz", ["2.4 GHz"]],
    ["in 2026 - 5 GHz", ["5 GHz"]],
    ["the DP-300 - 433 MHz model", ["433 MHz"]],
    ["Gen 2 900 MHz", ["900 MHz"]],
    ["Діапазон 2 900 МГц", ["2900 MHz"]],
    ["ExpressLRS at 80 km/h", []],
  ])("does not make a span or a list of what is none: %s", (text, expected) => {
    expect(labels(text)).toEqual(expected);
  });

  it("leaves out a width of spectrum", () => {
    expect(labels("FCC Opens 50 MHz of Cellular Spectrum")).toEqual([]);
    expect(labels("up to 14 megahertz (MHz) of spectrum in the 800 MHz band")).toEqual(["800 MHz"]);
    expect(labels("an instantaneous bandwidth of 3 GHz")).toEqual([]);
  });

  it("reads its own label, and a stored one with underscores, back to the same range", () => {
    for (const text of ["5 MHz-6 GHz", "14,0–14,5 ГГц", "2 900 МГц", "10,900 MHz"]) {
      const [first] = statedFrequencies(text);
      expect(parseFrequencies(first!.label)).toEqual([first!.range]);
    }
    expect(parseFrequencies("200_MHz_to_6_GHz")).toEqual([[200, 6000]]);
  });

  it("stays fast on a long text of figures", () => {
    const start = performance.now();
    statedFrequencies("5,2 1 2 3 та і 400-1020, ".repeat(20_000));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe("the bands of a post", () => {
  it("are labels in one spelling, each once, with a CRPA mention", () => {
    expect(extractRfBands("200–8800 МГц, i.e. 200-8800 MHz, with a CRPA")).toEqual([
      "200–8800 MHz",
      "CRPA",
    ]);
  });
});

describe("which posts the reader reads otherwise than its first version", () => {
  it("is those with a span, a Cyrillic unit or a list, not one with a plain figure", () => {
    expect(statesBandsAnew("the 5 MHz-6 GHz spectrum")).toBe(true);
    expect(statesBandsAnew("5,8 ГГц")).toBe(true);
    expect(statesBandsAnew("2.4 and 5 GHz")).toBe(true);
    expect(statesBandsAnew("a 2.4GHz modem and a 5.8 GHz one")).toBe(false);
    expect(statesBandsAnew("no figure at all")).toBe(false);
  });
});

describe("a span joining the bands an entry has", () => {
  const stored = (...bands: string[]): RFLink[] => bands.map((b) => toRFLink(normalizeRF(b)));
  const joined = (have: RFLink[], ...bands: string[]) =>
    mergeLinks(have, stored(...bands)).map((l) => l.band);

  it("takes the place of its own two ends, which the first reader stored", () => {
    expect(joined(stored("5 MHZ", "6 GHZ", "5 MHz", "6 GHz"), "5 MHz–6 GHz")).toEqual([
      "5 MHz–6 GHz",
    ]);
  });

  it("is not lost to a single frequency inside it, and leaves that one", () => {
    expect(joined(stored("2.4 GHz"), "200 MHz–6 GHz")).toEqual(["2.4 GHz", "200 MHz–6 GHz"]);
    expect(joined(stored("6 GHz"), "5 MHz–6 GHz")).toEqual(["6 GHz", "5 MHz–6 GHz"]);
  });

  it("leaves the ends when they are another kind of link", () => {
    const own = stored("5 MHz", "6 GHz").map((l) => ({ ...l, role: "video" as const }));
    expect(joined(own, "5 MHz–6 GHz")).toEqual(["5 MHz", "6 GHz", "5 MHz–6 GHz"]);
  });

  it("still joins a span that overlaps the one stored", () => {
    expect(joined(stored("200–8800 MHz"), "200–6000 MHz")).toEqual(["200–8800 MHz"]);
  });
});
