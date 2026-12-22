import {
  compoundAlt,
  currencyAlt,
  currencyCodes,
  currencyOf,
  magnitudeAlt,
} from "@/shared/lexicons";
import {
  GLUED_TRILLION,
  MAG_END,
  MAG_GAP,
  NUM_STRICT,
  SYMBOL,
  SYMBOL_ALT,
  parseMoney,
  parseMoneyRange,
} from "./currency";
import { leadingQualifier, qualifierBeforeFigure, type QuantityQualifier } from "./numeric";

/**
 * How money is written on every page. Reports state it as "3,5 млрд ЄВРО", "2000000000 EUR",
 * "$11bn" and "80 million Swedish krona"; a reader sees "€3.5 billion", "€2 billion",
 * "$11 billion" and "SEK 80 million". Display only: what a report wrote stays stored as written.
 */

const SCALES = [
  [1e12, "trillion"],
  [1e9, "billion"],
  [1e6, "million"],
] as const;

/** ISO code to the symbol it is written with. A currency without one is written by its code. */
const WRITTEN = new Map(Object.entries(SYMBOL).map(([symbol, iso]) => [iso, symbol]));

/** Two decimals, without the binary error that makes 1.295 round down. */
const round2 = (n: number) => Math.round(Number((n * 100).toPrecision(12))) / 100;

function figure(abs: number): string {
  if (abs > 0 && abs < 0.01) return abs.toLocaleString("en-US", { maximumSignificantDigits: 2 });
  const at = SCALES.findIndex(([scale]) => abs >= scale);
  if (at < 0) {
    const whole = Number.isInteger(round2(abs));
    return abs.toLocaleString("en-US", {
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: 2,
    });
  }
  const value = round2(abs / SCALES[at]![0]);
  // 999,999,999 is a billion once rounded, not "1,000 million".
  if (value >= 1000 && at > 0) return `1 ${SCALES[at - 1]![1]}`;
  return `${value.toLocaleString("en-US")} ${SCALES[at]![1]}`;
}

/** 2_140_000_000, "USD" → "$2.14 billion". From a million up in words, below it in full. */
export function formatMoney(amount: number, currency?: string): string {
  const sign = amount < 0 ? "-" : "";
  const text = figure(Math.abs(amount));
  if (!currency) return sign + text;
  const symbol = WRITTEN.get(currency);
  return symbol ? `${sign}${symbol}${text}` : `${currency} ${sign}${text}`;
}

/** The ISO code a unit names ("USD", "₽", "євро"), or undefined when it is not a currency. */
export function currencyCode(unit: string | undefined): string | undefined {
  const u = unit?.trim();
  if (!u) return undefined;
  return SYMBOL[u.toUpperCase()] ?? currencyOf(u);
}

const END = String.raw`(?!\p{L})`;
const MAG = magnitudeAlt();
const AMOUNT = `${MAG_GAP}(?:${MAG})\\.?`;
/** A currency word, with the full stop of an abbreviation: "5 млн руб.". */
const WORD = `${currencyAlt()}${END}(?:(?<=руб|грн|дол)\\.)?`;
/** One amount with its currency, in the orders reports use. */
const ONE = [
  `(?:US(?=\\$)|USD\\s?(?=\\$))?(?:${SYMBOL_ALT})\\s?${NUM_STRICT}(?:${AMOUNT}${MAG_END}|${GLUED_TRILLION})?`,
  `${NUM_STRICT}\\s*${compoundAlt()}${END}`,
  `${NUM_STRICT}(?:${AMOUNT})?${MAG_GAP}(?:(?:${SYMBOL_ALT})(?![\\p{L}\\d])|${WORD})`,
  `(?<![\\p{L}\\d])(?:${currencyCodes().join("|")})\\s?${NUM_STRICT}(?:${AMOUNT}${MAG_END})?`,
].join("|");
/** The same currency said again: "$605.7 million USD", "1 900 000 ₽ RUB". */
const AGAIN = new RegExp(`^\\s*(${currencyAlt()})${END}`, "iu");
const BARE = new RegExp(`^${NUM_STRICT}(?:${AMOUNT})?$`, "iu");
const HAS_MAGNITUDE = new RegExp(`\\d(?:${AMOUNT}(?![\\p{L}\\d])|${GLUED_TRILLION})`, "iu");
/** A magnitude the readers do not know ("$2.5 mln", an inflected "мільйонами") follows. */
const UNREAD_MAGNITUDE =
  /^\s?(?:ml[nr]|mio|mrd|crore|lakh|mill|bill|trill|міл[ьл]|милл|тис|тыс|трил)/iu;
