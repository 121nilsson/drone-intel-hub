import { parseNumber } from "./numeric";

/** One frequency, or one span of them, as a text states it. */
export interface StatedFrequency {
  /** In MHz, low to high; both ends are the same for a single frequency. */
  range: [number, number];
  /** The figures as written, with one spelling of the dash and the unit: "15.4–16.6 GHz". */
  label: string;
}

/**
 * The version of this reader, stamped on every post it read (`RawDispatch.bandsReader`). Raise it
 * when it reads something it did not, and the posts that state such a figure are read again
 * (requeueForBands). 2: spans, Cyrillic units and lists that share one unit.
 */
export const BANDS_READER = 2;

// A space groups thousands for sure only when it is a non-breaking one, or before a Cyrillic unit:
// "2 900 МГц", but "Gen 2 900 MHz".
const NUM = String.raw`(?:\d{1,3}(?:[\u00a0\u202f\u2009]\d{3})+|\d{1,3}(?: \d{3})+(?=[^\p{L}]*[кмгКМГ][гГ]ц)|\d+(?:[.,]\d+)?)(?!\d)`;
const UNIT = String.raw`(?:[kmg]hz|(?:kilo|mega|giga)hertz|[кмг]гц|(?:кило|кіло|мега|гига|гіга)герц\p{L}{0,2})(?!\p{L})`;
/** Not inside a longer number or a word; "2.4835 GHz5.725" is two figures run together. */
const START = String.raw`(?:(?<=hz|гц)|(?<![\p{L}\d]|\d[.,]))`;
const DASH = String.raw`\s*[-‐‑‒–—−]\s*`;
const BETWEEN = String.raw`(?<=(?:between|між|между)\s+)`;

const SPAN = new RegExp(
  // A model number before the dash is not the low end: "DP-300 - 433 MHz".
  `(?:${BETWEEN}(${NUM})\\s*(${UNIT})?\\s*(?:and|та|і|й|и)\\s+|${START}(?<!\\p{L}-)(${NUM})\\s*(${UNIT})?(?:${DASH}|\\s*(?:to|through|до|по)\\s+))(${NUM})\\s*(${UNIT})`,
  "giu",
);
const SINGLE = new RegExp(`${START}(${NUM})\\s*(${UNIT})`, "giu");
/** A figure of a list whose unit stands after its last one: "400-1020, 2100-2800 и 5680-5900 МГц". */
const LISTED = new RegExp(
  `${START}(?<!\\p{L}-)(${NUM})(?:${DASH}(${NUM}))?\\s*(?:,\\s+|;\\s*|\\/\\s*|,?\\s*(?:and|or|та|і|й|и|або|или)\\s+)$`,
  "iu",
);
/** A width of spectrum is not a place in it: "50 MHz of cellular spectrum", "a bandwidth of 3 GHz". */
const WIDTH_AFTER =
  /^\s*(?:\([^)]*\)\s*)?(?:of\s+(?:[^\s.;]+\s+){0,4}(?:spectrum|bandwidth)|(?:channel\s+)?bandwidth)/iu;
const WIDTH_BEFORE = /(?:bandwidth|полос[аы]\s+пропускания|смуг[аи]\s+пропускання)\s+(?:of\s+)?$/iu;

type Unit = "kHz" | "MHz" | "GHz";
const IN_MHZ: Record<Unit, number> = { kHz: 1e-3, MHz: 1, GHz: 1e3 };

function unitOf(raw: string): Unit {
  const first = raw[0]!.toLowerCase();
  // "гіга"/"гига"/"ггц" is giga; "кіло"/"кгц" kilo; the rest is mega.
  return first === "g" || first === "г" ? "GHz" : first === "k" || first === "к" ? "kHz" : "MHz";
}

/** In GHz `5.725` and `5,725` are decimals, never a number grouped by thousands. */
function figure(raw: string, unit: Unit): { n: number; text: string } | undefined {
  const decimal = unit === "GHz" && /^\d+[.,]\d+$/.test(raw);
  // Without the space that groups it: "2 900 MHz" would be read back as 900 MHz.
  const text = decimal ? raw.replace(",", ".") : raw.replace(/\s/g, "");
  const n = decimal ? Number(text) : parseNumber(raw);
  return n === undefined || !Number.isFinite(n) ? undefined : { n, text };
}

