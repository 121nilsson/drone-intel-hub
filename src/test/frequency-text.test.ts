import { describe, expect, it } from "vitest";
import { mergeLinks, normalizeExtraction, toRFLink } from "@/entities/normalization/apply";
import {
  misreadPoints,
  statedFrequencies,
  statesBandsAnew,
} from "@/entities/normalization/frequency-text";
import { normalizeRF, parseFrequencies } from "@/entities/normalization/rf";
import type { Extraction, RFLink } from "@/entities/drone/types";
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

  it.each([
    ["the link switches between 2.4 GHz and 5.8 GHz", ["2.4 GHz", "5.8 GHz"]],
    ["hops between 900 MHz and 2.4 GHz", ["900 MHz", "2.4 GHz"]],
    ["selectable between 2.4 GHz and 5.8 GHz", ["2.4 GHz", "5.8 GHz"]],
    ["frequency-hopping between 902 and 928 MHz", ["902–928 MHz"]],
    ["перемикається між 2,4 ГГц та 5,8 ГГц", ["2.4 GHz", "5.8 GHz"]],
  ])("reads two frequencies where something changes between them: %s", (text, expected) => {
    expect(labels(text)).toEqual(expected);
  });

  it.each([
    ["Mavic 3 — 5.8 GHz video", ["5.8 GHz"]],
    ["Autel EVO 2 - 5.8 GHz", ["5.8 GHz"]],
    ["Чуйка 3 — 5,8 ГГц", ["5.8 GHz"]],
    ["Канал 1 – 433 МГц, канал 2 – 868 МГц", ["433 MHz", "868 MHz"]],
    ["Jams Band 1 - 433 MHz, Band 2 - 868 MHz", ["433 MHz", "868 MHz"]],
    ["LTE Band 3 - 1800 MHz", ["1800 MHz"]],
    ["The model 3 - 5.8 GHz video", ["5.8 GHz"]],
    ["Shahed 136 — 868 MHz modem", ["868 MHz"]],
    ["Shahed 136, 868 MHz modem", ["868 MHz"]],
    ["Leleka 100, 900 MHz", ["900 MHz"]],
    ["costs $500, 900 MHz", ["900 MHz"]],
  ])("does not take the number of a name or a count for a frequency: %s", (text, expected) => {
    expect(labels(text)).toEqual(expected);
  });

  it.each([
    ["Covers 400 - 1020 MHz", ["400–1020 MHz"]],
    ["Частоти 400 – 1020 МГц", ["400–1020 MHz"]],
    ["S-band 2 - 4 GHz", ["2–4 GHz"]],
    ["Bukovel 400-1020 MHz", ["400–1020 MHz"]],
    ["Bukovel 400 - 1020 MHz", ["400–1020 MHz"]],
    ["РЕБ 400 – 1020 МГц", ["400–1020 MHz"]],
    ["SDR 70 - 6000 MHz", ["70–6000 MHz"]],
    ["Radar 8 - 12 GHz", ["8–12 GHz"]],
    ["каналы 5650 – 5925 МГц", ["5650–5925 MHz"]],
    ["Bukovel 433, 868 MHz", ["433 MHz", "868 MHz"]],
    ["Video 1.2, 5.8 GHz", ["1.2 GHz", "5.8 GHz"]],
    ["TBS Crossfire 868/915 MHz", ["868 MHz", "915 MHz"]],
  ])("still reads a frequency after a word with a capital: %s", (text, expected) => {
    expect(labels(text)).toEqual(expected);
  });

  it.each([
    ["2.4,5.8 GHz", ["2.4 GHz", "5.8 GHz"]],
    ["1.2,2.4,5.8 GHz", ["1.2 GHz", "2.4 GHz", "5.8 GHz"]],
    ["433,868,915 MHz", ["433 MHz", "868 MHz", "915 MHz"]],
    ["in 800, 1900, 2100 MHz", ["800 MHz", "1900 MHz", "2100 MHz"]],
  ])("reads a list with no spaces, or with a figure like a year: %s", (text, expected) => {
    expect(labels(text)).toEqual(expected);
  });

  it("leaves out a width of spectrum", () => {
    expect(labels("FCC Opens 50 MHz of Cellular Spectrum")).toEqual([]);
    expect(labels("up to 14 megahertz (MHz) of spectrum in the 800 MHz band")).toEqual(["800 MHz"]);
    expect(labels("an instantaneous bandwidth of 3 GHz")).toEqual([]);
    expect(labels("works at 5.8 GHz of the RF spectrum")).toEqual(["5.8 GHz"]);
    expect(labels("uses 5.8 GHz of the RF spectrum")).toEqual(["5.8 GHz"]);
  });

  it("reads its own label, and a stored one with underscores, back to the same range", () => {
    for (const text of ["5 MHz-6 GHz", "14,0–14,5 ГГц", "2 900 МГц", "10,900 MHz"]) {
      const [first] = statedFrequencies(text);
      expect(parseFrequencies(first!.label)).toEqual([first!.range]);
    }
    expect(parseFrequencies("200_MHz_to_6_GHz")).toEqual([[200, 6000]]);
  });

  // A post is a stranger's text of up to 50,000 characters.
  it.each([
    ["figures", "5,2 1 2 3 та і 400-1020, "],
    ["line breaks", "\n"],
    ["non-breaking spaces", "\u00a0"],
    ["grouped figures", "\u00a0111"],
    ["figures grouped by spaces", " 111"],
    ["digits", "1"],
    ["short lists", "1.1,"],
    ["frequencies with an open bracket", "5 GHz ("],
    ["frequencies", "5 GHz "],
  ])("stays fast on a long run of %s", (_, unit) => {
    const text = `1${unit.repeat(50_000 / unit.length)}x hz`;
    const start = performance.now();
    statedFrequencies(text);
    statesBandsAnew(text);
    expect(performance.now() - start).toBeLessThan(1_000);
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

describe("the points the first reader took and the text does not state", () => {
  it.each([
    ["the 5 MHz-6 GHz spectrum", [5, 6000]],
    ["operates in the Ku-band between 15.4 GHz and 16.6 GHz", [15_400, 16_600]],
    ["on 915-950 MHz", [950]],
    ["FCC Opens 50 MHz of Cellular Spectrum", [50]],
    ["uses 1,800 MHz of bandwidth", [1800]],
  ])("are the ends of a span and a width: %s", (text, expected) => {
    expect([...misreadPoints(text)]).toEqual(expected);
  });

  it.each([
    ["the 5.8-6 GHz band, with video on 6 GHz"],
    ["Jams Band 1 - 433 MHz, Band 2 - 868 MHz"],
    ["The model 3 - 5.8 GHz video"],
    ["Orlan 10 of mode seven 9 - 5.8 GHz"],
    ["coexistence between 2.4 GHz and 5 GHz"],
    ["a gap between 2.4 GHz and 5.8 GHz"],
    ["2.4 GHz of unlicensed spectrum"],
    ["a 900 MHz bandwidth radio"],
  ])("are none where the wording leaves a doubt: %s", (text) => {
    expect([...misreadPoints(text)]).toEqual([]);
  });
});

describe("bands joining the ones an entry has", () => {
  const stored = (...bands: string[]): RFLink[] => bands.map((b) => toRFLink(normalizeRF(b)));
  const joined = (have: RFLink[], ...bands: string[]) =>
    mergeLinks(have, stored(...bands)).map((l) => l.band);

  it("take nothing away, so that an undo gives the entry back", () => {
    expect(joined(stored("2.4 GHz", "5.8 GHz"), "2.4–5.8 GHz")).toEqual([
      "2.4 GHz",
      "5.8 GHz",
      "2.4–5.8 GHz",
    ]);
  });

  it.each([
    [["2 to 6 GHz"], "6 to 18 GHz"],
    [["400–500 MHz"], "450–900 MHz"],
    [["2400–2500 MHz"], "200 MHz–6 GHz"],
    [["2.4 GHz"], "200 MHz–6 GHz"],
  ])("keep a span that %j does not hold: %s", (have, band) => {
    expect(joined(stored(...have), band)).toEqual([...have, band]);
  });

  it("fold a figure the entry has: inside a span, or in another spelling without its range", () => {
    expect(joined(stored("200–8800 MHz"), "200–6000 MHz", "2.4 GHz")).toEqual(["200–8800 MHz"]);
    const unread = stored("200–8800 МГц").map(({ freqMHz: _, ieeeBands: __, ...l }) => l);
    expect(joined(unread, "200–8800 MHz")).toEqual(["200–8800 МГц"]);
    // The range is filled in from a report of the same range, never from a figure inside it.
    expect(mergeLinks(unread, stored("2.4 GHz"))).toEqual(unread);
    expect(mergeLinks(unread, stored("200–8800 MHz"))[0]!.freqMHz).toEqual([200, 8800]);
  });
});

describe("the bands of one report", () => {
  const read = (...rfBands: string[]) =>
    normalizeExtraction({ rfBands, specs: [] } as unknown as Extraction).extraction.rf!.map(
      (l) => l.raw,
    );

  it("leave out the two ends of a span it gives, which a model reads as two frequencies", () => {
    expect(read("15.4–16.6 GHz", "15.4 GHz", "16.6 GHz", "Ku-band")).toEqual([
      "15.4–16.6 GHz",
      "Ku-band",
    ]);
    expect(read("5 MHz–6 GHz", "6 GHz")).toEqual(["5 MHz–6 GHz", "6 GHz"]);
    expect(read("2.4 GHz", "5.8 GHz")).toEqual(["2.4 GHz", "5.8 GHz"]);
  });
});
