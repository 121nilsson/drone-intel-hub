import { parseNumber } from "@/entities/normalization/numeric";
import { convert } from "@/entities/normalization/units";
import { LEXICONS, alt, unit, type Lexicon } from "@/shared/lexicons";
import { getRe } from "./regex-cache";

/**
 * Every measured figure of a text, found once: "50-kg", "seven hours", "350 to 500 km/h", "Mach 5".
 * The extractors then only ask which cue a figure belongs to, so a way of writing a number is
 * taught here and nowhere else.
 */
export interface Figure {
  /** Where the figure starts, its span or prefix unit included. */
  start: number;
  /** Where the figure ends. */
  end: number;
  /** Where the text goes on: after a conversion in brackets, "50 km (31 miles)". */
  tail: number;
  /** The figure; of a span, the end it is written with last ("20 to 30 minutes" is 30). */
  value: number;
  /** Canonical unit: "km", "km/h", "kg"... */
  unit: string;
  /** Written as an adjective: "a 50-kg warhead". */
  hyphened: boolean;
  /** The other of two figures that share a unit: "300 и 700 км", for two versions. */
  pair?: Figure;
}

/** Lexicon unit → the canonical unit the claim keeps; normalization converts it. */
const UNITS: Array<[keyof Lexicon["units"], string]> = [
  ["kmh", "km/h"],
  ["mph", "mph"],
  ["mps", "m/s"],
  ["knots", "kn"],
  ["mach", "Mach"],
  ["nmi", "nmi"],
  ["km", "km"],
  ["miles", "mi"],
  ["cm", "cm"],
  ["mm", "mm"],
  ["inch", "in"],
  ["ft", "ft"],
  ["m", "m"],
  ["tonne", "t"],
  ["lb", "lb"],
  ["kg", "kg"],
  ["gram", "g"],
  ["days", "d"],
  ["hours", "h"],
  ["minutes", "min"],
  ["kilowatt", "kW"],
  ["watt", "W"],
  ["liters", "l"],
];

const canonicalOf = new Map<string, string | undefined>();
/** The canonical unit of a unit as written; the first that matches it whole wins. */
function canonicalUnit(word: string): string | undefined {
  const key = word.toLowerCase();
  if (!canonicalOf.has(key))
    canonicalOf.set(key, UNITS.find(([u]) => getRe(`^${unit(u)}$`, "iu").test(word))?.[1]);
  return canonicalOf.get(key);
}

const WORDS = new Map(LEXICONS.flatMap((l) => Object.entries(l.numberWords)));
const THOUSAND = alt((l) => l.money.magnitudes.thousand.filter((w) => w.length > 1));
/** Bounded, so a long run of digits is not tried again from each of its digits. */
const DIGITS = String.raw`(?<![\d.,])(?:(?<![\p{L}\p{N}]|[\p{L}\p{N}][-‐‑])\d{1,3}(?:[ \u00a0\u202f\u2009]\d{3}){1,3}(?!\d)(?:[.,]\d{1,3})?|\d{1,3}(?:[.,]\d{3}){1,3}(?!\d)|\d{1,9}(?:[.,]\d{1,6})?)`;
const NUM = `(?:${DIGITS}|(?<![\\p{L}\\p{N}-])(?:${[...WORDS.keys()].sort((a, b) => b.length - a.length).join("|")}))`;
const GAP = String.raw`[^\S\n]{0,3}`;
const TO = alt((l) => l.spanTo);
/** What a rate is counted by; any other word after a slash is the next item of a spec line. */
const PER = String.raw`(?:h(?:rs?|ours?)?|s(?:ec)?|min|days?|m|km|kg|l|charge|ч(?:ас)?|г(?:од)?|с(?:ек)?|мин|хв|сут(?:ки)?|доб[уа]|м|км|кг|л|tim|dygn)`;
/** A unit ends at a word edge, and is not the start of a rate or an area ("kg/h", "km²"). */
const UNIT_END = String.raw`(?![\p{L}²³]|[23](?![\d\p{L}])|\s?\/\s?${PER}(?!\p{L}))`;
const UNIT = `${alt((l) => UNITS.flatMap(([u]) => l.units[u]))}${UNIT_END}`;

const FIGURE = new RegExp(
  `(?:(?<lo>${NUM})(?:${GAP}-?(?<loUnit>${UNIT}))?${GAP}(?:[-‐‑–—]|(?<to>${TO})(?!\\p{L}))${GAP}(?:${alt((l) => l.upTo)}\\s)?)?` +
    `(?<n>${NUM})(?<k>${GAP}${THOUSAND}(?!\\p{L})\\.?)?(?:${GAP}\\+|-plus)?(?:${GAP}|(?<hy>[-‐‑–]))(?<u>${UNIT})`,
  "giu",
);
/** "Mach 0.9", "Mach 5 to Mach 7": the one unit written before its number. */
const MACH = new RegExp(
  `(?<!\\p{L})mach${GAP}(?:${DIGITS}${GAP}(?:[-–—]|to)${GAP}(?:mach${GAP})?)?(?<n>${DIGITS})(?:\\+|-plus)?(?![\\p{L}\\d])`,
  "giu",
);

