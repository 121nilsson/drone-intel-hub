import { ANALYST_SOURCE, isSearchOnly } from "./claim-review";
import { rawPoint } from "./consensus";
import { attributeSemantic } from "./spec-engine";
import { withoutReport } from "./starting-data";
import { convert, normalizeQuantityLoose } from "@/entities/normalization/units";
import type { AutoCorrection, FlightProfile, SpecAttribute, SpecClaim } from "./types";

/**
 * Deterministic correction of single claims, without waiting for a dispute and without a model.
 * Two things are recognisably wrong with a figure on its own:
 *
 * - a UNIT SLIP: the reading sits off what the other sources agree on by exactly the factor
 *   between two units (40 "km" against 40 000 m elsewhere is ×1000; 30 "km/h" against 108 is the
 *   ×3.6 of m/s). A coincidental ratio that close to a conversion factor is rare; a slip is not.
 * - an IMPLAUSIBLE figure: outside what any system of this kind can do (a 40 000 km FPV range).
 *   With no other sources to compare against, a figure ×1000 out of bounds whose ÷1000 lands
 *   inside is read as a unit slip as well - the m/km and g/kg slips are the common ones.
 *
 * Detection only proposes. Whether a proposal is applied is decided elsewhere, from how often
 * analysts have agreed with that kind of correction (shared/infra/ingest/auto-correct.ts).
 */

/**
 * Factors a reading slips by, per unit consensus measures in. The first is the most common slip,
 * the only one tried against bounds alone.
 */
export const UNIT_SLIPS: Readonly<Record<string, readonly number[]>> = {
  // m read as km; miles; nautical miles; feet read as metres (altitudes).
  km: [1000, 1.609344, 1.852, 3.28084],
  // m/s read as km/h; mph; knots.
  "km/h": [3.6, 1.609344, 1.852],
  // g read as kg; pounds.
  kg: [1000, 2.20462],
  // hours read as minutes.
  min: [60],
  // mm, cm, feet.
  m: [1000, 100, 3.28084],
  // A calibre in metres ("70 m" for a 70 mm rocket).
  mm: [1000],
  // kW, horsepower.
  W: [1000, 745.7],
};

/** Others within this of their median agree; a claim within it of theirs agrees with them. */
export const AGREEMENT_SPREAD = 0.25;
/** How close the ratio must come to a factor to be read as a slip. */
export const SLIP_TOLERANCE = 0.04;
/** Distinct other sources that must agree before their figure can correct one claim. */
export const MIN_AGREEING_SOURCES = 2;

export interface Bounds {
  min: number;
  max: number;
  unit: string;
}

const RANGE: Bounds = { min: 0.1, max: 25_000, unit: "km" };
const SPEED: Bounds = { min: 1, max: 4_000, unit: "km/h" };
// A sea-skimming loitering munition flies at a few metres (the GQM-163 Coyote cruises at
// 9.1 m), so the floor sits at a metre: below that a system is not flying, and a figure that
// low is a misreading.
const ALTITUDE: Bounds = { min: 0.001, max: 35, unit: "km" };
const WEIGHT: Bounds = { min: 0.02, max: 60_000, unit: "kg" };
const PAYLOAD: Bounds = { min: 0.005, max: 20_000, unit: "kg" };
const ENDURANCE: Bounds = { min: 1, max: 100_000, unit: "min" };
// What a system reaches, detects or links over, not how far it flies: a net gun engages at 10 m,
// an early-warning radar sees 2 500 km, so the floor is a metre and the ceiling the flight range's.
const REACH: Bounds = { min: 0.001, max: 25_000, unit: "km" };
// The largest unmanned vessels are 45-80 m (XXLUUV, MEC 80), a HAPS wing under 80 m; a figure in
// the hundreds or thousands of metres is a misread "1.135 m", which the ×1000 slip then corrects.
const LENGTH: Bounds = { min: 0.02, max: 300, unit: "m" };
const SPAN: Bounds = { min: 0.02, max: 100, unit: "m" };
// Interceptors are quoted at target altitudes in the hundreds of kilometres (THAAD 150 km), and
// exo-atmospheric ones higher.
const TARGET_ALTITUDE: Bounds = { min: 0.001, max: 2_500, unit: "km" };

/**
 * What no unmanned system in the catalog's scope does, per measurement. Deliberately generous:
 * a bound only has to catch the absurd, and a class-specific limit would wrongly flag the long
 * tail (a HALE drone's 20 000 km, a solar glider's 60-day endurance). Minimums only on
 * measurements where a tiny figure is a misreading, not a short-range system.
 */
