import type { SourceUnitBasis, SpecClaim } from "@/entities/drone/types";
import { parseNumber } from "./numeric";
import { convert, normalizeQuantityLoose } from "./units";

/**
 * The unit a claim's figure was written in, as the source shows it.
 *
 * An attribute's unit is the catalogue's presentation unit (mergeSpecs sets it to the canonical
 * one), so it never says what unit one source wrote "105" in: that would turn "105 lbs" into
 * "105 kg". Only a unit the value text or the quote states counts. An extractor's unit is a claim
 * that the text may confirm, contradict, or leave unchecked; a contradiction chooses no unit.
 */

export interface SourceUnit {
  unit?: string;
  basis: SourceUnitBasis;
  /** Both units, when a live check found the extractor and the text disagreeing. */
  disagreement?: { extractor: string; evidenced: string; basis: "value_text" | "quote" };
}

/** Same digit pattern as value-in-quote.ts, so a figure found here is a figure that check sees. */
const NUMBER = /\d{1,3}(?:[\u0020\u00a0\u202f\u2009,.]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));

/** The figure a value states: the number itself, or the first figure a text value writes. */
function figureOf(value: number | string): number | undefined {
  if (typeof value === "number") return value;
  const digits = value.match(NUMBER)?.[0];
  return digits ? parseNumber(digits) : undefined;
}

/**
 * A unit over a time: "kilometres per hour", "км/год", "metres a second", "kg per day". Not a length
 * and then a time of its own: "500 km an hour after launch", "40 km a second time", "50 км за день",
 * "100 km в час пик". "за годину" can be either, and is read as neither below.
 */
const RATE = new RegExp(
  "^\\s*(?:nautical\\s+)?\\p{L}+\\s*(?:" +
    "\\/\\s*(?:hours?|hr|h|seconds?|sec|s|minutes?|min|days?|час|ч|год\\p{L}*|сек\\p{L}*|с|мин\\p{L}*|хв\\p{L}*)" +
    "|\\s(?:per\\s+(?:h|s|hour|hr|second|sec|minute|min|day)(?:\\s+squared)?" +
    "|an\\s+hour(?!\\s+(?:after|later|before|earlier|ago|away|from|into|long))" +
    "|a\\s+(?:second|minute|day)(?=\\s*(?:$|[^\\p{L}\\s]|(?:and|or|at|in|on|to|when|while|with|for|but)(?!\\p{L})))" +
    "|(?:в|на)\\s+(?:час(?!\\s+пик)|годину|секунду|минуту|хвилину|день|добу|сутки)" +
    "|за\\s+(?:час|годину|секунду|минуту|хвилину))" +
    ")(?![\\p{L}\\p{N}²³])",
  "iu",
);
const EITHER = /\sза\s+\p{L}+$/iu;

/**
 * The unit a text states right beside a figure: "lbs" in "105 lbs", "kg/h" in "105 kg/h", or a
 * two-word unit such as "nautical miles". Only the words next to the figure are read, so a unit
 * further along the sentence is not taken for the figure's.
 *
 * A rate is read whole or not at all. Its first word alone is the unit of something else: until
 * 2027-01-02 "500 kilometres per hour" gave kilometres, and 92 right speeds were rejected for it.
 */
