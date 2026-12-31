import { canonicalUnitForSemantic, semanticKeyFor } from "@/entities/normalization/semantic";
import {
  convert,
  displayUnit,
  normalizeQuantity,
  normalizeQuantityLoose,
} from "@/entities/normalization/units";
import { parseMoney, parseMoneyRange } from "@/entities/normalization/currency";
import { currencyCode, formatMoney, formatMoneyText } from "@/entities/normalization/money-format";
import { statedPoint } from "@/entities/normalization/stated-maximum";
import {
  leadingQualifier,
  parseRange,
  type QuantityQualifier,
} from "@/entities/normalization/numeric";
import { claimSourceUnit } from "@/entities/normalization/claim-source-unit";
import { feedsNumbers, unitStanding } from "./unit-policy";
import { toleranceFor, type AttributeTolerance } from "@/entities/normalization/core-registry";
import { claimCounts, claimGrade, claimKey, correctedPoint } from "./claim-review";
import { clusterObservations, reportOf } from "./verification-sources";
import { withoutReport } from "./starting-data";
import { readTime } from "@/entities/dispatch/post-time";
import { claimTime, findStepChange } from "./figure-drift";
import type { SourceInterest } from "@/entities/source/source-interest";
import type { SpecAttribute, SpecClaim } from "./types";

function targetUnit(spec: SpecAttribute): string | undefined {
  // A price is in no measured unit, whatever an earlier reading left on the attribute ("km").
  const misread = spec.semantic === "cost.unit" && !currencyCode(spec.canonicalUnit);
  if (spec.canonicalUnit && !misread) return spec.canonicalUnit;
  if (spec.semantic) return canonicalUnitForSemantic(spec.semantic);
  const inferred = semanticKeyFor(spec.key, spec.label);
  if (inferred.startsWith("dimension.")) return canonicalUnitForSemantic(inferred);
  return undefined;
}

function alignUnit(
  value: number,
  unit: string,
  spec: SpecAttribute,
): { value: number; unit: string } {
  const target = targetUnit(spec);
  if (!target || unit === target) return { value, unit };
  const converted = convert(value, unit, target);
  return converted !== undefined ? { value: converted, unit: target } : { value, unit };
}

/**
 * One source's own statement of a figure as a range or a bound, kept with who said it. The
 * numbers are on the attribute's canonical unit; a missing end is open.
 */
export interface ExplicitSourceRange {
  claimId: string;
  sourceId?: string;
  source: string;
  /** The source's wording, verbatim. */
  rawValue: string;
  /** The unit the source wrote the figure in, when it did. */
  rawUnit?: string;
  /** Keeps the source's strength: "up to 100" is not "100". */
  kind: Exclude<QuantityQualifier, "exact" | "approximate">;
  min?: number;
  max?: number;
  canonicalUnit: string;
  /**
   * Where the unit comes from: "value_text" when the figure's own text carries it, "quote" when
   * the source's quote does. Claims with neither get no entry, since their numbers have no unit.
   */
  unitBasis: "value_text" | "quote";
}

export interface Consensus {
  /** Counted claims left out of the figures because no unit is evidenced for them. */
  heldBack?: number;
  /**
   * True when every claim behind the figure is one the checks could not settle: the value is
   * shown, labelled unconfirmed, and kept apart from a confirmed one.
   */
  unconfirmed?: boolean;
  /**
   * Uncertain claims left out because other claims in the spec are confirmed, and starting data
   * left out because a report gives the figure.
   */
  unconfirmedClaims?: number;
  /**
   * What a reader sees. Non-disputed: the median (or the range or bound a single source gave).
   * Disputed: the median as well, flagged by `disputed` - never the envelope.
   */
  display: string;
  /**
   * The envelope over every counted observation, kept for compatibility. It mixes sources and
   * bounds, so it must never be rendered as a source's range: use `explicitRanges` and
   * `observedSpread` for that.
   */
  min?: number;
  max?: number;
  /** Median of the observations' central values: a point, or the midpoint of a range. */
  median?: number;
  /** The unit `min`, `max` and `median` are in; a currency code for money. */
  unit?: string;
  /**
   * (max − min) / |median| across point values. Ranges and bounds are not part of this ratio. Zero
   * when the median is zero.
   */
  spreadPct?: number;
  /** Indexes of point claims that sit at least 60% away from the median. */
  outliers?: number[];
  /**
   * Distinct sources, where sources that repeat one post or one outlet count once. Zero when the
   * figure is starting data no report has given (starting-data.ts).
   */
  sources: number;
  /**
   * Sources materially disagree beyond the attribute's tolerance (see core-registry). Never true
   * without a source: starting figures that differ show in `observedSpread`.
   */
  disputed: boolean;
  confidence: "high" | "medium" | "low";
  /** One entry per counted source that states a range or a bound. */
  explicitRanges?: ExplicitSourceRange[];
  /** The ISO currency the figures are in, when they are money. */
  currency?: string;
  /** Spread between point readings only. Present when at least two point readings differ. */
  observedSpread?: { min: number; max: number };
  /**
   * What else a counted source's latest report gives for the figure, by source: a second fit, another
   * circumstance, or a number filed here by mistake. No part of `display`, `sources` or `disputed`.
   */
  alsoStated?: SourceValues[];
  /**
   * Present when the figure changed over time instead of being disputed (figure-drift.ts): the
   * headline, `sources` and `confidence` are the later regime's, `disputed` is false, and the
   * earlier regime is kept here so a reader sees what it used to be.
   */
  stepChange?: StepChange;
  /**
   * What the figure rests on, when the caller said whose each source is (`ConsensusOptions.interestOf`).
   * Shown beside the value; it changes no value and no `disputed` flag.
   */
  support?: FigureSupport;
}

/**
 * Counted sources by their interest in the system (source-interest.ts). `ownSideOnly`: at least one
 * is the system's own side and none is a third party; unknowns do not rescue it, they are listed.
 */
export interface FigureSupport {
  independent: number;
  thirdParty: number;
  ownSide: number;
  unknown: number;
  ownSideOnly: boolean;
}

/** Values one source's report gives beside the one that speaks for it, lowest first. */
export interface SourceValues {
  source: string;
  /** With their unit, a bound with its direction. */
  values: string[];
}

/** A figure that changed: the later regime's value, since when, and what it was before. */
export interface StepChange {
  current: { value: number; display: string };
  previous: { value: number; display: string };
  /** ISO date of the later regime's first source. */
  since: string;
  /** ISO date of the earlier regime's last source. */
  previousUntil: string;
  /** Independent sources behind each regime. */
  sources: { current: number; previous: number };
}