/** Rounded to the hertz: 2.4835 × 1000 is 2483.4999999999995. */
const inMHz = (n: number, unit: Unit) => Math.round(n * IN_MHZ[unit] * 1e6) / 1e6;

function single(raw: string, unit: Unit): StatedFrequency | undefined {
  const f = figure(raw, unit);
  if (!f) return undefined;
  const mhz = inMHz(f.n, unit);
  return { range: [mhz, mhz], label: `${f.text} ${unit}` };
}

/** Undefined when the first figure is above the second: "in 2026 - 5 GHz" is no span. */
function span(a: string, aUnit: Unit, b: string, bUnit: Unit): StatedFrequency | undefined {
  const lo = figure(a, aUnit);
  const hi = figure(b, bUnit);
  if (!lo || !hi) return undefined;
  const range: [number, number] = [inMHz(lo.n, aUnit), inMHz(hi.n, bUnit)];
  if (range[0] >= range[1]) return undefined;
  const from = aUnit === bUnit ? lo.text : `${lo.text} ${aUnit}`;
  return { range, label: `${from}–${hi.text} ${bUnit}` };
}

/**
 * Whether a lone figure without a unit of its own is one of the list. A year, a count or a weight
 * may stand before a comma too, so it must look like a frequency: a decimal in GHz, at least three
 * digits and no year in MHz.
 */
const listed = (raw: string, unit: Unit) =>
  unit === "GHz"
    ? /^\d{1,2}[.,]\d+$/.test(raw)
    : unit === "MHz" && /^\d{3,5}$/.test(raw) && !/^(?:19|20)\d\d$/.test(raw);

/**
 * Every frequency the text states, in the order it states them. A span is one figure and not its
 * two ends: "5 MHz-6 GHz" read as 5 MHz and 6 GHz said that an analyser hears two frequencies.
 */
export function statedFrequencies(raw: string): StatedFrequency[] {
  // The same length, so that a place in one is a place in the other.
  const text = raw.replace(/_/g, " ");
  const found: Array<StatedFrequency & { at: number; end: number; unit: Unit }> = [];
  const taken = (at: number) => found.some((f) => at >= f.at && at < f.end);

  for (const m of text.matchAll(SPAN)) {
    const unit = unitOf(m[6]!);
    const own = m[2] ?? m[4];
    const s = span((m[1] ?? m[3])!, own ? unitOf(own) : unit, m[5]!, unit);
    if (s) found.push({ ...s, at: m.index, end: m.index + m[0].length, unit });
  }
  for (const m of text.matchAll(SINGLE)) {
    if (taken(m.index)) continue;
    const end = m.index + m[0].length;
    if (WIDTH_AFTER.test(text.slice(end)) || WIDTH_BEFORE.test(text.slice(0, m.index))) continue;
    const unit = unitOf(m[2]!);
    const s = single(m[1]!, unit);
    if (s) found.push({ ...s, at: m.index, end, unit });
  }
  for (const last of [...found]) {
    for (let at = last.at; ;) {
      const from = Math.max(0, at - 40);
      const m = LISTED.exec(text.slice(from, at));
      if (!m || taken(from + m.index)) break;
      const s = m[2]
        ? span(m[1]!, last.unit, m[2], last.unit)
        : listed(m[1]!, last.unit)
          ? single(m[1]!, last.unit)
          : undefined;
      if (!s) break;
      const start = from + m.index;
      found.push({ ...s, at: start, end: at, unit: last.unit });
      at = start;
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ range, label }) => ({ range, label }));
}

/** What the first version read: every "<figure> MHz" or "<figure> GHz", one at a time. */
const FIRST_READER = /(\d+(?:[.,]\d+)?)\s*(mhz|ghz)/gi;

/** Whether this reader reads the text's frequencies otherwise than its first version did. */
export function statesBandsAnew(text: string): boolean {
  // Asked of every post on every sync, and few of them name a unit of frequency at all.
  if (!/hz|hertz|гц|герц/i.test(text)) return false;
  const now = new Set(statedFrequencies(text).map((f) => f.label));
  const before = new Set(
    [...text.matchAll(FIRST_READER)].map((m) => single(m[1]!, unitOf(m[2]!))?.label),
  );
  return now.size !== before.size || [...now].some((label) => !before.has(label));
}