/** Two figures joined into one span. */
const SPAN = new RegExp(
  `\\d(?:${AMOUNT}${MAG_END})?\\s*(?:${SYMBOL_ALT}|${currencyAlt()})?\\s*(?:-|–|—|\\bto\\b)\\s*(?:${SYMBOL_ALT})?\\s?\\d`,
  "iu",
);
const SPAN_WORDS = new RegExp(
  `${SYMBOL_ALT}|${MAG}${END}|${currencyAlt()}${END}|\\bto\\b|[\\d\\s.,–—-]`,
  "giu",
);
/** "Pound" alone is also a weight and a thrust, so it is money only where a price is expected. */
const MILLION_POUNDS = new RegExp(
  `(\\d\\s*(?:${MAG})\\.?)\\s+(?:pounds?(?:\\s+sterling)?|фунт\\p{L}*(?:\\s+стерл[іи]нг\\p{L}*)?)${END}`,
  "giu",
);
/** A span in words: "between $3 million and $4 million", "от 30 до 50 млн долларов". */
const FROM_TO =
  /^(?:between|from|от|від|mellan|från) (.*?\d.*?) (?:and|to|до|и|і|та|й|och|till) (.*\d.*)$/iu;
const FROM_FIGURE = /^(?:between|from|от|від|mellan|från) \d/iu;
/** Longer than any amount with its bound. */
const SPAN_MAX = 120;

interface Found {
  start: number;
  end: number;
  amount: number;
  currency: string;
  /** The digits as written, with a point for a comma: "1.08". */
  digits: string;
  magnitude: boolean;
  /** The magnitude is written against the figure: "$16B". */
  glued: boolean;
}

/** Every amount in the text that names its currency, in order. */
function moneyIn(text: string): Found[] {
  const out: Found[] = [];
  for (const m of text.matchAll(new RegExp(ONE, "giu"))) {
    const written = m[0];
    // "try 5" is not five lira: a code before its figure is upper case.
    if (/^[a-z]{3}\s?\d/i.test(written) && !/^[A-Z]{3}/.test(written)) continue;
    let end = m.index + written.length;
    const again = AGAIN.exec(text.slice(end));
    // "$10 CAD": the code says which dollar.
    const plain = parseMoney(written);
    const read = again ? parseMoney(written + again[0]) : plain;
    if (!plain || !read) continue;
    const takes = again && currencyOf(again[1]!) === read.currency;
    if (takes) end += again[0].length;
    const { currency, amount } = takes ? read : plain;
    out.push({
      start: m.index,
      end,
      amount,
      currency,
      digits: (/\d[\d.,\s]*/.exec(written)?.[0] ?? "").replace(/\s/g, "").replace(/,/g, "."),
      magnitude: HAS_MAGNITUDE.test(written),
      glued: /\d\p{L}/u.test(written),
    });
  }
  return out;
}

const QUALIFIER: Record<QuantityQualifier, string> = {
  exact: "",
  range: "",
  approximate: "~",
  up_to: "up to ",
  at_least: "at least ",
  less_than: "less than ",
  greater_than: "more than ",
};

export interface MoneyTextOptions {
  /** The currency the record carries beside the text; used when the text names none. */
  currency?: string | undefined;
  /** The quote the amount was read from: it gives a bare figure the currency stated with it. */
  evidence?: string | undefined;
  /** The text is a price, so "45 млн фунтів" is money and not a weight. */
  price?: boolean;
  /**
   * The text is a deal's stored amount: a price, and an amount even when nothing names a currency
   * ("1,5 млрд" → "1.5 billion"). One that was cut is restored from the quote (see `lost`).
   */
  amount?: boolean;
}

/**
 * The amount the quote gives, where the stored one was cut: an earlier reader kept "$1" of "$16B"
 * and "$1.5T", and "$200" of "$200 Million". So the short amount either begins one written with its
 * magnitude against it, or has the same digits as one written with it apart. Never when the quote
 * also states the short amount; the first such one, because that reader took the first.
 */
function lost(found: Found, evidence: string): Found | undefined {
  if (found.magnitude) return undefined;
  const quoted = moneyIn(evidence).filter((q) => q.currency === found.currency);
  if (quoted.some((q) => !q.magnitude && q.amount === found.amount)) return undefined;
  return quoted.find(
    (q) =>
      q.magnitude &&
      (q.glued ? q.digits.startsWith(found.digits) : Number(q.digits) === Number(found.digits)),
  );
}

interface Written {
  text: string;
  /** The text opens with the amount, so a bound before it is the amount's. */
  leads: boolean;
  /** The first amount, unrounded; none for a span. */
  first?: { amount: number; currency?: string | undefined };
}

