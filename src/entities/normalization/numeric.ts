import { magnitudeAlt, scaleOf } from "@/shared/lexicons";

export type QuantityQualifier =
  "exact" | "approximate" | "up_to" | "at_least" | "less_than" | "greater_than" | "range";

/** Numeric span in the raw unit. `value` is set only for a point (exact or approximate). */
export interface QuantityRange {
  value?: number;
  min?: number;
  max?: number;
  qualifier: QuantityQualifier;
}

const THIN_SPACE = /[\u00a0\u202f\u2009]/g;

/**
 * Parse a number that may use a decimal comma ("1,5") or thousands grouping ("1,500" / "1 500").
 * Grouping applies only when every group after the first is exactly three digits and the first
 * group has no leading zero, so "0,500" stays 0.5 and "1,500" becomes 1500.
 */
const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  один: 1,
  одна: 1,
  два: 2,
  дві: 2,
  три: 3,
  чотири: 4,
  "п'\u044Fть": 5,
  шість: 6,
  сім: 7,
  вісім: 8,
  "дев'\u044Fть": 9,
  десять: 10,
  четыре: 4,
  пять: 5,
  шесть: 6,
  семь: 7,
  восемь: 8,
  девять: 9,
};

export function parseNumber(s: string): number | undefined {
  const t = s.trim().replace(THIN_SPACE, " ");
  const key = t.toLowerCase().replace(/[’ʼ]/g, "'");
  if (NUMBER_WORDS[key] !== undefined) return NUMBER_WORDS[key];
  if (!t || !/\d/.test(t)) return undefined;

  const spaced = t.match(/^([1-9]\d{0,2}(?: \d{3})+)(?:([,.])(\d+))?$/);
  if (spaced) {
    const whole = spaced[1]!.replace(/ /g, "");
    if (spaced[2] === undefined) return Number(whole);
    return Number(`${whole}.${spaced[3]}`);
  }

  if (/^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(t)) return Number(t.replace(/[.,]/g, ""));

  // Groups by one mark and decimals by the other can be read one way only: "38,152,142.80".
  if (/^[1-9]\d{0,2}(?:,\d{3})+\.\d+$/.test(t)) return Number(t.replace(/,/g, ""));
  if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d+$/.test(t))
    return Number(t.replace(/\./g, "").replace(",", "."));

  const normalized = t.replace(",", ".");
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) return undefined;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : undefined;
}

// Magnitude words come from the shared lexicons, so "miljarder" or "мільйонів" needs no code here.
let MAGNITUDE: RegExp | undefined;
const magnitudeRe = () => (MAGNITUDE ??= new RegExp(`^(.*?)\\s*(${magnitudeAlt()})\\.?$`, "iu"));

/** "25k" → 25000, "2.5M" → 2_500_000, "500 млн" → 500e6. A bare "m" is not million. */
export function parseMagnitude(s: string): number | undefined {
  const t = s.trim().replace(THIN_SPACE, " ");
  const m = t.match(magnitudeRe());
  if (!m?.[1] || !m[2]) return parseNumber(t);
  const mult = scaleOf(m[2]);
  if (mult === undefined) return undefined;
  const base = parseNumber(m[1].trim());
  return base === undefined ? undefined : base * mult;
}

const QUALIFIER_PREFIX: Array<[RegExp, QuantityQualifier]> = [
  // The comparative's "than" belongs to the bound: "не менше ніж 500 м", "не более чем 40 км".
  [
    /^(?:up\s*to|no\s+more\s+than|не\s+(?:более|больше|більше)(?:\s+(?:чем|ніж|чим))?|до)\s+/i,
    "up_to",
  ],
  [
    /^(?:at\s+least|no\s+less\s+than|не\s+(?:менее|меньше|менше)(?:\s+(?:чем|ніж|чим))?|щонайменше|принаймні|(?:как\s+)?минимум|мінімум)\s+/i,
    "at_least",
  ],
  [/^(?:less\s+than|under|меньше|менше)\s+/i, "less_than"],
  [/^(?:more\s+than|greater\s+than|over|exceeding|понад|більше|свыше|более)\s+/i, "greater_than"],
  [
    /^(?:~|≈|approx(?:imately)?|about|roughly|nearly|almost|around|около|примерно|почти|близько|приблизно|майже)\s*/i,
    "approximate",
  ],
  // "in the order of 700 mm", "порядка 700 мм". The article is asked for: "an order of 700" is a
  // purchase.
  [/^(?:(?:in|on|of)\s+the\s+order\s+of|порядк[ау]|ориентировочно|орієнтовно)\s+/i, "approximate"],
  // "in excess of", "понад": a floor, like "more than".
  [/^(?:in\s+excess\s+of)\s+/i, "greater_than"],
];

/**
 * The bound or approximation a figure opens with ("up to", "не менше ніж", "~"), and the text
 * after it. Exported so a reader of other figures - money - bounds them with the same words.
 */
export function leadingQualifier(raw: string): { qualifier: QuantityQualifier; rest: string } {
  const text = raw.trim().replace(THIN_SPACE, " ");
  for (const [re, qualifier] of QUALIFIER_PREFIX) {
    const m = text.match(re);
    if (m) return { qualifier, rest: text.slice(m[0].length).trim() };
  }
  return { qualifier: "exact", rest: text };
}

/**
 * The bound or approximation written directly before the first figure: "up to 500", "(approximately
 * 100", "range to at least 1,000". Only the last four words before the figure are read, so a
 * qualifier further back in the sentence ("can fly up to a point, weighs 40") is not the figure's.
 * Undefined when no qualifier stands there.
 */
export function qualifierBeforeFigure(text: string): QuantityQualifier | undefined {
  const t = text.trim().replace(THIN_SPACE, " ");
  const first = t.search(/\d/);
  if (first <= 0) return undefined;
  const words = t
    .slice(0, first)
    .replace(/[([{"'«“]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(-4);
  for (let n = words.length; n > 0; n--) {
    const phrase = words.slice(words.length - n).join(" ");
    for (const [re, qualifier] of QUALIFIER_PREFIX) {
      // The pattern takes a trailing space, so it is tested on the phrase plus one. The phrase
      // must be consumed whole: a pattern that matches only the start of it does not count.
      const m = (phrase + " ").match(re);
      if (m && m[0].trim().toLowerCase() === phrase.toLowerCase()) return qualifier;
    }
  }
  return undefined;
}

/**
 * Parse a qualifier and one number or a span. Units must already have been removed.
 * "up to 120" stays an upper bound and does not become an exact 120.
 */
export function parseRange(raw: string): QuantityRange | undefined {
  if (!raw.trim()) return undefined;
  const { qualifier, rest } = leadingQualifier(raw);
  if (!rest) return undefined;

  const parts = rest.split(/\s*(?:–|—|-|to)\s*/i).filter((p) => p.length > 0);
  if (parts.length === 2) {
    const a = parseMagnitude(parts[0]!) ?? parseNumber(parts[0]!);
    const b = parseMagnitude(parts[1]!) ?? parseNumber(parts[1]!);
    if (a === undefined || b === undefined) return undefined;
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    return { min, max, qualifier: "range" };
  }
  if (parts.length !== 1) return undefined;

  const n = parseMagnitude(parts[0]!) ?? parseNumber(parts[0]!);
  if (n === undefined) return undefined;
  if (qualifier === "up_to" || qualifier === "less_than") return { max: n, qualifier };
  if (qualifier === "at_least" || qualifier === "greater_than") return { min: n, qualifier };
  if (qualifier === "approximate") return { value: n, qualifier };
  return { value: n, qualifier: "exact" };
}