export interface ConsensusOptions {
  /**
   * Publication date by claim `sourceId` (the post's `publishedAt`), for a caller that has the
   * posts. A claim carries only the date it was read, which a backfill makes later than the report.
   */
  publishedAt?: ReadonlyMap<string, string>;
  /** Whose word a claim is, for `Consensus.support`. Without it the result has no `support`. */
  interestOf?: (claim: SpecClaim) => SourceInterest;
}

interface Point {
  value: number;
  unit?: string;
  claimIndex: number;
}

interface Bound {
  min?: number;
  max?: number;
  unit?: string;
  qualifier?: QuantityQualifier;
}

function measurement(
  spec: SpecAttribute,
  claim: SpecClaim,
  claimIndex: number,
): Point | Bound | undefined {
  const semantic = spec.semantic ?? semanticKeyFor(spec.key, spec.label);
  // The attribute's semantic decides how a bare "g" reads: a load factor, or grams.
  const ctx = { semantic };
  // A price stated in words ("7000 доларів", "5–7 тисяч доларів") is money, not a measurement:
  // read it with its currency, or the row shows the source's wording.
  if (semantic === "cost.unit" && typeof claim.value === "string") {
    const span = parseMoneyRange(claim.value);
    if (span) return { min: span.min, max: span.max, unit: span.currency, qualifier: "range" };
    const money = parseMoney(claim.value);
    if (money) {
      // "more than $50 million" is a floor, not a price.
      const { qualifier } = leadingQualifier(claim.value);
      if (qualifier === "at_least" || qualifier === "greater_than")
        return { min: money.amount, unit: money.currency, qualifier };
      if (qualifier === "up_to" || qualifier === "less_than")
        return { max: money.amount, unit: money.currency, qualifier };
      return { value: money.amount, unit: money.currency, claimIndex };
    }
  }
  // A claim stored before its wording could be read ("щонайменше 3,5 години") is read again
  // here, so a reader fix reaches stored claims too - bounds as well as points.
  const parsed =
    claim.normalized ??
    (typeof claim.value === "string"
      ? (normalizeQuantityLoose(claim.value, ctx) ??
        // The spec's unit is lent only to a bare figure or bound ("до 300"): appended to prose
        // ("12 drones + 12 mines") it would read a count as a mass.
        (spec.unit && parseRange(claim.value)
          ? normalizeQuantityLoose(`${claim.value} ${spec.unit}`, ctx)
          : undefined))
      : undefined);
  if (parsed) {
    const qual = parsed.range?.qualifier ?? "exact";
    // "Up to 250 km" of a maximum range is the figure 250 km (stated-maximum.ts), also for a
    // claim whose reading was stored before that rule.
    const point = statedPoint(parsed, semantic);
    if (point !== undefined) {
      const unit = parsed.canonicalUnit ?? "";
      const aligned = unit ? alignUnit(point, unit, spec) : { value: point, unit: "" };
      return { value: aligned.value, ...(aligned.unit ? { unit: aligned.unit } : {}), claimIndex };
    }
    if (parsed.range && (parsed.range.min !== undefined || parsed.range.max !== undefined)) {
      const unit = parsed.canonicalUnit ?? "";
      const min =
        parsed.range.min !== undefined && unit
          ? alignUnit(parsed.range.min, unit, spec).value
          : parsed.range.min;
      const max =
        parsed.range.max !== undefined && unit
          ? alignUnit(parsed.range.max, unit, spec).value
          : parsed.range.max;
      const displayUnit = unit
        ? alignUnit(parsed.range.min ?? parsed.range.max ?? 0, unit, spec).unit
        : unit;
      return {
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
        ...(displayUnit ? { unit: displayUnit } : {}),
        qualifier: qual,
      };
    }
  }
  if (typeof claim.value !== "number") {
    // A value may carry its own unit ("0.8 Mach", "45,000 feet", "0.8 Маха"), so it is read
    // on its own before the spec's unit is tried. A claim the reader cannot read is a claim
    // that never counts, and the row then shows whatever spelling the source used.
    const own = normalizeQuantityLoose(String(claim.value), ctx);
    const withSpec = spec.unit
      ? normalizeQuantityLoose(`${claim.value} ${spec.unit}`, ctx)
      : undefined;
    const converted = own ?? withSpec;
    if (converted?.canonicalValue !== undefined) {
      const unit = converted.canonicalUnit ?? "";
      const aligned = unit
        ? alignUnit(converted.canonicalValue, unit, spec)
        : { value: converted.canonicalValue, unit: "" };
      return {
        value: aligned.value,
        ...(aligned.unit ? { unit: aligned.unit } : {}),
        claimIndex,
      };
    }
    const numeric = Number(claim.value);
    if (Number.isFinite(numeric)) {
      return { value: numeric, ...(spec.unit ? { unit: spec.unit } : {}), claimIndex };
    }
    return undefined;
  }
  if (spec.unit) {
    const converted = normalizeQuantityLoose(`${claim.value} ${spec.unit}`, ctx);
    if (converted?.canonicalValue !== undefined) {
      const unit = converted.canonicalUnit ?? "";
      const aligned = unit
        ? alignUnit(converted.canonicalValue, unit, spec)
        : { value: converted.canonicalValue, unit: "" };
      return {
        value: aligned.value,
        ...(aligned.unit ? { unit: aligned.unit } : {}),
        claimIndex,
      };
    }
  }
  // A unit_cost figure stored as a bare number keeps its currency in the source text
  // ("$50,000 per unit" → value 50000, no unit on the claim). Read it from raw/evidence
  // so the display carries the currency instead of a naked figure.
  if (semantic === "cost.unit") {
    const money = parseMoney(claim.raw ?? claim.evidence ?? "");
    if (money) {
      return { value: claim.value, unit: money.currency, claimIndex };
    }
  }
  return { value: claim.value, ...(spec.unit ? { unit: spec.unit } : {}), claimIndex };
}

function isPoint(m: Point | Bound): m is Point {
  return "value" in m;
}

/**
 * A claim's own point reading, in the unit consensus measures this spec in, before any
 * correction. Undefined for ranges, bounds and text.
 */
export function rawPoint(
  spec: SpecAttribute,
  claim: SpecClaim,
): { value: number; unit?: string } | undefined {
  const m = measurement(spec, claim, 0);
  return m && isPoint(m) ? { value: m.value, ...(m.unit ? { unit: m.unit } : {}) } : undefined;
}

