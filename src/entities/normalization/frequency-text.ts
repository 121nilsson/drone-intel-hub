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
// Every repeat over spaces is bounded: the text is a stranger's, and up to 50,000 characters long.
const NUM = String.raw`(?:\d{1,3}(?:[\u00a0\u202f\u2009]\d{3}){1,3}|\d{1,3}(?: \d{3}){1,3}(?=[^\p{L}]{0,40}[кмгКМГ][гГ]ц)|\d+(?:[.,]\d+)?)(?!\d)`;
const UNIT = String.raw`(?:[kmg]hz|(?:kilo|mega|giga)hertz|[кмг]гц|(?:кило|кіло|мега|гига|гіга)герц\p{L}{0,2})(?!\p{L})`;
/** Not inside a longer number or a word; "2.4835 GHz5.725" is two figures run together. */
const START = String.raw`(?:(?<=hz|гц)|(?<![\p{L}\d]|\d[.,]))`;
const DASH = String.raw`\s*[-‐‑‒–—−]\s*`;
const BETWEEN = String.raw`(?<=(?:between|між|между)\s+)`;

const SPAN = new RegExp(
  // A model number before the dash is not the low end: "DP-300 - 433 MHz".
  `(?:${BETWEEN}(?<from>${NUM})\\s*(?<fromUnit>${UNIT})?\\s*(?:and|та|і|й|и)\\s+|${START}(?<!\\p{L}-)(?<low>${NUM})\\s*(?<lowUnit>${UNIT})?(?<join>${DASH}|\\s*(?:to|through|до|по)\\s+))(?<high>${NUM})\\s*(?<unit>${UNIT})`,
  "giu",
);
type SpanPart = "from" | "fromUnit" | "low" | "lowUnit" | "join" | "high" | "unit";
const SINGLE = new RegExp(`${START}(${NUM})\\s*(${UNIT})`, "giu");
/** A figure of a list whose unit stands after its last one: "400-1020, 2100-2800 и 5680-5900 МГц". */
const LISTED = new RegExp(
  `${START}(?<!\\p{L}-)(${NUM})(?:${DASH}(${NUM}))?\\s*(,\\s+|;\\s*|\\/\\s*|,?\\s*(?:and|or|та|і|й|и|або|или)\\s+)$`,
  "iu",
);
/** A width of spectrum is not a place in it: "50 MHz of cellular spectrum", "a bandwidth of 3 GHz". */
const WIDTH_AFTER =
  /^\s*(?:\([^)]*\)\s*)?(?:of\s+(?:[^\s.;]+\s+){0,4}(?:spectrum|bandwidth)|(?:channel\s+)?bandwidth)/iu;
const WIDTH_BEFORE = /(?:bandwidth|полос[аы]\s+пропускания|смуг[аи]\s+пропускання)\s+(?:of\s+)?$/iu;
/** "at 5.8 GHz of the RF spectrum" is a place in it after all. */
const PLACED = /(?:^|\s)(?:at|on|near|around|us(?:es|ing))\s+(?:the\s+)?$/iu;
/** Wordings that leave no doubt that a width is meant: "unlocks 50 MHz of", "1,800 MHz of bandwidth". */
const WIDENS = /(?:^|\s)(?:open\p{L}*|unlock\p{L}*|up to|additional|another|total of)\s+$/iu;
const OF_BANDWIDTH = /^\s*(?:\([^)]*\)\s*)?of\s+(?:[^\s.;]+\s+){0,2}bandwidth/iu;

/** "switches between 2.4 GHz and 5.8 GHz" is two frequencies, with nothing used between them. */
const SWITCHES =
  /(?:switch|toggl|alternat|choos|choice|select|split|coexist|перемика|переключ|виб[іо]р|выб[ио]р)\p{L}*[^.;!?\n]{0,25}$/iu;
/** So is a hop, but one inside a band is a span: "hopping between 902 and 928 MHz". */
const HOPS = /(?:hop|jump|chang|перестриб|перескак)\p{L}*[^.;!?\n]{0,25}$/iu;
const HOP_WITHIN_BAND = 1.5;
/** What makes "between A and B" a span beyond doubt. */
const RANGES =
  /(?:operat|work|rang|band|frequenc|tun|cover|частот|д[іи]апазон|працю|работа)\p{L}*[^.;!?\n]{0,25}$/iu;