function unitBeside(figure: string, rest: string): string | undefined {
  // What can sit between a figure and its unit without being the unit: "600+ km", "10-plus",
  // "150 to 200 meters", "50 and 100 kg", "16.3m-long", "20-meter-long".
  const after = rest
    .replace(/^\s*(?:\+|-?plus\b)/iu, "")
    .replace(/^\s*(?:to|and|or|до|і|и|–|—|-)\s*\d[\d.,]*/iu, "")
    .replace(/^-(?=\p{L})/u, " ")
    .replace(/(?<=\p{L})-(per|an?)-(?=\p{L})/iu, " $1 ");
  const rate = after.match(RATE)?.[0].trim();
  // A time over a time is no rate: "20 hours per day" are hours.
  const first = rate && normalizeQuantityLoose(`${figure} ${rate.match(/^\p{L}+/u)?.[0]}`);
  if (rate && !(first && first.canonicalUnit === "min"))
    return EITHER.test(rate) ? undefined : normalizeQuantityLoose(`${figure} ${rate}`)?.unit;
  const words = after.match(/^\s*(\S+)(?:\s+(\S+))?/u);
  if (!words?.[1]) return undefined;
  // A unit that opens a hyphenated compound: the "m" of "m-long", the "meter" of "meter-long".
  const stem = words[1].match(/^\p{L}+/u)?.[0];
  const candidates = [
    words[1],
    words[2] ? `${words[1]} ${words[2]}` : undefined,
    stem && stem !== words[1] ? stem : undefined,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const unit = normalizeQuantityLoose(`${figure} ${candidate}`)?.unit;
    if (unit) return unit;
  }
  return undefined;
}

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
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
};
const WORD_FIGURE = new RegExp(
  `(?<![\\p{L}])(${Object.keys(NUMBER_WORDS).join("|")})(?![\\p{L}])`,
  "giu",
);

/** A unit in the word right before the figure: "Mach 0.6". Only a unit the parser takes in front. */
function unitBefore(figure: string, before: string): string | undefined {
  const word = before.match(/(\p{L}+)\s*$/u)?.[1];
  return word ? normalizeQuantityLoose(`${word} ${figure}`)?.unit : undefined;
}

/**
 * The unit the quote gives the figure. A quote can state the same figure twice with different units
 * ("150 km and 150 km/h"), so when the extractor named one of them that one is taken; otherwise the
 * first place that states the figure with a unit.
 */
function unitInQuote(figure: number, quote: string, extractorUnit?: string): string | undefined {
  const found: string[] = [];
  for (const m of quote.matchAll(NUMBER)) {
    const n = parseNumber(m[0]);
    if (n === undefined || !same(n, figure)) continue;
    const unit =
      unitBeside(m[0], quote.slice((m.index ?? 0) + m[0].length)) ??
      // A unit written before its figure: "Mach 0.6", "speeds of Mach 5".
      unitBefore(m[0], quote.slice(0, m.index ?? 0));
    if (unit) found.push(unit);
  }
  // The figure written as an English word ("six miles", "ten kilometres", "six-meter boat"), only
  // where the word is exactly the stored figure.
  for (const m of quote.matchAll(WORD_FIGURE)) {
    if (NUMBER_WORDS[m[1]!.toLowerCase()] !== figure) continue;
    const unit = unitBeside(String(figure), quote.slice((m.index ?? 0) + m[0].length));
    if (unit) found.push(unit);
  }
  return (extractorUnit && found.find((u) => sameUnit(u, extractorUnit))) || found[0];
}

/**
 * The same unit, or one of the same dimension and scale: "kg" and "kilograms" agree, "lb" and
 * "kg" do not. A unit the converter does not know is not confirmed as the same.
 */
function sameUnit(a: string, b: string): boolean {
  if (a === b) return true;
  const factor = convert(1, a, b);
  return factor !== undefined && Math.abs(factor - 1) < 1e-9;
}

interface Stated {
  /** Text that may state the unit itself: the raw wording, a string value, a source reading. */
  texts: readonly string[];
  value: number | string;
  quote?: string | undefined;
  /** The extractor's unit for the figure. Checked against the text; never evidence on its own. */
  extractorUnit?: string | undefined;
}

function resolve(s: Stated): SourceUnit {
  let unit: string | undefined;
  let basis: "value_text" | "quote" | undefined;
  for (const text of s.texts) {
    // "Mach 5+" and "more than Mach 0.6": the qualifier and the plus say how far, not which unit.
    const plain = text
      .replace(/\s*(?:\+|-?plus)\s*$/iu, "")
      .replace(
        /^\s*(?:exceeding|more than|over|above|roughly|about|around|approximately|nearly)\s+/iu,
        "",
      );
    const found = normalizeQuantityLoose(text)?.unit ?? normalizeQuantityLoose(plain)?.unit;
    if (found) {
      unit = found;
      basis = "value_text";
      break;
    }
  }
  if (!unit && s.quote) {
    const figure = figureOf(s.value);
    if (figure !== undefined) unit = unitInQuote(figure, s.quote, s.extractorUnit);
    if (unit) basis = "quote";
  }
  if (unit && basis) {
    if (s.extractorUnit && !sameUnit(unit, s.extractorUnit))
      return {
        basis: "conflict",
        disagreement: { extractor: s.extractorUnit, evidenced: unit, basis },
      };
    return { unit, basis };
  }
  // Nothing in the text confirms or contradicts the extractor. Callers must not scale with it.
  if (s.extractorUnit) return { unit: s.extractorUnit, basis: "extractor_unverified" };
  return { basis: "unknown" };
}