/**
 * Trim float noise (2000.0000000000002) without hiding meaningful precision (2.35).
 *
 * Two decimals is the display's precision, but on a small figure those decimals can be a
 * large error - 0.0091 km (9.1 m) would read as 0.01 km - so three significant digits are kept
 * whenever the decimals would eat the number.
 */
function round(n: number) {
  if (Number.isInteger(n)) return n;
  const fixed = Number(n.toFixed(2));
  if (fixed === 0 || Math.abs(fixed - n) > Math.abs(n) * 0.01) return Number(n.toPrecision(3));
  return fixed;
}

/**
 * The unit a figure is shown in. Durations are stored in minutes, but "210 min" or "1440 min"
 * has to be worked out by the reader, so from two hours a duration reads in hours, and from
 * three days in days. Only the display changes; min, max and median stay in the stored unit.
 */
export function displayScale(unit: string | undefined, magnitude: number) {
  if (unit === "min" && Math.abs(magnitude) >= 4320) return { factor: 1440, suffix: " d" };
  if (unit === "min" && Math.abs(magnitude) >= 120) return { factor: 60, suffix: " h" };
  // g_load is the internal name of a load factor; people read it as "g".
  return { factor: 1, suffix: unit ? ` ${displayUnit(unit)}` : "" };
}

/** How the figures of one attribute are written: money as everywhere else, the rest in its unit. */
function writer(unit: string | undefined, magnitude: number) {
  const currency = currencyCode(unit);
  const { factor, suffix } = displayScale(unit, magnitude);
  const bare = (n: number) => (currency ? formatMoney(n, currency) : `${round(n / factor)}`);
  const end = currency ? "" : suffix;
  return {
    currency,
    one: (n: number) => bare(n) + end,
    span: (from: number, to: number) => `${bare(from)}–${bare(to)}${end}`,
  };
}

/** What several systems' figures of one attribute run from and to. */
export interface FigureSpan {
  min: number;
  median: number;
  max: number;
  /** Each figure written in the scale that suits it: "18 min", "40 h". */
  text: { min: string; median: string; max: string };
  /** How many systems gave a figure to compare. */
  systems: number;
  /** Of those, the systems whose figure is confirmed. */
  confirmed: number;
  /** The unit the figures are compared in, "" for a bare number. */
  unit: string;
  /** Whose figures the ends are, so one that cannot be right can be opened. */
  lowest: SpanEnd;
  highest: SpanEnd;
  /** The lowest figure above zero: where a logarithmic scale can start. */
  floor?: number;
}

/** The system at one end of a span. */
export interface SpanEnd {
  /** Its place in the `systems` the span was read from. */
  system: number;
  /** How many other systems have the same figure. */
  shared: number;
  unconfirmed: boolean;
  disputed: boolean;
}

/** One system's figure for an attribute: its consensus on the first of its rows that has one. */
function systemFigure(rows: readonly SpecAttribute[]) {
  for (const spec of rows) {
    const c = consensus(spec);
    if (c.median === undefined) continue;
    const vouched = spec.claims.some((x) => claimCounts(x) && claimGrade(x) === "confirmed");
    return {
      value: c.median,
      unit: c.unit ?? "",
      confirmed: vouched && c.sources > 0,
      disputed: c.disputed,
    };
  }
  return undefined;
}

/**
 * The span of one attribute across systems. Each entry of `systems` is one system's rows for it,
 * and every system counts once, with its own consensus in its own unit: a system reported a
 * hundred times weighs no more than one reported once. Undefined when no system has a central
 * figure (text, or bounds only).
 */
export function figureSpan(systems: readonly (readonly SpecAttribute[])[]): FigureSpan | undefined {
  type Figure = NonNullable<ReturnType<typeof systemFigure>> & { system: number };
  const byUnit = new Map<string, Figure[]>();
  systems.forEach((rows, system) => {
    const f = systemFigure(rows);
    if (!f) return;
    const list = byUnit.get(f.unit) ?? [];
    list.push({ ...f, system });
    byUnit.set(f.unit, list);
  });
  // Two currencies, or two units nothing converts between, have no common scale: the one most
  // systems use speaks, and `systems` says how many that is.
  const top = [...byUnit].sort((a, b) => b[1].length - a[1].length)[0];
  if (!top) return undefined;
  const [unit, figures] = top;
  const values = figures.map((f) => f.value).sort((a, b) => a - b);
  const min = values[0]!;
  const max = values[values.length - 1]!;
  // Halfway between the two middle systems when their number is even: with two systems the upper
  // one alone would be the highest figure again.
  const median = (values[(values.length - 1) >> 1]! + values[values.length >> 1]!) / 2;
  const write = (n: number) => writer(unit || undefined, n).one(n);
  // A confirmed figure speaks for an end several systems share.
  const end = (value: number): SpanEnd => {
    const at = figures.filter((f) => f.value === value);
    const f = at.find((x) => x.confirmed) ?? at[0]!;
    return {
      system: f.system,
      shared: at.length - 1,
      unconfirmed: !f.confirmed,
      disputed: f.disputed,
    };
  };
  const floor = values.find((v) => v > 0);
  return {
    min,
    median,
    max,
    text: { min: write(min), median: write(median), max: write(max) },
    systems: figures.length,
    confirmed: figures.filter((f) => f.confirmed).length,
    unit,
    lowest: end(min),
    highest: end(max),
    ...(floor !== undefined ? { floor } : {}),
  };
}

/**
 * Where the median lies between the lowest and the highest figure on a logarithmic scale, 0 to 1:
 * reach and weight run over several powers of ten, and on a plain scale every median would sit at
 * the left end. Zero and below have no logarithm, so the scale then starts at the lowest figure
 * above zero and `fromZero` says that some lie before it. Undefined when there is nothing to
 * spread: one figure, or no two different ones above zero.
 */
export function medianOnLogScale(
  s: Pick<FigureSpan, "min" | "median" | "max" | "floor">,
): { at: number; fromZero: boolean } | undefined {
  if (s.floor === undefined || s.max <= s.floor) return undefined;
  const at = Math.log(Math.max(s.median, s.floor) / s.floor) / Math.log(s.max / s.floor);
  return { at, fromZero: s.min <= 0 };
}

