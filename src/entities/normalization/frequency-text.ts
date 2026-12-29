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
const PLACED = /(?:^|\s)(?:at|on|near|around)\s+(?:the\s+)?$/iu;

/** "switches between 2.4 GHz and 5.8 GHz" is two frequencies, with nothing used between them. */
const SWITCHES =
  /(?:switch|hop|toggl|alternat|jump|chang|choos|choice|перемика|переключ|перестриб|перескак|виб[іо]р|выб[ио]р)\p{L}*[^.;!?\n]{0,40}$/iu;

/** A word with a figure after it that is no frequency's: "канал 1 – 433 МГц", "$500, 900 MHz". */
const COUNTED = /(?:[$€£₴₽№#]\s?|(?<!\p{L})(?:channel|ch|канал|no)\p{L}{0,3}\.?\s)$/iu;
const LAST_WORD = /(?<![\p{L}\d])(\p{Lu}[\p{L}\d'’-]*)[ \u00a0]$/u;
/** Words that begin with a capital at the start of a sentence, or always, and do stand before a frequency. */
const BEFORE_FREQUENCY = new RegExp(
  [
    String.raw`^(?:at|in|on|of|the|for|with|and|or|to|from|both|rf|[vus]hf|ism|gnss|gps|elrs|expresslrs|lora|crossfire|wi-?fi|в|у|на|з|с|із|від|от|до|для|по|і|й|и|та)$`,
    String.raw`^(?:freq|band|rang|spectr|cover|operat|work|jam|suppress|detect|receiv|transmit|tun|scan|monitor|us(?:es|ing)|support)`,
    String.raw`^(?:частот|д[іи]апазон|смуг|полос|працю|работ|рабоч|робоч|покри|покры|охопл|охват|глуш|подав|приду|виявл|обнаруж|перекр)`,
    String.raw`-(?:band|д[іи]апазон)$`,
  ].join("|"),
  "iu",
);
/** Whether the figure after this text belongs to a name or a count: "Mavic 3 — 5.8 GHz". */
function countsOrNames(before: string): boolean {
  if (COUNTED.test(before)) return true;
  const word = LAST_WORD.exec(before)?.[1];
  return !!word && !BEFORE_FREQUENCY.test(word);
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
  if (countsOrNames(before)) return false;
  if (unit === "GHz") return /^\d{1,2}[.,]\d+$/.test(raw);
  if (unit !== "MHz" || !/^\d{3,5}$/.test(raw)) return false;
  if (!YEAR.test(raw)) return true;
  const previous = LISTED.exec(before)?.[1];
  return !!previous && /^\d{3,5}$/.test(previous) && !YEAR.test(previous);
}
const YEAR = /^(?:19|20)\d\d$/;

/**
 * Every frequency the text states, in the order it states them. A span is one figure and not its
 * two ends: "5 MHz-6 GHz" read as 5 MHz and 6 GHz said that an analyser hears two frequencies.
 */
export function statedFrequencies(raw: string): StatedFrequency[] {
  const text = prepared(raw);
  const before = (at: number, chars = 60) => text.slice(Math.max(0, at - chars), at);
  const found: Array<StatedFrequency & { at: number; end: number; unit: Unit }> = [];
  const taken = (at: number) => found.some((f) => at >= f.at && at < f.end);

  for (const m of text.matchAll(SPAN)) {
    const g = m.groups as Partial<Record<SpanPart, string>>;
    // The figures of a rejected span are read one by one below.
    if (g.from && SWITCHES.test(before(m.index))) continue;
    // A name's number is told from a low end where the dash stands apart, a channel's always.
    if (g.low && !g.lowUnit) {
      const lead = before(m.index);
      if (/\s/.test(g.join!) ? countsOrNames(lead) : COUNTED.test(lead)) continue;
    }
    const unit = unitOf(g.unit!);
    const own = g.fromUnit ?? g.lowUnit;
    const s = span((g.from ?? g.low)!, own ? unitOf(own) : unit, g.high!, unit);
    if (s) found.push({ ...s, at: m.index, end: m.index + m[0].length, unit });
  }
  for (const m of text.matchAll(SINGLE)) {
    if (taken(m.index)) continue;
    const end = m.index + m[0].length;
    const lead = before(m.index);
    if (WIDTH_BEFORE.test(lead)) continue;
    if (WIDTH_AFTER.test(text.slice(end, end + 120)) && !PLACED.test(lead)) continue;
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
  return found.sort((a, b) => a.at - b.at).map(({ range, label }) => ({ range, label }));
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
 * The single frequencies, in MHz, that the first version took from the text and that it does not
 * state: the ends of a span, a width of spectrum.
 */
export function misreadPoints(text: string): Set<number> {
  const stated = new Set(statedFrequencies(text).map((f) => f.range.join("-")));
  return new Set(
    firstRead(text)
      .filter((f) => !stated.has(f.range.join("-")))
      .map((f) => f.range[0]),
  );
}