const read = (s: string) => parseNumber(s) ?? WORDS.get(s.toLowerCase()) ?? Number.NaN;

const MONEY_BEFORE = /[$€£¥₽₴₹]\s?$/u;
const DESIGNATION_BEFORE = /(?:\p{L}[-‐‑]|\p{Lu})$/u;
const BETWEEN = /(?<!\p{L})(?:between|между|між|mellan)\s+$/iu;
const AND = /^(?:and|и|і|та|й|och)$/iu;
/** What stands between a figure and the same figure in another unit. */
const CONVERSION =
  /^[^\S\n]{0,3}(?:\([^\d()\n]{0,20}|,?\s?(?:or|або|или|eller)\s[^\d\n,.;()]{0,14}|\/\s?)$/iu;

function sameFigure(a: Figure, value: number, inUnit: string): boolean {
  if (a.unit === inUnit) return false;
  const v = convert(value, inUnit, a.unit);
  if (v === undefined) return false;
  const slack = a.unit === "Mach" || inUnit === "Mach" ? 0.2 : 0.07;
  return Math.abs(v - a.value) <= slack * Math.abs(a.value);
}

function scan(raw: string): Figure[] {
  const found: Figure[] = [];
  const add = (start: number, end: number, value: number, word: string, hyphened: boolean) => {
    const before = raw.slice(Math.max(0, start - 3), start);
    // "€50M" is money, "PAC-3 m" and "R500 m" are names.
    if (MONEY_BEFORE.test(before) || DESIGNATION_BEFORE.test(before) || word === "M")
      return undefined;
    const u = canonicalUnit(word);
    if (!u || !Number.isFinite(value)) return undefined;
    const f: Figure = { start, end, tail: end, value, unit: u, hyphened };
    found.push(f);
    return f;
  };
  for (const m of raw.matchAll(FIGURE)) {
    const g = m.groups as Record<string, string | undefined>;
    const end = m.index + m[0].length;
    const value = read(g["n"]!) * (g["k"] ? 1000 : 1);
    const hyphened = g["hy"] !== undefined;
    let start = m.index;
    let low: Figure | undefined;
    if (g["lo"]) {
      const before = raw.slice(Math.max(0, m.index - 12), m.index);
      const ownLow =
        g["loUnit"] !== undefined && canonicalUnit(g["loUnit"]) !== canonicalUnit(g["u"]!);
      const joined = g["to"] && AND.test(g["to"]) ? BETWEEN.test(before) : true;
      // The number of a name ("F-16 - 500 km") is no end of a span.
      if (ownLow || !joined || DESIGNATION_BEFORE.test(before)) {
        const nAt = end - m[0].length + m[0].lastIndexOf(g["n"]!);
        if (g["loUnit"]) {
          const loEnd = m.index + m[0].indexOf(g["loUnit"]) + g["loUnit"].length;
          add(m.index, loEnd, read(g["lo"]), g["loUnit"], false);
        }
        start = nAt;
        const lo = read(g["lo"]);
        // Not a year or a count of something else before the figure: "in 2025 and 300 km".
        if (!ownLow && !joined && value > lo && value <= 10 * lo && !(lo > 1900 && lo < 2100))
          low = add(m.index, m.index + g["lo"].length, lo, g["u"]!, false);
      }
    }
    const high = add(start, end, value, g["u"]!, hyphened);
    if (low && high) {
      low.pair = high;
      high.pair = low;
    }
  }
  for (const m of raw.matchAll(MACH))
    add(m.index, m.index + m[0].length, read(m.groups!["n"]!), "mach", false);
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Figure[] = [];
  for (const f of found) {
    const prev = out[out.length - 1];
    if (prev && f.start < prev.end) continue;
    // "600 km/h (373 mph)" states one figure: the first is kept, the text goes on after both.
    if (
      prev &&
      f.start - prev.tail <= 26 &&
      sameFigure(prev, f.value, f.unit) &&
      CONVERSION.test(raw.slice(prev.tail, f.start))
    ) {
      prev.tail = f.end + (/^[^\S\n]?\)/u.exec(raw.slice(f.end, f.end + 2))?.[0].length ?? 0);
      continue;
    }
    out.push(f);
  }
  return out;
}

let lastText: string | undefined;
let lastFigures: Figure[] = [];

/** The figures of `raw` in order. The last text is remembered: every extractor asks for the same. */
export function figuresOf(raw: string): readonly Figure[] {
  if (raw !== lastText) {
    lastFigures = scan(raw);
    lastText = raw;
  }
  return lastFigures;
}

/** The first figure that starts at or after `at`. */
export function figureAfter(figures: readonly Figure[], at: number): Figure | undefined {
  let lo = 0;
  let hi = figures.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (figures[mid]!.start < at) lo = mid + 1;
    else hi = mid;
  }
  return figures[lo];
}