/** The spread between the sources' figures, "" when they agree. */
export function spreadText(c: Pick<Consensus, "observedSpread" | "currency">): string {
  if (!c.observedSpread) return "";
  const { min, max } = c.observedSpread;
  if (!c.currency) return `${min}–${max}`;
  const [low, high] = [formatMoney(min, c.currency), formatMoney(max, c.currency)];
  // The same once rounded: the sources differ by less than the figures show.
  return low === high ? `≈${low}` : `${low}–${high}`;
}

/** "also 52 km" beside a figure whose own report gives other values too, "" when none does. */
export function alsoText(c: Pick<Consensus, "alsoStated">): string {
  const values = [...new Set((c.alsoStated ?? []).flatMap((a) => a.values))];
  if (!values.length) return "";
  return values.length <= 2 ? `also ${values.join(", ")}` : `also ${values.length} other values`;
}

/** One counted source's reading, with the claim that carries it. */
interface Reading {
  m: Point | Bound;
  claim: SpecClaim;
  /** Index of the claim in spec.claims. */
  index: number;
}

/** A reading on the canonical unit as an interval. An open end is infinite. */
export interface Interval {
  lo: number;
  hi: number;
}

function intervalOf(m: Point | Bound): Interval {
  // "Approximately 40" is read as the point 40, the same as "40": a source's "about" carries no
  // stated width, and inventing one would be a range no source wrote. The attribute's tolerance is
  // what absorbs the looseness, so an approximate figure disagrees with another only as far as an
  // exact one would. If a width is ever wanted it belongs in the tolerance, not here.
  if (isPoint(m)) return { lo: m.value, hi: m.value };
  return { lo: m.min ?? -Infinity, hi: m.max ?? Infinity };
}

/** A point is its value and a range its midpoint. An open bound has no central value. */
function centralOf(m: Point | Bound): number | undefined {
  if (isPoint(m)) return m.value;
  return m.min !== undefined && m.max !== undefined ? (m.min + m.max) / 2 : undefined;
}

/**
 * The value a tolerance is measured from: the median of the points and of the ranges' midpoints, the
 * higher of two. Without any it is the median of the figures the bounds name. It is the same whatever
 * order the readings come in.
 */
export function centralOfAll(intervals: readonly Interval[]): number | undefined {
  const mids = intervals.flatMap(({ lo, hi }) =>
    Number.isFinite(lo) && Number.isFinite(hi) ? [lo === hi ? lo : (lo + hi) / 2] : [],
  );
  const of = mids.length
    ? mids
    : intervals.flatMap(({ lo, hi }) => [lo, hi]).filter(Number.isFinite);
  return of.sort((a, b) => a - b)[Math.floor(of.length / 2)];
}

/** The gap between two readings: 0 when they overlap, otherwise the distance between them. */
function gapBetween(a: Interval, b: Interval): number {
  // Never NaN: a lower end is never +Infinity and an upper end is never -Infinity.
  return Math.max(0, a.lo - b.hi, b.lo - a.hi);
}

/**
 * True when some two readings are at least `tau` apart. tau is the attribute's relative tolerance
 * applied to the central value, floored by the absolute tolerance, so a median near zero does not
 * turn every small difference into a dispute. A zero gap is never a dispute, even at zero tolerance.
 */
export function disputedAt(
  intervals: readonly Interval[],
  central: number,
  tol: AttributeTolerance,
): boolean {
  if (intervals.length < 2) return false;
  const tau = Math.max(tol.rel * Math.abs(central), tol.abs);
  for (let i = 0; i < intervals.length; i++) {
    for (let j = i + 1; j < intervals.length; j++) {
      const gap = gapBetween(intervals[i]!, intervals[j]!);
      if (gap > 0 && gap >= tau) return true;
    }
  }
  return false;
}

/**
 * A source's own range or bound, kept as that source stated it. Only claims whose unit the source
 * actually wrote qualify: a bare figure read in the attribute's unit gives no canonical number a
 * reader can rely on.
 */