/** Signs and names whose figure is never a frequency: "$500, 900 MHz", "Shahed 136 — 868 MHz". */
const NEVER = /(?:[$€£₴₽№#]\s?|(?<!\p{L})(?:shahed|geran|шахед\p{L}{0,2}|герань?)[ -])$/iu;
/** Words that count what follows them, up to two digits: "канал 1 – 433 МГц", "mode 2 - 5.8 GHz". */
const COUNTED =
  /(?<!\p{L})(?:channel|ch|no|mode|model|module|mark|mk|gen|version|ver|канал|режим|модел|модул|верс[іи])\p{L}{0,3}\.?\s$/iu;
/** And a band's own number, before a figure in MHz: "Band 3 - 1800 MHz". */
const BAND_NUMBER = /(?<!\p{L})(?:band|д[іи]апазон)\s$/iu;
const LAST_WORD = /(?<![\p{L}\d])(\p{Lu}[\p{L}\d'’-]*)[ \u00a0]$/u;
/** Words that begin with a capital at the start of a sentence, or always, and do stand before a frequency. */
const BEFORE_FREQUENCY = new RegExp(
  [
    String.raw`^(?:at|in|on|of|the|for|with|and|or|to|from|both|rf|[vus]hf|ism|gnss|gps|elrs|expresslrs|lora|crossfire|wi-?fi|sdr|ew|reb|реб|рэб|рлс|в|у|на|з|с|із|від|от|до|для|по|і|й|и|та)$`,
    String.raw`^(?:freq|band|rang|spectr|cover|operat|work|jam|suppress|detect|receiv|transmit|tun|scan|monitor|us(?:es|ing)|support|radar|antenn|video|control|telemetr|drone|analy[sz])`,
    String.raw`^(?:частот|д[іи]апазон|смуг|полос|працю|работ|рабоч|робоч|покри|покры|охопл|охват|глуш|подав|приду|виявл|обнаруж|перекр|детектор|анал[іи]затор|антен|радар|в[іи]део|при[йе]м|дрон)`,
    String.raw`-(?:band|д[іи]апазон)$`,
  ].join("|"),
  "iu",
);
/** Frequencies so common that they are one whatever name stands before them: "Bukovel 433, 868 MHz". */
const COMMON: Partial<Record<Unit, RegExp>> = {
  MHz: /^(?:433|868|915)$/,
  GHz: /^(?:1[.,]2|2[.,]4|3[.,]3|5[.,]8)$/,
};

/** Whether the last word is a name that a figure after it may belong to: "Mavic 3 — 5.8 GHz". */
function named(before: string): boolean {
  const word = LAST_WORD.exec(before)?.[1];
  return !!word && !BEFORE_FREQUENCY.test(word);
}

/**
 * Whether the figure before a dash belongs to the words before it and is no low end. A name's number
 * is told only where the dash stands apart, and only up to two digits: "Bukovel 400 - 1020 MHz".
 */
function numbersName(low: string, before: string, spaced: boolean, high: number, unit: Unit) {
  if (NEVER.test(before)) return true;
  if (!/^\d{1,2}$/.test(low)) return false;
  if (unit === "MHz" && low.length === 1 && (high < 1_000 || BAND_NUMBER.test(before))) return true;
  return COUNTED.test(before) || (spaced && named(before));
}

/**
 * The text as the patterns expect it: single spaces, and a semicolon in a list whose commas have no
 * space after them, where they cannot be decimal ("2.4,5.8 GHz", "433,868,915 MHz").
 */
const prepared = (raw: string) =>
  raw
    .replace(/_/g, " ")
    .replace(/(\s)\s+/g, (run) => (run.includes("\n") ? "\n" : " "))
    .replace(/(?<!\d)(\d{1,5}\.\d{1,5}),(?=\d{1,5}\.\d)/g, "$1;")
    .replace(/(?<![\d.,])\d{3}(?:,\d{3}){2,8}(?=\s?(?:mhz|мгц))/giu, (list) =>
      list.replaceAll(",", ";"),
    );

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
 * digits in MHz. A year only after another figure of the list: "800, 1900, 2100 MHz", not "In 2026,
 * 800 MHz".
 */
function listed(raw: string, unit: Unit, before: string): boolean {
  if (NEVER.test(before)) return false;
  if (COMMON[unit]?.test(raw)) return true;
  if (named(before)) return false;
  if (unit === "GHz") return /^\d{1,2}[.,]\d+$/.test(raw);
  if (unit !== "MHz" || !/^\d{3,5}$/.test(raw)) return false;
  if (!YEAR.test(raw)) return true;
  const previous = LISTED.exec(before)?.[1];
  return !!previous && /^\d{3,5}$/.test(previous) && !YEAR.test(previous);
}
const YEAR = /^(?:19|20)\d\d$/;

interface Found extends StatedFrequency {
  at: number;
  end: number;
  unit: Unit;
}

/**
 * What the text states, and the single figures it plainly does not: the two ends of a span and a
 * width of spectrum, in MHz, where the wording leaves no doubt.
 */
function read(raw: string): { found: Found[]; notStated: number[] } {
  const text = prepared(raw);
  const before = (at: number, chars = 60) => text.slice(Math.max(0, at - chars), at);
  const found: Found[] = [];
  const notStated: number[] = [];
  const taken = (at: number) => found.some((f) => at >= f.at && at < f.end);

  for (const m of text.matchAll(SPAN)) {
    const g = m.groups as Partial<Record<SpanPart, string>>;
    const lead = before(m.index);
    const unit = unitOf(g.unit!);
    const own = g.fromUnit ?? g.lowUnit;
    const s = span((g.from ?? g.low)!, own ? unitOf(own) : unit, g.high!, unit);
    // The figures of a rejected span are read one by one below.
    if (!s) continue;
    const wide = s.range[1] > s.range[0] * HOP_WITHIN_BAND;
    if (g.from && (SWITCHES.test(lead) || (wide && HOPS.test(lead)))) continue;
    const spaced = !!g.join && /\s/.test(g.join) && /[-‐‑‒–—−]/.test(g.join);
    if (g.low && !g.lowUnit && numbersName(g.low, lead, spaced, s.range[1], unit)) continue;
    found.push({ ...s, at: m.index, end: m.index + m[0].length, unit });
    const plain = g.from ? RANGES.test(lead) : !!g.lowUnit || !spaced || !/^\d{1,2}$/.test(g.low!);
    if (plain) notStated.push(...s.range);
  }
  for (const m of text.matchAll(SINGLE)) {
    if (taken(m.index)) continue;
    const end = m.index + m[0].length;
    const lead = before(m.index);
    const after = text.slice(end, end + 120);
    const unit = unitOf(m[2]!);
    const s = single(m[1]!, unit);
    if (!s) continue;
    const width =
      WIDTH_BEFORE.test(lead) ||
      OF_BANDWIDTH.test(after) ||
      (WIDTH_AFTER.test(after) && !PLACED.test(lead) && !COMMON[unit]?.test(m[1]!));
    if (!width) found.push({ ...s, at: m.index, end, unit });
    else if (WIDTH_BEFORE.test(lead) || WIDENS.test(lead) || OF_BANDWIDTH.test(after))
      notStated.push(s.range[0]);
  }
  for (const last of [...found]) {
    for (let at = last.at; ;) {
      const from = Math.max(0, at - 40);
      const m = LISTED.exec(text.slice(from, at));
      if (!m || taken(from + m.index)) break;
      const s = m[2]
        ? span(m[1]!, last.unit, m[2], last.unit)
        : // A slash joins alternatives whatever stands before them: "Crossfire 868/915 MHz".
          listed(m[1]!, last.unit, m[3]!.startsWith("/") ? "" : before(from + m.index))
          ? single(m[1]!, last.unit)
          : undefined;
      if (!s) break;
      const start = from + m.index;
      found.push({ ...s, at: start, end: at, unit: last.unit });
      at = start;
    }
  }
  return { found: found.sort((a, b) => a.at - b.at), notStated };
}

/**
 * Every frequency the text states, in the order it states them. A span is one figure and not its
 * two ends: "5 MHz-6 GHz" read as 5 MHz and 6 GHz said that an analyser hears two frequencies.
 */
export function statedFrequencies(raw: string): StatedFrequency[] {
  return read(raw).found.map(({ range, label }) => ({ range, label }));
}

/** What the first version read: every "<figure> MHz" or "<figure> GHz", one at a time. */
const FIRST_READER = /(?<!\d)(\d+(?:[.,]\d+)?)\s{0,8}(mhz|ghz)/gi;
const firstRead = (text: string) =>
  [...text.matchAll(FIRST_READER)].flatMap((m) => single(m[1]!, unitOf(m[2]!)) ?? []);

/** Whether this reader reads the text's frequencies otherwise than its first version did. */
export function statesBandsAnew(text: string): boolean {
  // Asked of every post on every sync, and few of them name a unit of frequency at all.
  if (!/hz|hertz|гц|герц/i.test(text)) return false;
  const now = new Set(statedFrequencies(text).map((f) => f.label));
  const before = new Set(firstRead(text).map((f) => f.label));
  return now.size !== before.size || [...now].some((label) => !before.has(label));
}

/**
 * The single frequencies, in MHz, that the first version took from the text and that the text plainly
 * does not state: an end of a span, a width of spectrum. One this reader only fails to find is not
 * among them, since bands are taken off an entry by this list.
 */
export function misreadPoints(text: string): Set<number> {
  const { found, notStated } = read(text);
  const taken = new Set(firstRead(text).map((f) => f.range[0]));
  const stated = new Set(found.filter((f) => f.range[0] === f.range[1]).map((f) => f.range[0]));
  return new Set(notStated.filter((mhz) => taken.has(mhz) && !stated.has(mhz)));
}
