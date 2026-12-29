import {
  GLUED_TRILLION,
  MAG_END,
  MAG_GAP,
  NUM_STRICT,
  SYMBOL_ALT,
  parseMoney,
  parseMoneyRange,
  type ExtraScales,
  type Money,
  type MoneyRange,
} from "@/entities/normalization/currency";
import { leadingQualifier } from "@/entities/normalization/numeric";
import { alt, compoundAlt, currencyAlt, magnitudeAlt } from "@/shared/lexicons";
import { getRe } from "./regex-cache";

/**
 * Money extraction, driven by the lexicons. Magnitudes are flattened longest-first across all
 * languages: left to chance, a single-letter suffix eats the first letter of another language's
 * word - "$2 miljard" would read as 2 million - the same silent drop that once put "$2" on a
 * dossier for a "$2 billion" arms deal.
 */
const CUR = SYMBOL_ALT;
const STATIC_MAG = magnitudeAlt();
const CUR_WORD = currencyAlt();
const COMPOUND = compoundAlt();
const END = "(?![\\p{L}])";
/**
 * Where an amount written after its symbol ends. Never inside the figure: with only END, "$1.5T"
 * and "$16B" fell back to "$1", which is a different amount and not a shorter one.
 */
const AMOUNT_END = "(?![\\p{L}\\d]|[.,]\\d)";

/**
 * `extra` = dynamic unit-scale words (RuleSnapshot.scales). They join the same longest-first
 * magnitude alternation, so "$2 лярда" is read whole once a rule names "лярда".
 */
export function extractPrice(raw: string, extra: ExtraScales = []): string | undefined {
  const MAG = extra.length ? magnitudeAlt(extra.map((x) => x.pattern)) : STATIC_MAG;
  raw = raw.replace(/[\p{Zs}]/gu, " ");
  const AMT = `(\\d[\\d,. ]{0,24}\\d|\\d)(?:${MAG_GAP}(${MAG}${MAG_END}|${GLUED_TRILLION}))?`;
  // Case-insensitive: "$16B" and "$200 Million" are how headlines write them.
  const re = getRe(
    `(${CUR})\\s?${AMT}${AMOUNT_END}(?:\\s*(?:-|–|—|to)\\s*(?:${CUR})?\\s?${AMT}${AMOUNT_END})?`,
    "iu",
  );
  const m = raw.match(re);
  // Symbol after the amount ("1 900 000 ₽", "1,5 млн ₽", "50-60 $"). Whichever form starts first
  // wins, so a trailing symbol is not paired with the number that follows it.
  const AMT_S = `(${NUM_STRICT})\\s*(?:(${MAG})\\.?)?`;
  const sm = raw.match(
    getRe(`${AMT_S}(?:\\s*(?:-|–|—|to)\\s*${AMT_S})?\\s*(?:(${CUR})(?![\\p{L}\\d]))?`, "u"),
  );
  if (sm && sm[5] && (!m || sm.index! < m.index!)) {
    const mag = sm[2] ?? sm[4];
    const sym = sm[5];
    const part = (n: string) => `${n}${mag ? ` ${mag}` : ""} ${sym}`;
    return sm[3] ? `${part(sm[1]!)} - ${part(sm[3]!)}` : part(sm[1]!);
  }
  if (m) {
    const fmt = (a: string, s?: string) =>
      `${m[1]}${a.trim()}${s ? (s.length > 2 ? ` ${s}` : s) : ""}`;
    return m[4] ? `${fmt(m[2]!, m[3])} - ${fmt(m[4], m[5])}` : fmt(m[2]!, m[3]);
  }
  // Compounds first: "50 mkr" must not read as magnitude "m" + currency "kr".
  const c = raw.match(getRe(`(\\d[\\d,. ]{0,24}\\d|\\d)\\s*(${COMPOUND})${END}`, "iu"));
  if (c) return `${c[1]} ${c[2]!.toUpperCase()}`;
  const w = raw.match(
    getRe(`(\\d[\\d,. ]{0,24}\\d|\\d)\\s*(${MAG})?\\s*(${CUR_WORD})${END}`, "iu"),
  );
  if (w) return `${w[1]}${w[2] ? ` ${w[2]}` : ""} ${w[3]!.toUpperCase()}`;

  return undefined;
}

/** The figure extractPrice found, as a number in its written currency (range kept as a range). */
export function extractPriceNumeric(
  raw: string,
  extra: ExtraScales = [],
): Money | MoneyRange | undefined {
  const text = extractPrice(raw, extra);
  if (!text) return undefined;
  return parseMoney(text, extra) ?? parseMoneyRange(text, extra);
}

/**
 * Money in OSINT reporting is far more often programme value than a price tag, so a unit-cost
 * claim needs evidence the figure is per unit, and must not sit in a clause describing a total
 * (contract, deal, budget, aid package - in any registered language). Under-claiming leaves the
 * text for an analyst; over-claiming writes a wrong figure into every consensus that reads it.
 */
const PRICE_CUE = new RegExp(
  alt((l) => l.money.unitPriceCues),
  "giu",
);
const PER_UNIT_CUE = new RegExp(
  alt((l) => l.money.perUnitCues),
  "giu",
);
const TOTAL_CUE = new RegExp(
  alt((l) => l.money.totalCues),
  "iu",
);

/**
 * A price found in a clause, with the evidence that proves it and the phrase that states it.
 * `evidence` is the whole clause - the cue that makes it a unit price is usually words away from
 * the figure - and `phrase` is the price with any bound in front of it ("less than $1 million"),
 * which is what the claim reads as. Without the phrase the claim's reading was the sentence.
 */