export const PLAUSIBLE: Readonly<Record<string, Bounds>> = {
  "range.max": RANGE,
  "range.operational": RANGE,
  "range.combat": RANGE,
  "range.combat_radius": RANGE,
  "range.ferry": RANGE,
  "speed.max": SPEED,
  "speed.cruise": SPEED,
  "speed.stated": SPEED,
  "speed.dive": SPEED,
  "altitude.max": ALTITUDE,
  "altitude.service_ceiling": ALTITUDE,
  "weight.mtow": WEIGHT,
  "weight.launch": WEIGHT,
  "weight.empty": WEIGHT,
  "weight.total": WEIGHT,
  "payload.capacity": PAYLOAD,
  "payload.mass": PAYLOAD,
  "payload.warhead": PAYLOAD,
  endurance: ENDURANCE,
  "endurance.flight": ENDURANCE,
  "range.engagement": REACH,
  "range.detection": REACH,
  "range.link": REACH,
  "range.remote_control": REACH,
  "range.fiber_spool": REACH,
  "range.min": REACH,
  "dimension.length": LENGTH,
  "dimension.wingspan": SPAN,
  "dimension.width": SPAN,
  "dimension.height": { min: 0.01, max: 60, unit: "m" },
  "dimension.diameter": { min: 0.005, max: 30, unit: "m" },
  // From a 5.56 mm round to a heavyweight torpedo's tube and beyond (Poseidon is about 2 m).
  "dimension.caliber": { min: 4, max: 2_000, unit: "mm" },
  "altitude.target_max": TARGET_ALTITUDE,
  "altitude.target_min": TARGET_ALTITUDE,
  // Reentry vehicles a defence is quoted against reach Mach 25.
  "speed.target_max": { min: 1, max: 35_000, unit: "km/h" },
  // From a dazzler's watts to megawatt-class programmes.
  "power.laser": { min: 1, max: 10_000_000, unit: "W" },
};

/**
 * A ballistic missile is the one class the generous bounds above get wrong in both directions: it
 * flies at Mach 5-25 and peaks at hundreds of kilometres (an RM-48U at Mach 4-6 is 4 900-7 400
 * km/h), and it is never subsonic or a few hundred metres up. The profile (Drone.flightProfile) is set by an
 * analyst, or by the flight-profile loop when independent sources call the entry a ballistic
 * missile (flight-profile-class.ts): never a guess from wording near a name.
 * Measurements not listed keep the general bound.
 */
const BALLISTIC: Readonly<Record<string, Bounds>> = {
  "range.max": { min: 5, max: 25_000, unit: "km" },
  "range.operational": { min: 5, max: 25_000, unit: "km" },
  "speed.max": { min: 1_000, max: 35_000, unit: "km/h" },
  "speed.cruise": { min: 1_000, max: 35_000, unit: "km/h" },
  "speed.stated": { min: 1_000, max: 35_000, unit: "km/h" },
  "speed.dive": { min: 1_000, max: 35_000, unit: "km/h" },
  // Apogee: a sounding-rocket path, not an aircraft's ceiling.
  "altitude.max": { min: 1, max: 2_000, unit: "km" },
  "altitude.service_ceiling": { min: 1, max: 2_000, unit: "km" },
  // A tactical missile to an ICBM with its throw weight (Sarmat launches at about 208 t).
  "weight.mtow": { min: 100, max: 250_000, unit: "kg" },
  "weight.launch": { min: 100, max: 250_000, unit: "kg" },
  "weight.total": { min: 100, max: 250_000, unit: "kg" },
};

/** The bounds a measurement is held to: the profile's own when it has one, else the general. */
export function plausibleBounds(semantic: string, profile?: FlightProfile): Bounds | undefined {
  return (profile === "ballistic" ? BALLISTIC[semantic] : undefined) ?? PLAUSIBLE[semantic];
}

const clean = (n: number) => Number(n.toPrecision(6));

/**
 * A claim another claim can be measured against: one nobody has ruled out, and not itself a
 * correction, so one corrected figure cannot vouch for the next. Starting data is no report.
 */
function independent(c: SpecClaim): boolean {
  if (withoutReport(c)) return false;
  // Nor is a page only our own search knows a witness against another report.
  if (isSearchOnly(c)) return false;
  if (c.review) return c.review.verdict === "confirmed";
  if (c.autoCorrection?.applied) return false;
  return c.adjudication?.verdict !== "outlier";
}

/** The figure the other sources agree on, when at least two of them do. */
function agreedFigure(spec: SpecAttribute, i: number, unit: string | undefined) {
  const target = spec.claims[i]!;
  const others = spec.claims.flatMap((c, j) => {
    if (j === i || c.source === target.source || !independent(c)) return [];
    const p = rawPoint(spec, c);
    return p && p.unit === unit && p.value > 0 ? [{ value: p.value, source: c.source }] : [];
  });
  if (new Set(others.map((o) => o.source)).size < MIN_AGREEING_SOURCES) return undefined;
  const values = others.map((o) => o.value).sort((a, b) => a - b);
  const median = values[Math.floor(values.length / 2)]!;
  return (values[values.length - 1]! - values[0]!) / median <= AGREEMENT_SPREAD
    ? median
    : undefined;
}