function amounts(text: string, options: MoneyTextOptions): Written | undefined {
  const { currency: stated, evidence, amount } = options;
  const own = currencyCode(stated);
  if (BARE.test(text)) {
    // Any currency gives the same number; which one it is comes from the quote or the record.
    const value = parseMoney(`${text} USD`)?.amount;
    if (value === undefined) return undefined;
    const quoted = evidence ? moneyIn(evidence).find((q) => q.amount === value) : undefined;
    // A record's currency no lexicon knows (INR, KRW) is still written, as the record has it.
    const currency = quoted?.currency ?? own ?? ((amount && stated?.trim()) || undefined);
    if (!currency && !amount) return undefined;
    return { text: formatMoney(value, currency), leads: true, first: { amount: value, currency } };
  }
  const outside = text.replace(/\([^)]*\)/g, "");
  if (SPAN.test(outside)) {
    if (text.replace(SPAN_WORDS, "")) return undefined;
    const span = parseMoneyRange(text) ?? (own ? parseMoneyRange(`${text} ${own}`) : undefined);
    if (!span) return undefined;
    const [from, to] = [span.min, span.max].map((n) => formatMoney(n, span.currency));
    return { text: `${from}–${to}`, leads: true };
  }
  const found = moneyIn(text);
  if (!found.length) return undefined;
  // Half a span ("(37–67 тисяч доларів)"), or a magnitude not read: the text stays as it is.
  for (const f of found) {
    const after = text.slice(f.end);
    if (/\d[\p{L}.\s]*[-–—]\s*$/u.test(text.slice(0, f.start)) || /^\s*[-–—]\s*\d/.test(after))
      return undefined;
    if (!f.magnitude && UNREAD_MAGNITUDE.test(after)) return undefined;
  }
  const only = found[0]!;
  const whole = only.start === 0 && only.end === text.length;
  if (whole && amount && evidence) {
    const full = lost(only, evidence) ?? only;
    return { text: formatMoney(full.amount, full.currency), leads: true, first: full };
  }
  let out = "";
  let at = 0;
  for (const f of found) {
    out += text.slice(at, f.start) + formatMoney(f.amount, f.currency);
    at = f.end;
  }
  return { text: out + text.slice(at), leads: only.start === 0, first: only };
}

function write(raw: string, options: MoneyTextOptions): Written | undefined {
  let text = raw
    .trim()
    .replace(/\s+/g, " ")
    .replace(/ ?\( ?\)$/, "");
  if (options.price || options.amount || currencyCode(options.currency))
    text = text.replace(MILLION_POUNDS, "$1 GBP");
  if (text.length <= SPAN_MAX) {
    const joined = FROM_TO.exec(text);
    const span = joined && amounts(`${joined[1]} – ${joined[2]}`, options);
    if (span && !span.first) return span;
    // "от 30 до $50 million" would give one end of the span its size and not the other.
    if (FROM_FIGURE.test(text)) return undefined;
  }
  const { qualifier, rest } = leadingQualifier(text);
  const bounded = qualifier === "exact" ? undefined : amounts(rest, options);
  // Only a bound written right before the amount: "under contract worth $5 million" has none.
  return bounded?.leads
    ? { ...bounded, text: QUALIFIER[qualifier] + bounded.text }
    : amounts(text, options);
}

/**
 * The text with every amount in it written one way, or the text itself when it states none. Words
 * around an amount are kept ("$1,000 (базова версія)"), except the one that bounds it, which is
 * written in English ("понад €2,2 млрд" → "more than €2.2 billion").
 */
export function formatMoneyText(raw: string, options: MoneyTextOptions = {}): string {
  return write(raw, options)?.text ?? raw;
}

/** The amount `formatMoneyText` writes first, not rounded; undefined for a span or no amount. */
export function moneyAmount(
  raw: string,
  options: MoneyTextOptions = {},
): { amount: number; currency?: string | undefined } | undefined {
  return write(raw, options)?.first;
}

/**
 * The amount of `value` in a sentence, with the bound written before it: "…has declared cost of
 * less than $1 million per unit" → "less than $1 million". Undefined when the sentence has no such
 * amount.
 */
export function moneyInSentence(sentence: string, value: number): string | undefined {
  const text = sentence.replace(/\s+/g, " ");
  const found = moneyIn(text).find((f) => f.amount === value);
  if (!found) return undefined;
  // Only the words since the figure before it, if any.
  const before = text.slice(0, found.start).split(/\d/).at(-1)!;
  const bound = qualifierBeforeFigure(`${before}0`);
  return (bound ? QUALIFIER[bound] : "") + formatMoney(found.amount, found.currency);
}