export interface FoundPrice {
  value: string;
  evidence: string;
  phrase: string;
}

/** The bound written before the price ("less than", "up to", "понад"), joined to the price. */
function pricePhrase(clause: string, value: string): string {
  const num = value.match(/\d[\d,. ]*\d|\d/)?.[0];
  if (!num) return value;
  const text = clause.replace(/[\p{Zs}]/gu, " ");
  const escaped = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The space goes with the symbol only: "до 5" must keep the space that ends its "до".
  const at = text.search(new RegExp(`(?:(?:${CUR})\\s?)?${escaped}`, "u"));
  if (at < 0) return value;
  const before = text.slice(Math.max(0, at - 32), at);
  // Longest first, from each word start: "no more than" before "more than".
  for (let i = 0; i < before.length; i++) {
    if (i > 0 && !/\s/.test(before[i - 1]!)) continue;
    const words = before.slice(i);
    if (!words.trim()) break;
    const { qualifier, rest } = leadingQualifier(`${words}§`);
    if (qualifier !== "exact" && rest === "§") return `${words.trim()} ${value}`;
  }
  return value;
}

/** How far a price stands from the word that makes it one. */
const PRICE_REACH = 90;
/** "$0.70 per share", "$27,000 per flight hour": the amount buys something other than a system. */
const PER_OTHER = new RegExp(
  `^[\\d., ]+(?:\\p{L}+ ){0,3}?${alt((l) => l.money.perOtherCues)}(?!\\p{L})`,
  "iu",
);

/** The first amount after a price word ("costs about $4 million"), or right before "apiece". */
function priceByCue(clause: string, extra: ExtraScales): string | undefined {
  const text = clause.replace(/[\p{Zs}]/gu, " ");
  /** The price stated between `from` and `to`, when it is a system's and stands near enough. */
  const priceIn = (from: number, to = text.length): string | undefined => {
    const value = extractPrice(text.slice(from, to), extra);
    const digits = value?.match(/\d[\d,. ]*/)?.[0].trim();
    if (!value || !digits) return undefined;
    const at = text.indexOf(digits, from);
    return at - from <= PRICE_REACH && !PER_OTHER.test(text.slice(at, at + 60)) ? value : undefined;
  };
  for (const m of text.matchAll(PRICE_CUE)) {
    const value = priceIn(m.index + m[0].length);
    if (value) return value;
  }
  for (const m of text.matchAll(PER_UNIT_CUE)) {
    const value = priceIn(Math.max(0, m.index - 40), m.index);
    if (value) return value;
  }
  return undefined;
}

export function extractUnitPrice(raw: string, extra: ExtraScales = []): FoundPrice | undefined {
  for (const clause of raw.split(/(?<=[.!?;\n])\s+/)) {
    if (TOTAL_CUE.test(clause)) continue;
    const value = priceByCue(clause, extra);
    if (value)
      return { value, evidence: clause.trim().slice(0, 300), phrase: pricePhrase(clause, value) };
  }
  return undefined;
}

/** "$1.50 per shot", "€2.56 per share": what one of something costs, never what a deal is worth. */
const PER_ONE = new RegExp(
  `^[\\d., ]+(?:\\p{L}+ ){0,3}?${alt((l) => [...l.money.perOtherCues, ...l.money.perUnitCues])}(?!\\p{L})`,
  "iu",
);

/** A sum a year is still the size of what was promised: "£3 billion a year in military assistance". */
const PER_YEAR =
  /^[\d., ]+(?:\p{L}+ ){0,3}?(?:(?:per|a|each) (?:fiscal |financial )?(?:year|annum)|(?:за|на) (?:год|рік)|per år)(?!\p{L})/iu;

/** An amount's size whatever its currency, the upper end of a range. */
function sizeOf(value: string, extra: ExtraScales): number {
  const range = parseMoneyRange(value, extra);
  return range ? range.max : (parseMoney(value, extra)?.amount ?? 0);
}

/**
 * The first amount in a clause that is not the price of one of something: "laser weapons, which
 * shoot down drones for about $1.50 per shot, under a contract worth approximately $124 million"
 * was filed as a contract of $1.50. A clause with no other amount keeps its first, and so does one
 * whose other amounts are smaller: a total is never less than one of what it buys, so "$2.5 billion
 * per the Pentagon, with $300 million for training" is the first.
 */
function totalIn(clause: string, extra: ExtraScales): string | undefined {
  const text = clause.replace(/[\p{Zs}]/gu, " ");
  const first = extractPrice(text, extra);
  let from = 0;
  for (let value = first; value; value = extractPrice(text.slice(from), extra)) {
    const digits = value.match(/\d[\d,. ]*/)?.[0].trim();
    const at = digits ? text.indexOf(digits, from) : -1;
    if (!digits || at < 0) break;
    const after = text.slice(at, at + 60);
    const ofOne = PER_ONE.test(after) && !PER_YEAR.test(after);
    if (!ofOne && (value === first || sizeOf(value, extra) > sizeOf(first!, extra))) return value;
    from = at + digits.length;
  }
  return first;
}

/** A contract-scale figure (deal, contract, budget). Kept apart from unit cost on purpose. */
export function extractContractValue(raw: string, extra: ExtraScales = []): FoundPrice | undefined {
  for (const clause of raw.split(/(?<=[.!?;\n])\s+/)) {
    const value = totalIn(clause, extra);
    if (value && TOTAL_CUE.test(clause))
      return { value, evidence: clause.trim().slice(0, 300), phrase: pricePhrase(clause, value) };
  }
  return undefined;
}