/** The factor (or its inverse) the ratio matches most closely, within SLIP_TOLERANCE. */
function slipFactor(ratio: number, unit: string): number | undefined {
  let best: { g: number; err: number } | undefined;
  for (const f of UNIT_SLIPS[unit] ?? [])
    for (const g of [f, 1 / f]) {
      const err = Math.abs(ratio * g - 1);
      if (err <= SLIP_TOLERANCE && (!best || err < best.err)) best = { g, err };
    }
  return best?.g;
}

const within = (v: number, b: Bounds) => v >= b.min && v <= b.max;

/**
 * True when the claim's figure is what the report wrote.
 *
 * The claim's own text is read as a measurement and compared with the claim's reading: equal
 * means the number and the unit were both read as written, so a figure that does not fit this
 * attribute is a figure that does not belong here - not a slipped unit. A text that states no
 * measurement contradicts nothing, so it counts as faithful too.
 *
 * The unit is what tells the two apart: a report saying "25 miles" that the entry recorded as
 * 25 km read the number right and the unit wrong - which is exactly a unit slip.
 */
function statesRecordedFigure(
  c: SpecClaim,
  p: { value: number; unit?: string },
  semantic?: string,
): boolean {
  if (!c.raw) return false;
  const q = normalizeQuantityLoose(c.raw, semantic ? { semantic } : undefined);
  if (!q || q.canonicalValue === undefined || !q.canonicalUnit) return true;
  if (!p.unit) return false;
  const stated = convert(q.canonicalValue, q.canonicalUnit, p.unit);
  if (stated === undefined) return true;
  return Math.abs(stated - p.value) <= Math.abs(p.value) * 1e-6 + 1e-9;
}

/**
 * What is wrong with claim `i` of `spec`, if anything. Never flags a hand-entered analyst value,
 * text, or a range. A figure the other sources disagree with by no conversion factor is left
 * alone: that is a dispute, and the contradiction check's question.
 */
export function detectCorrection(
  spec: SpecAttribute,
  i: number,
  at: string,
  profile?: FlightProfile,
): AutoCorrection | undefined {
  const c = spec.claims[i];
  if (!c || c.source === ANALYST_SOURCE || c.extractionEngine === "analyst") return undefined;
  const p = rawPoint(spec, c);
  if (!p || !(p.value > 0) || !p.unit) return undefined;

  const agreed = agreedFigure(spec, i, p.unit);
  // A figure the report states verbatim was read right. If it does not fit this attribute,
  // that is a figure that does not belong here - not a slipped unit - so it is flagged, never
  // rewritten.
  const faithful = statesRecordedFigure(c, p, attributeSemantic(spec));
  if (agreed !== undefined) {
    const ratio = p.value / agreed;
    if (Math.abs(ratio - 1) <= AGREEMENT_SPREAD) return undefined;
    const g = slipFactor(ratio, p.unit);
    if (g !== undefined) {
      // The number is one the report wrote, so a disagreement with the other sources is a
      // dispute between them - the contradiction check's question - and not a misread unit.
      if (faithful) return undefined;
      return {
        kind: "unit",
        basis: "consensus",
        value: clean(p.value * g),
        unit: p.unit,
        factor: clean(g),
        applied: false,
        at,
      };
    }
  }

  const bounds = plausibleBounds(attributeSemantic(spec), profile);
  if (!bounds || bounds.unit !== p.unit || within(p.value, bounds)) return undefined;
  // Out of range, but the number is one the report wrote: it is not a slipped unit.
  if (faithful) return { kind: "implausible", basis: "bounds", applied: false, at };
  const primary = UNIT_SLIPS[p.unit]?.[0];
  if (agreed === undefined && primary !== undefined) {
    for (const g of [primary, 1 / primary])
      if (within(p.value * g, bounds))
        return {
          kind: "unit",
          basis: "bounds",
          value: clean(p.value * g),
          unit: p.unit,
          factor: clean(g),
          applied: false,
          at,
        };
  }
  return { kind: "implausible", basis: "bounds", applied: false, at };
}

/** The trust record a correction is counted under: kind and basis carry different evidence. */
export const correctionKey = (fix: Pick<AutoCorrection, "kind" | "basis">) =>
  `${fix.kind}:${fix.basis}`;

/** Same finding, ignoring when it was made and whether it is applied. */
export function sameFinding(a: AutoCorrection | undefined, b: AutoCorrection | undefined) {
  if (!a || !b) return a === b;
  return (
    a.kind === b.kind &&
    a.basis === b.basis &&
    a.value === b.value &&
    a.unit === b.unit &&
    a.factor === b.factor
  );
}