/*
 * `normalized.raw` is deliberately not read as source text. apply.ts and renormalize.ts have built it
 * as "${value} ${unit}" from the extractor's or the attribute's unit, in forms no pattern can tell
 * from a quote ("105 kg", "105 nautical miles"), and a stored claim does not say which it is. A
 * figure whose only unit is there is "unknown" until the value text or the quote says one.
 */

export interface ClaimSourceUnitOptions {
  /**
   * Whether the `spec` argument's unit is the extractor's unit for this one claim. Off by default:
   * an attribute's unit is the canonical one, and reading it as the claim's unit is the bug this
   * module exists to stop.
   */
  extractorUnitIsClaimLevel?: boolean;
}

/**
 * The unit to ask a stored conflict with again, or undefined when it stands. Today's reader may read
 * the text right where an earlier one did not.
 *
 * `normalized` was read with the extractor's unit, which is not stored, only where the value states no
 * unit of its own. Where it does ("300 km" under miles), that reading is the value's, and would be
 * found to agree with itself: the conflict goes only when the quote states the value's unit too.
 */
function disputedUnit(
  claim: Pick<SpecClaim, "value" | "raw" | "evidence" | "normalized">,
  texts: readonly string[],
): string | undefined {
  const unit = claim.normalized?.unit;
  if (!unit || !texts.some((t) => normalizeQuantityLoose(t))) return unit;
  const figure = figureOf(claim.value);
  const quoted = figure !== undefined && unitInQuote(figure, claim.evidence ?? "", unit);
  return quoted && sameUnit(quoted, unit) ? unit : undefined;
}

/**
 * The source unit of a stored claim. A basis already on the claim is respected, except a conflict that
 * today's reader finds none in (`disputedUnit`). A claim saved before the basis existed is read from its own text and quote. The
 * attribute's unit is ignored unless the caller says it is claim-level.
 */
export function claimSourceUnit(
  claim: Pick<
    SpecClaim,
    "value" | "raw" | "evidence" | "normalized" | "sourceUnit" | "sourceUnitBasis"
  >,
  spec?: { unit?: string },
  options: ClaimSourceUnitOptions = {},
): SourceUnit {
  const valueText = typeof claim.value === "string" ? claim.value : undefined;
  const texts = [claim.raw, valueText].filter((t): t is string => t !== undefined);
  const disputed = claim.sourceUnitBasis === "conflict" ? disputedUnit(claim, texts) : undefined;
  if (claim.sourceUnitBasis && !disputed)
    return claim.sourceUnit
      ? { unit: claim.sourceUnit, basis: claim.sourceUnitBasis }
      : { basis: claim.sourceUnitBasis };
  return resolve({
    texts,
    value: claim.value,
    quote: claim.evidence,
    extractorUnit:
      disputed ?? claim.sourceUnit ?? (options.extractorUnitIsClaimLevel ? spec?.unit : undefined),
  });
}

/**
 * The source unit at write time, from what the extractor produced: its value, its unit claim and
 * the evidence quote. Stored on the spec and copied onto each claim.
 */
export function sourceUnitFor(input: {
  value: number | string;
  unit?: string | undefined;
  evidence?: string | undefined;
  raw?: string | undefined;
}): SourceUnit {
  const valueText = typeof input.value === "string" ? input.value : undefined;
  const texts = [input.raw, valueText].filter((t): t is string => !!t);
  return resolve({
    texts,
    value: input.value,
    quote: input.evidence,
    extractorUnit: input.unit?.trim() || undefined,
  });
}