function explicitRangeOf(reading: Reading, semantic: string): ExplicitSourceRange | undefined {
  const { m, claim } = reading;
  if (isPoint(m)) return undefined;
  const kind = m.qualifier;
  const canonicalUnit = m.unit;
  if (!kind || kind === "exact" || kind === "approximate" || canonicalUnit === undefined) {
    return undefined;
  }
  const rawValue = claim.raw ?? String(claim.value);
  const textCarriesUnit =
    normalizeQuantityLoose(rawValue, { semantic })?.unit !== undefined ||
    parseMoney(rawValue) !== undefined ||
    parseMoneyRange(rawValue) !== undefined;
  // The unit is the one evidenced for this claim, from its value text or its quote. A unit that is
  // only on `normalized` may have been put there from the extractor's or the attribute's unit, so
  // it is never offered as what the source wrote, and a range without an evidenced unit is not
  // listed with canonical figures at all.
  const evidenced = claimSourceUnit(claim);
  const unitBasis =
    evidenced.basis === "value_text" || evidenced.basis === "quote"
      ? evidenced.basis
      : textCarriesUnit
        ? ("value_text" as const)
        : undefined;
  if (!unitBasis) return undefined;
  const rawUnit = evidenced.basis === unitBasis ? evidenced.unit : undefined;
  return {
    claimId: claimKey(claim),
    ...(claim.sourceId ? { sourceId: claim.sourceId } : {}),
    source: claim.source,
    rawValue,
    ...(rawUnit ? { rawUnit } : {}),
    kind,
    ...(m.min !== undefined ? { min: m.min } : {}),
    ...(m.max !== undefined ? { max: m.max } : {}),
    canonicalUnit,
    unitBasis,
  };
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The claims of a cluster's latest report, which speaks for it: the one published last, or read last
 * where some claim has no publication date stamped on it. Only the stamped date is used and not the
 * caller's `publishedAt`, or a page that has the posts would show another figure than one that has
 * not. The claims come in the order of what they say, the fullest wording first. Nothing here looks at
 * a claim's id: that is drawn at random when a post is read, so a figure picked by it changed when the
 * post was read again.
 */
function latestReport(cluster: readonly SpecClaim[]): SpecClaim[] {
  // A claim moved here from another attribute may lack the stamp its post's other claims carry.
  const stamps = new Map(
    cluster.flatMap((c) => (c.publishedAt ? [[reportOf(c), c.publishedAt]] : [])),
  );
  const published = cluster.map((c) => readTime(c.publishedAt ?? stamps.get(reportOf(c))));
  const dated = published.every((at) => at !== undefined);
  const later = (a: number, b: number) =>
    (dated ? published[a]! - published[b]! : compareText(cluster[a]!.date, cluster[b]!.date)) ||
    compareText(reportOf(cluster[a]!), reportOf(cluster[b]!));
  const last = cluster[cluster.map((_, k) => k).reduce((a, b) => (later(b, a) > 0 ? b : a))]!;
  const words = (c: SpecClaim) => `${String(c.value)}\u0000${c.raw ?? ""}\u0000${c.evidence ?? ""}`;
  return cluster
    .filter((c) => reportOf(c) === reportOf(last))
    .sort((a, b) => words(b).length - words(a).length || compareText(words(a), words(b)));
}

/** One figure a report gives, with every claim of the report that gives it. */
interface StatedValue {
  claims: SpecClaim[];
  /** The claim that speaks for it. */
  reading: Reading;
  /** Whether it is stated as a number or a range, not only as an open bound. */
  closed: boolean;
  /** How many different quotes state it. */
  quotes: number;
}

/** Two sources this close state one figure, as `figureVoices` counts them. */
export const SAME_FIGURE = 0.05;
/** Within one report, where the text does not show the unit of both: a rounding is one figure. */
const ROUNDING = 0.01;

/** Units a report gives a conversion for, or as one: "30 miles (50 km)", "Mach 2 (2,450 km/h)". */
const CONVERTED = new Set(["mi", "nmi", "ft", "in", "lb", "oz", "mph", "kn", "gal", "hp", "Mach"]);

const near = (a: number, b: number, share: number) =>
  a === b || Math.abs(a - b) <= share * Math.max(Math.abs(a), Math.abs(b));

/** The ends a reading names: a point or a bound its one number, a range two. */
const named = (m: Point | Bound): number[] => {
  const { lo, hi } = intervalOf(m);
  return lo === hi ? [lo] : [lo, hi].filter(Number.isFinite);
};

/** Which way an open bound points, "" for a point or a range. */
const direction = (m: Point | Bound): "≥" | "≤" | "" => {
  const { lo, hi } = intervalOf(m);
  return hi === Infinity ? "≥" : lo === -Infinity ? "≤" : "";
};

/** A reading as text, in the scale that suits it: 30 min beside 5 d, not 0.02 d. */
const readingText = (m: Point | Bound): string => {
  const [from, to] = named(m);
  const write = writer(m.unit, from!);
  return to === undefined ? direction(m) + write.one(from!) : write.span(from!, to);
};

const sameValue = (a: Point | Bound, b: Point | Bound, share: number): boolean => {
  const [x, y] = [named(a), named(b)];
  const opposite = direction(a) !== "" && direction(b) !== "" && direction(a) !== direction(b);
  return (
    !opposite &&
    (a.unit ?? "") === (b.unit ?? "") &&
    x.length === y.length &&
    x.every((n, k) => near(n, y[k]!, share))
  );
};

/** Digits that say something: 1 for "100", 4 for the converted 99.78. */
const significant = (n: number) =>
  String(round(n))
    .replace(/[-.]/g, "")
    .replace(/^0+|0+$/g, "").length;

/**
 * The different figures among one report's readings. A conversion the report wrote beside the figure
 * is rounded, so such a pair is one figure up to 5 % apart. Two numbers in the units of one system are
 * two figures unless they are equal: 720 and 725 km/h, 9,600 m and 10 km.
 */
function statedValues(readings: readonly Reading[]): StatedValue[] {
  const units = new Map(readings.map((r) => [r, claimSourceUnit(r.claim).unit]));
  const same = (a: Reading, b: Reading) => {
    const [x, y] = [units.get(a), units.get(b)];
    const share = !x || !y ? ROUNDING : CONVERTED.has(x) !== CONVERTED.has(y) ? SAME_FIGURE : 1e-6;
    return sameValue(a.m, b.m, share);
  };
  const groups: Reading[][] = [];
  for (const r of [...readings].sort((a, b) => named(b.m)[0]! - named(a.m)[0]!)) {
    const group = groups.find((g) => g.every((x) => same(x, r)));
    if (group) group.push(r);
    else groups.push([r]);
  }
  // "Over 1,500 km" beside "1,500 km" is the same words, one of them cut short: the bound speaks. Of
  // two spellings of a number the rounder one does, as "100" beside the converted 99.78.
  const rank = (r: Reading) => [
    direction(r.m) ? 0 : 1,
    named(r.m).reduce((sum, n) => sum + significant(n), 0),
  ];
  return groups.map((g) => ({
    claims: g.map((r) => r.claim),
    reading: g.reduce((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      return (y[0]! - x[0]! || y[1]! - x[1]!) < 0 ? b : a;
    }),
    closed: g.some((r) => !direction(r.m)),
    quotes: new Set(g.map((r) => r.claim.evidence ?? "")).size,
  }));
}

/**
 * The value that speaks for a report that gives several ("87 km from a fighter, 52 km from a drone"),
 * by a fixed order: in the attribute's own unit, stated by most other sources, a number before an open bound, by most quotes of the
 * report itself, and then the highest, since the figures are mostly maxima (the lowest of a minimum).
 * The others are kept in `Consensus.alsoStated`. The order makes the figure stay the same, it does not
 * make it right: in 36 cases read against their posts on 2026-12-29 it chose a right value in 21, as
 * the random pick before it did. A span over all the values was tried and dropped the same day: 27 of
 * 50 had an end that belonged to another system or measure.
 */
function speakingValue(
  values: readonly StatedValue[],
  others: readonly (readonly StatedValue[])[],
  unit: string | undefined,
  lowest: boolean,
): StatedValue | undefined {
  const rank = ({ reading: { m }, closed, quotes }: StatedValue) => {
    const top = Math.max(...named(m));
    return [
      unit !== undefined && m.unit === unit ? 1 : 0,
      others.filter((o) => o.some((v) => sameValue(v.reading.m, m, SAME_FIGURE))).length,
      closed ? 1 : 0,
      quotes,
      lowest ? -top : top,
    ];
  };
  const before = (a: StatedValue, b: StatedValue) => {
    const [x, y] = [rank(a), rank(b)];
    const k = x.findIndex((n, at) => n !== y[at]);
    return k === -1 ? 0 : y[k]! - x[k]!;
  };
  return [...values].sort(before)[0];
}

/**
 * The consensus of one attribute. Claims whose unit nothing evidences are left out of the figures
 * and counted in `heldBack` (unit-policy.ts).
 */
export function consensus(spec: SpecAttribute, opts: ConsensusOptions = {}): Consensus {
  return readFigure(spec, opts).figure;
}

/**
 * The consensus with the sources it counted. They come out of the one count, so there are always as
 * many of them as `figure.sources` says.
 */
export function readFigure(
  spec: SpecAttribute,
  opts: ConsensusOptions = {},
): { figure: Consensus; sources: CountedSource[]; leftOut: SpecClaim[] } {
  const trace: Trace = { observations: [], counted: [] };
  // Both regimes use the same eligibility checks and original claim indices.
  const { counted, unconfirmed, left: leftOut } = countedClaims(spec);
  const left = leftOut.length;
  const usable = counted.filter(({ claim }) => feedsNumbers(unitStanding(spec, claim)));
  const heldBack = counted.length - usable.length;
  let c = aggregate(spec, usable, heldBack, trace);
  let sources = trace.counted;
  // A dispute between an earlier and a later regime is a change: the later one speaks.
  const step = c.disputed ? stepChangeOf(spec, trace, opts) : undefined;
  if (step) {
    const later: Trace = { observations: [], counted: [] };
    c = { ...aggregate(spec, usable, heldBack, later, step.exclude), stepChange: step.change };
    sources = later.counted;
  }
  const { interestOf } = opts;
  if (interestOf) {
    const interests = sources.map((s) => interestOfCluster(s.claims, interestOf));
    sources = sources.map((s, i) => ({ ...s, interest: interests[i]! }));
    c = { ...c, support: supportOf(interests) };
  }
  const flags: Pick<Consensus, "unconfirmed" | "unconfirmedClaims"> = {
    ...(unconfirmed ? { unconfirmed: true } : {}),
    ...(left > 0 ? { unconfirmedClaims: left } : {}),
  };
  const held = c.heldBack === undefined && heldBack > 0 ? { heldBack } : {};
  return { figure: { ...c, ...held, ...flags }, sources, leftOut };
}

/**
 * The claims that feed the figures, with their index in `spec.claims`. A claim the checks left
 * uncertain never adds to a confirmed value or to its source count: while anything in the spec is
 * confirmed, the uncertain ones are left out (`left`). A spec with nothing
 * confirmed keeps them, and `unconfirmed` says every one of them is uncertain. Starting data
 * speaks only while no report does: whatever a report's grade, it says more than a figure nobody
 * can show the origin of. A report whose unit nothing evidences gives no figure to put in its place.
 */
function countedClaims(spec: SpecAttribute): {
  counted: { claim: SpecClaim; i: number }[];
  unconfirmed: boolean;
  left: SpecClaim[];
} {
  const all = spec.claims.flatMap((claim, i) => (claimCounts(claim) ? [{ claim, i }] : []));
  const reported = all.filter(({ claim }) => !withoutReport(claim));
  const gives = reported.some(({ claim }) => feedsNumbers(unitStanding(spec, claim)));
  const counted = gives ? reported : all;
  const grades = counted.map(({ claim }) => claimGrade(claim));
  const without = (kept: typeof all) => {
    const at = new Set(kept.map(({ i }) => i));
    return all.filter(({ i }) => !at.has(i)).map(({ claim }) => claim);
  };
  if (grades.includes("confirmed")) {
    const kept = counted.filter((_, k) => grades[k] !== "unconfirmed");
    return { counted: kept, unconfirmed: false, left: without(kept) };
  }
  const allUncertain = counted.length > 0 && grades.every((g) => g === "unconfirmed");
  return { counted, unconfirmed: allUncertain, left: without(counted) };
}

/** What aggregate() saw, for the step-change check: each counted source with its whole cluster. */
interface Trace {
  observations: { reading: Reading; cluster: SpecClaim[] }[];
  /** Every counted source, as aggregate() counted them. */
  counted: CountedSource[];
}

/** What is shown when every counted claim is one whose unit nothing shows. */
export const UNIT_UNKNOWN = "unit unknown";

/**
 * One of the sources a figure's count is made of (`Consensus.sources`), with every claim that counts
 * as it. More than one report or outlet is one source when `whyOneSource` says why.
 */
export interface CountedSource {
  claims: SpecClaim[];
  /** What it gives, as its latest report states it. */
  value: string;
  /** The claims of that report that give `value`; the others of `claims` may give something else. */
  speaking: SpecClaim[];
  /**
   * "figure": the figure shown, or within the 5 % two sources may round apart. "other": another value,
   * a range or a bound, which is not a contradiction: it may be for another version or condition.
   * "wording": words nothing can compare with the figure ("tanker" beside "air refueling", ">1,000"
   * without a unit beside "2500 km").
   */
  gives: "figure" | "other" | "wording";
  /** Whose word it is, when the caller said (`ConsensusOptions.interestOf`). */
  interest?: SourceInterest;
}

/**
 * A source's interest is its cluster's: a text one outlet wrote and another reposted speaks for the
 * original, so an own-side claim anywhere in a cluster makes the cluster own-side.
 */
function interestOfCluster(
  cluster: readonly SpecClaim[],
  interestOf: (claim: SpecClaim) => SourceInterest,
): SourceInterest {
  const seen = cluster.map(interestOf);
  return seen.includes("own_side")
    ? "own_side"
    : seen.includes("third_party")
      ? "third_party"
      : "unknown";
}

function supportOf(interests: readonly SourceInterest[]): FigureSupport {
  const n = { own_side: 0, third_party: 0, unknown: 0 };
  for (const interest of interests) n[interest]++;
  return {
    independent: interests.length,
    thirdParty: n.third_party,
    ownSide: n.own_side,
    unknown: n.unknown,
    ownSideOnly: n.own_side > 0 && n.third_party === 0,
  };
}

function stepChangeOf(
  spec: SpecAttribute,
  trace: Trace,
  opts: ConsensusOptions,
): { change: StepChange; exclude: ReadonlySet<SpecClaim> } | undefined {
  const obs = trace.observations;
  // A range or bound has no single date-able figure to compare; any one among the sources keeps
  // the dispute as it is.
  const points = obs.flatMap((o) => (isPoint(o.reading.m) ? [o.reading.m] : []));
  if (points.length !== obs.length) return undefined;
  const semantic = spec.semantic ?? semanticKeyFor(spec.key, spec.label);
  const split = findStepChange(
    obs.map((o, i) => ({
      value: points[i]!.value,
      at: claimTime(o.reading.claim, opts.publishedAt),
    })),
    toleranceFor(semantic),
  );
  if (!split) return undefined;
  const current = points[split.later[0]!]!;
  const previousValue = medianOfValues(split.earlier.map((i) => points[i]!.value));
  const currentValue = medianOfValues(split.later.map((i) => points[i]!.value));
  const unit = targetUnit(spec) ?? current.unit ?? spec.unit;
  const shown = writer(unit, currentValue).one;
  return {
    change: {
      current: { value: currentValue, display: shown(currentValue) },
      previous: { value: previousValue, display: shown(previousValue) },
      since: new Date(split.since).toISOString(),
      previousUntil: new Date(split.previousUntil).toISOString(),
      sources: { current: split.later.length, previous: split.earlier.length },
    },
    exclude: new Set(split.earlier.flatMap((i) => obs[i]!.cluster)),
  };
}

const medianOfValues = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

function aggregate(
  spec: SpecAttribute,
  usable: ReturnType<typeof countedClaims>["counted"],
  heldBack: number,
  trace: Trace,
  exclude?: ReadonlySet<SpecClaim>,
): Consensus {
  // An adjudicated "outlier" or an analyst-rejected claim stays on the record (the report said
  // what it said) but no longer feeds the aggregate: one rejected figure must not drag the
  // median into a dispute. Kept claims carry their original index, so consensus().outliers
  // still points into spec.claims.
  // A claim whose extractor unit and source text name different units has no trustworthy figure:
  // it stays on the record (and fails the unit check) but is never aggregated.
  // Nor is a figure whose unit nothing evidences ("105" under a kg attribute): it is held back and
  // counted in `heldBack`, so a reader sees "unit unknown" instead of a number that may be off by
  // a factor of 2.2 (unit-policy.ts).
  // `exclude` is the earlier regime of a step change: on record, not part of the current figure.
  const kept = exclude ? usable.filter(({ claim }) => !exclude.has(claim)) : usable;
  if (kept.length === 0 && heldBack > 0)
    return {
      display: UNIT_UNKNOWN,
      sources: 0,
      disputed: false,
      confidence: "low",
      heldBack,
    };
  const indexOf = new Map<SpecClaim, number>(kept.map(({ claim, i }) => [claim, i]));
  // One observation per outlet or repost cluster, stated by the cluster's latest report. An outlet
  // that restated its figure counts once, with the restated figure; a wire text carried by two
  // outlets counts once, whatever figure each of them printed.
  const clusters = clusterObservations(kept.map(({ claim }) => claim));
  // Nothing but starting data: its figures are shown, each as it is, and none is a source.
  const readingsOf = (claim: SpecClaim): Reading[] => {
    const index = indexOf.get(claim)!;
    // A corrected reading is already in the spec's unit (rawPoint is what it was derived from).
    const fixed = correctedPoint(claim);
    const m = fixed ? { ...fixed, claimIndex: index } : measurement(spec, claim, index);
    return m ? [{ m, claim, index }] : [];
  };
  const semantic = spec.semantic ?? semanticKeyFor(spec.key, spec.label);
  const reports = (clusters.length ? clusters : kept.map(({ claim }) => [claim])).map((cluster) => {
    const said = latestReport(cluster);
    return { cluster, said, values: statedValues(said.flatMap(readingsOf)) };
  });
  const observed = reports.map(({ cluster, said, values }, at) => {
    const others = reports.filter((_, k) => k !== at).map((r) => r.values);
    const speaks = speakingValue(values, others, targetUnit(spec), /[._]min$/.test(semantic));
    return { claim: speaks?.reading.claim ?? said[0]!, speaks, values, said, cluster };
  });
  const sources = clusters.length;
  // Starting data is shown as a figure and is nobody's word: `observed` has it, the count has not.
  const count = (gives: (o: (typeof observed)[number]) => Omit<CountedSource, "claims">) => {
    trace.counted = clusters.length
      ? observed.map((o) => ({ claims: o.cluster, ...gives(o) }))
      : [];
  };
  const readings: Reading[] = observed.flatMap(({ speaks }) => (speaks ? [speaks.reading] : []));
  // Prices in two currencies have no common scale without an exchange rate: a median of SEK and
  // USD is neither. A price that cannot be read ("40 million rupees") may be just such a
  // second currency, so it does not drop out silently either. Such a row keeps the sources'
  // own wording.
  const unreadablePrices =
    semantic === "cost.unit" &&
    (readings.length < observed.length || new Set(readings.map((r) => r.m.unit ?? "")).size > 1);
  const readable = unreadablePrices ? [] : readings;
  // Only a spec whose every source could be read is a candidate for a step change.
  if (!unreadablePrices && readings.length === observed.length)
    trace.observations = readings.map((reading) => ({
      reading,
      cluster: observed.find((o) => o.claim === reading.claim)!.cluster,
    }));
  // Each source's own range or bound is shown per source, never merged into one range.
  const explicitRanges = readings.flatMap((r) => {
    const entry = explicitRangeOf(r, semantic);
    return entry ? [entry] : [];
  });
  const explicit = explicitRanges.length ? { explicitRanges } : {};

  if (readable.length === 0) {
    const counts = new Map<string, number>();
    // A report with several wordings speaks for each of them.
    for (const { said } of observed)
      for (const words of new Set(said.map((c) => String(c.value))))
        counts.set(words, (counts.get(words) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const agree = top ? top[1] / observed.length : 0;
    // The wording a source used, with the money in it written as everywhere else. A bare price
    // takes the currency its own quote gives it; the attribute's may be another source's.
    const quoted = observed.flatMap((o) => o.said).find((c) => String(c.value) === top?.[0]);
    const written = (claim: SpecClaim) =>
      formatMoneyText(
        String(claim.value),
        semantic === "cost.unit"
          ? {
              currency: readingsOf(claim)[0]?.m.unit ?? spec.unit,
              evidence: claim.evidence,
              price: true,
            }
          : {},
      );
    count(({ said }) => {
      const same = said.find((c) => String(c.value) === top?.[0]);
      const speaks = same ?? said[0]!;
      return {
        value: written(speaks),
        speaking: said.filter((c) => String(c.value) === String(speaks.value)),
        // Two prices that could be read are two values, in one currency or in two.
        gives: same ? "figure" : readingsOf(speaks).length ? "other" : "wording",
      };
    });
    return {
      display: quoted ? written(quoted) : "—",
      sources,
      disputed: agree < 0.6 && sources > 1,
      confidence: sources >= 3 && agree > 0.6 ? "high" : sources >= 2 ? "medium" : "low",
      ...explicit,
    };
  }

  const pointReadings = readable.filter((r): r is Reading & { m: Point } => isPoint(r.m));
  const hasPoints = pointReadings.length > 0;
  const intervals = readable.map((r) => intervalOf(r.m));
  const mids = readable.flatMap((r) => {
    const c = centralOf(r.m);
    return c === undefined ? [] : [c];
  });
  const central = centralOfAll(intervals)!;

  // The envelope over every reading, kept for compatibility. It is never a source's range.
  const finiteLows = intervals.map((iv) => iv.lo).filter(Number.isFinite);
  const finiteHighs = intervals.map((iv) => iv.hi).filter(Number.isFinite);
  const envMin = finiteLows.length ? Math.min(...finiteLows) : undefined;
  const envMax = finiteHighs.length ? Math.max(...finiteHighs) : undefined;

  const disputed = sources > 0 && disputedAt(intervals, central, toleranceFor(semantic));
  const unit = hasPoints
    ? (targetUnit(spec) ?? pointReadings.find((r) => r.m.unit)?.m.unit ?? spec.unit)
    : readable.find((r) => r.m.unit)?.m.unit;
  const { currency, one, span } = writer(
    unit,
    hasPoints || disputed || mids.length > 0 ? central : (envMax ?? envMin ?? 0),
  );
  const money = currency ? { currency } : {};
  // What is shown is something a source said, or a central figure. The envelope over several
  // readings ("20–40 kW" out of 20–35 and 25–40, "20–100 km" out of "at least 20" and "up to 100")
  // is a span no source stated, so it is never the display:
  //  - one reading, or readings that are all the same interval: that interval as it was written;
  //  - several readings with a point or a range among them: the central value, each source's own
  //    range staying in `explicitRanges`;
  //  - bounds only: the loosest lower and the loosest upper bound a source stated, as two separate
  //    statements ("≥20 · ≤100"), never as a span.
  // A dispute is shown by its flag.
  const sameInterval = intervals.every(
    (iv) => iv.lo === intervals[0]!.lo && iv.hi === intervals[0]!.hi,
  );
  const lowerBounds = intervals.filter((iv) => Number.isFinite(iv.lo) && !Number.isFinite(iv.hi));
  const upperBounds = intervals.filter((iv) => !Number.isFinite(iv.lo) && Number.isFinite(iv.hi));
  const loosestLower = lowerBounds.length ? Math.min(...lowerBounds.map((iv) => iv.lo)) : undefined;
  const loosestUpper = upperBounds.length ? Math.max(...upperBounds.map((iv) => iv.hi)) : undefined;
  const boundsOnly = !hasPoints && mids.length === 0;
  const asWritten = () =>
    envMin !== undefined && envMax !== undefined
      ? span(envMin, envMax)
      : envMax !== undefined
        ? `≤${one(envMax)}`
        : envMin !== undefined
          ? `≥${one(envMin)}`
          : "—";
  const display = hasPoints
    ? one(central)
    : readable.length === 1 || sameInterval
      ? asWritten()
      : boundsOnly
        ? loosestLower !== undefined && loosestUpper !== undefined
          ? `≥${one(loosestLower)} · ≤${one(loosestUpper)}`
          : asWritten()
        : one(central);

  const isShown = (m: Point | Bound): boolean => {
    if (readable.length === 1 || (!hasPoints && sameInterval)) return true;
    const { lo, hi } = intervalOf(m);
    if (boundsOnly)
      return Number.isFinite(lo) ? lo === loosestLower : Number.isFinite(hi) && hi === loosestUpper;
    return isPoint(m) && (m.unit ?? unit) === unit && near(m.value, central, SAME_FIGURE);
  };
  count(({ said, speaks }) =>
    speaks
      ? {
          value: readingText(speaks.reading.m),
          speaking: speaks.claims,
          gives: isShown(speaks.reading.m) ? "figure" : "other",
        }
      : {
          value: String(said[0]!.value),
          speaking: said.filter((c) => String(c.value) === String(said[0]!.value)),
          gives: "wording",
        },
  );

  const alsoStated = observed.flatMap(({ claim, speaks, values }) => {
    const rest = values
      .filter((v) => v !== speaks)
      .map(({ reading: { m } }) => m)
      .sort((a, b) => compareText(a.unit ?? "", b.unit ?? "") || named(a)[0]! - named(b)[0]!)
      .map(readingText)
      // What is shown already is no other value.
      .filter((text) => text !== display);
    return rest.length ? [{ source: claim.source, values: rest }] : [];
  });
  const also = alsoStated.length ? { alsoStated } : {};

  if (!hasPoints) {
    // "At least 100" with "up to 10" would put the lower figure above the higher one.
    const lo = envMin !== undefined && envMax !== undefined ? Math.min(envMin, envMax) : envMin;
    const hi = envMin !== undefined && envMax !== undefined ? Math.max(envMin, envMax) : envMax;
    return {
      display,
      ...(lo !== undefined ? { min: lo } : {}),
      ...(hi !== undefined ? { max: hi } : {}),
      ...(mids.length ? { median: central } : {}),
      ...(unit ? { unit } : {}),
      sources,
      disputed,
      confidence: "low",
      ...money,
      ...explicit,
      ...also,
    };
  }

  // The spread and the outliers are about the point readings, as they always were.
  const pointValues = pointReadings.map((r) => r.m.value);
  const pointSorted = [...pointValues].sort((a, b) => a - b);
  const pointMin = pointSorted[0]!;
  const pointMax = pointSorted[pointSorted.length - 1]!;
  const pointMedian = pointSorted[Math.floor(pointSorted.length / 2)]!;
  const spread = pointMedian ? (pointMax - pointMin) / Math.abs(pointMedian) : 0;
  const confidence = disputed
    ? "low"
    : sources >= 3 && spread < 0.25
      ? "high"
      : sources >= 2 && spread < 0.6
        ? "medium"
        : "low";
  const outliers = pointReadings
    .filter((r) => central !== 0 && Math.abs(r.m.value - central) / Math.abs(central) >= 0.6)
    .map((r) => r.index);
  // Separate from the envelope: the spread between point readings alone, so a reader can see how
  // far the point sources differ without a range or bound being taken for a source's own figure.
  const observedSpread =
    pointValues.length >= 2 && pointMin !== pointMax ? { min: pointMin, max: pointMax } : undefined;
  return {
    display,
    min: envMin!,
    max: envMax!,
    median: central,
    ...(unit ? { unit } : {}),
    spreadPct: spread,
    ...(outliers.length ? { outliers } : {}),
    ...(observedSpread ? { observedSpread } : {}),
    ...money,
    ...explicit,
    ...also,
    sources,
    disputed,
    confidence,
  };
}
