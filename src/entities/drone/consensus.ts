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
import { clusterObservations } from "./verification-sources";
import { withoutReport } from "./starting-data";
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

/** The range or bound one source stated: "≤€455,000", "20–35 kW". */
export function sourceRangeText(r: ExplicitSourceRange): string {
  const currency = currencyCode(r.canonicalUnit);
  const n = (v: number) => (currency ? formatMoney(v, currency) : `${v}`);
  const figure =
    r.min !== undefined && r.max !== undefined
      ? `${n(r.min)}–${n(r.max)}`
      : r.max !== undefined
        ? `≤${n(r.max)}`
        : `≥${n(r.min!)}`;
  return currency ? figure : `${figure} ${displayUnit(r.canonicalUnit)}`;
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

/**
 * Whether `a` speaks for its cluster instead of `b`: the later claim, and for the same date a
 * fixed order (key, then source), so the representative never depends on the order claims are stored.
 */
function supersedes(a: SpecClaim, b: SpecClaim): boolean {
  if (a.date !== b.date) return a.date > b.date;
  const ka = claimKey(a);
  const kb = claimKey(b);
  if (ka !== kb) return ka > kb;
  return a.source > b.source;
}

/**
 * The consensus of one attribute. Claims whose unit nothing evidences are left out of the figures
 * and counted in `heldBack` (unit-policy.ts).
 */
export function consensus(spec: SpecAttribute, opts: ConsensusOptions = {}): Consensus {
  const trace: Trace = { observations: [], clusters: [] };
  // Both regimes use the same eligibility checks and original claim indices.
  const { counted, unconfirmed, left } = countedClaims(spec);
  const usable = counted.filter(({ claim }) => feedsNumbers(unitStanding(spec, claim)));
  const heldBack = counted.length - usable.length;
  let c = aggregate(spec, usable, heldBack, trace);
  let backing = trace.clusters;
  // A dispute between an earlier and a later regime is a change: the later one speaks.
  const step = c.disputed ? stepChangeOf(spec, trace, opts) : undefined;
  if (step) {
    const later: Trace = { observations: [], clusters: [] };
    c = { ...aggregate(spec, usable, heldBack, later, step.exclude), stepChange: step.change };
    backing = later.clusters;
  }
  if (opts.interestOf) c = { ...c, support: supportOf(backing, opts.interestOf) };
  const flags: Pick<Consensus, "unconfirmed" | "unconfirmedClaims"> = {
    ...(unconfirmed ? { unconfirmed: true } : {}),
    ...(left > 0 ? { unconfirmedClaims: left } : {}),
  };
  if (c.heldBack !== undefined) return { ...c, ...flags };
  return heldBack > 0 ? { ...c, heldBack, ...flags } : { ...c, ...flags };
}

/**
 * The claims that feed the figures, with their index in `spec.claims`. A claim the checks left
 * uncertain never adds to a confirmed value or to its source count: while anything in the spec is
 * confirmed, the uncertain ones are left out (and counted in `left`). A spec with nothing
 * confirmed keeps them, and `unconfirmed` says every one of them is uncertain. Starting data
 * speaks only while no report does: whatever a report's grade, it says more than a figure nobody
 * can show the origin of. A report whose unit nothing evidences gives no figure to put in its place.
 */
function countedClaims(spec: SpecAttribute): {
  counted: { claim: SpecClaim; i: number }[];
  unconfirmed: boolean;
  left: number;
} {
  const all = spec.claims.flatMap((claim, i) => (claimCounts(claim) ? [{ claim, i }] : []));
  const reported = all.filter(({ claim }) => !withoutReport(claim));
  const gives = reported.some(({ claim }) => feedsNumbers(unitStanding(spec, claim)));
  const counted = gives ? reported : all;
  const grades = counted.map(({ claim }) => claimGrade(claim));
  if (grades.includes("confirmed")) {
    const kept = counted.filter((_, k) => grades[k] !== "unconfirmed");
    return { counted: kept, unconfirmed: false, left: all.length - kept.length };
  }
  const allUncertain = counted.length > 0 && grades.every((g) => g === "unconfirmed");
  return { counted, unconfirmed: allUncertain, left: all.length - counted.length };
}

/** What aggregate() saw, for the step-change check: each counted source with its whole cluster. */
interface Trace {
  observations: { reading: Reading; cluster: SpecClaim[] }[];
  /** Every counted source's claims, one cluster each, as aggregate() counted them. */
  clusters: SpecClaim[][];
}

/**
 * A source's interest is its cluster's: a text one outlet wrote and another reposted speaks for the
 * original, so an own-side claim anywhere in a cluster makes the cluster own-side.
 */
function supportOf(
  clusters: readonly SpecClaim[][],
  interestOf: (claim: SpecClaim) => SourceInterest,
): FigureSupport {
  const n = { own_side: 0, third_party: 0, unknown: 0 };
  for (const cluster of clusters) {
    const seen = cluster.map(interestOf);
    n[
      seen.includes("own_side")
        ? "own_side"
        : seen.includes("third_party")
          ? "third_party"
          : "unknown"
    ]++;
  }
  return {
    independent: clusters.length,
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
      display: "unit unknown",
      sources: 0,
      disputed: false,
      confidence: "low",
      heldBack,
    };
  const indexOf = new Map<SpecClaim, number>(kept.map(({ claim, i }) => [claim, i]));
  // One observation per outlet or repost cluster, stated by the cluster's latest claim. An outlet
  // that restated its figure counts once, with the restated figure; a wire text carried by two
  // outlets counts once, whatever figure each of them printed.
  const clusters = clusterObservations(kept.map(({ claim }) => claim));
  // Nothing but starting data: its figures are shown, each as it is, and none is a source.
  const observed = (clusters.length ? clusters : kept.map(({ claim }) => [claim])).map(
    (cluster) => {
      const claim = cluster.reduce((latest, c) => (supersedes(c, latest) ? c : latest));
      return { claim, index: indexOf.get(claim)!, cluster };
    },
  );
  const sources = clusters.length;
  trace.clusters = clusters;
  const readings: Reading[] = observed.flatMap(({ claim, index }) => {
    // A corrected reading is already in the spec's unit (rawPoint is what it was derived from).
    const fixed = correctedPoint(claim);
    const m = fixed ? { ...fixed, claimIndex: index } : measurement(spec, claim, index);
    return m ? [{ m, claim, index }] : [];
  });
  const semantic = spec.semantic ?? semanticKeyFor(spec.key, spec.label);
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
    observed.forEach(({ claim }) =>
      counts.set(String(claim.value), (counts.get(String(claim.value)) ?? 0) + 1),
    );
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const agree = top ? top[1] / observed.length : 0;
    // The wording a source used, with the money in it written as everywhere else. A bare price
    // takes the currency its own quote gives it; the attribute's may be another source's.
    const quoted = observed.find(({ claim }) => String(claim.value) === top?.[0])?.claim;
    const read = readings.find((r) => r.claim === quoted)?.m.unit ?? spec.unit;
    const words = top
      ? formatMoneyText(
          top[0],
          semantic === "cost.unit"
            ? {
                currency: read,
                evidence: quoted?.evidence,
                price: true,
              }
            : {},
        )
      : "—";
    return {
      display: words,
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
  mids.sort((a, b) => a - b);
  // Without a point or a range there is no median; the central value of a bound-only group is the
  // median of the figures its bounds name, which is what the tolerance is measured from.
  const endpoints = intervals
    .flatMap((iv) => [iv.lo, iv.hi])
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const central = mids.length
    ? mids[Math.floor(mids.length / 2)]!
    : endpoints[Math.floor(endpoints.length / 2)]!;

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
    sources,
    disputed,
    confidence,
  };
}
