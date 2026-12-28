import { figureOf, type HeadlineFigure } from "./headline-figure";
import { claimCounts, claimGrade } from "./claim-review";
import { consensus } from "./consensus";
import { attributeSemantic } from "./spec-engine";
import type { Drone, SpecAttribute } from "./types";

/**
 * Finding systems by what they can do: "a range of at least 500 km". A system is compared by its
 * consensus, the figure its dossier shows, and only when that figure settles the question: a source
 * that says "up to 40 km" does not make a system one that reaches at least 30. Pure.
 */
export interface FigureMeasure {
  id: string;
  label: string;
  /** The unit the bounds are written in, and how many canonical units it is. */
  unit: string;
  canonicalUnit: string;
  factor: number;
  /** Measures that answer it, best first; the first one the system has a figure for speaks. */
  semantics: readonly string[];
}

const measure = (
  id: string,
  label: string,
  unit: string,
  semantics: readonly string[],
  canonicalUnit = unit,
  factor = 1,
): FigureMeasure => ({ id, label, unit, canonicalUnit, factor, semantics });

/**
 * A combat radius and a link range are not here under range: a radius is half of one, and a link
 * says how far the operator reaches. Cost is in dollars only; nothing converts between currencies.
 */
export const FIGURE_MEASURES: readonly FigureMeasure[] = [
  measure("range", "Range", "km", ["range.max", "range.operational"]),
  measure("speed", "Speed", "km/h", ["speed.max", "speed.stated", "speed.cruise"]),
  measure("payload", "Payload", "kg", ["payload.capacity"]),
  measure("endurance", "Endurance", "h", ["endurance.flight"], "min", 60),
  measure("warhead", "Warhead", "kg", ["payload.warhead"]),
  measure("engagement", "Engagement range", "km", ["range.engagement"]),
  measure("detection", "Detection range", "km", ["range.detection"]),
  measure("altitude", "Altitude", "km", ["altitude.max", "altitude.service_ceiling"]),
  measure("weight", "Take-off weight", "kg", ["weight.mtow", "weight.launch", "weight.total"]),
  measure("cost", "Unit price", "USD", ["cost.unit"]),
];

const byId = new Map(FIGURE_MEASURES.map((m) => [m.id, m]));

/** Bounds in the measure's own unit, both included. */
export interface FigureFilter {
  measure: FigureMeasure;
  min?: number;
  max?: number;
}

const NUMBER = "\\d{1,9}(?:\\.\\d{1,4})?";
const FORMAT = new RegExp(`^([a-z]+):(${NUMBER})?\\.\\.(${NUMBER})?$`);

/** "range:500.." is at least 500 km, "speed:100..200" between the two. Undefined for anything else. */
export function parseFigureFilter(text: string): FigureFilter | undefined {
  const m = FORMAT.exec(text);
  const found = m && byId.get(m[1]!);
  if (!found || (m[2] === undefined && m[3] === undefined)) return undefined;
  return {
    measure: found,
    ...(m[2] !== undefined ? { min: Number(m[2]) } : {}),
    ...(m[3] !== undefined ? { max: Number(m[3]) } : {}),
  };
}

/** The filters of a URL, one per measure: the last one given speaks, and unknown text is dropped. */
export const parseFigureFilters = (texts: readonly string[]): FigureFilter[] => [
  ...new Map(
    texts.flatMap((t) => {
      const f = parseFigureFilter(t);
      return f ? [[f.measure.id, f] as const] : [];
    }),
  ).values(),
];

export const formatFigureFilter = ({ measure: { id }, min, max }: FigureFilter): string =>
  `${id}:${min ?? ""}..${max ?? ""}`;

/** "Range ≥ 500 km". */
export function figureFilterText({ measure: { label, unit }, min, max }: FigureFilter): string {
  if (min !== undefined && max !== undefined) return `${label} ${min}–${max} ${unit}`;
  return min !== undefined ? `${label} ≥ ${min} ${unit}` : `${label} ≤ ${max} ${unit}`;
}

/** A system's figure for one measure, with what it is known to be at least and at most. */
export interface MeasuredFigure {
  atLeast: number;
  atMost: number;
  /** A check, an analyst or a voting reader vouches for a claim behind it, as in evidence.ts. */
  confirmed: boolean;
  shown: HeadlineFigure;
}

interface Known {
  bySemantic: Map<string, SpecAttribute[]>;
  /** Per measure, every figure that answers it, best first. */
  figures: Map<string, MeasuredFigure[]>;
}
// An edit replaces `specs`, so its identity is what the answers belong to (as in evidence.ts).
const known = new WeakMap<Drone["specs"], Known>();

function knownOf(specs: Drone["specs"]): Known {
  let k = known.get(specs);
  if (k) return k;
  k = { bySemantic: new Map(), figures: new Map() };
  for (const s of specs) {
    const semantic = attributeSemantic(s);
    const rows = k.bySemantic.get(semantic);
    if (rows) rows.push(s);
    else k.bySemantic.set(semantic, [s]);
  }
  known.set(specs, k);
  return k;
}

function read(bySemantic: Known["bySemantic"], m: FigureMeasure): MeasuredFigure[] {
  const rows = m.semantics.flatMap((semantic) =>
    (bySemantic.get(semantic) ?? []).map((spec) => ({ spec, semantic })),
  );
  // A scoped row is a narrower figure: it speaks for the system only when nothing else does.
  const plain = rows.filter((r) => !r.spec.scope);
  const out: MeasuredFigure[] = [];
  for (const { spec, semantic } of plain.length ? plain : rows) {
    const c = consensus(spec);
    if (c.unit !== m.canonicalUnit) continue;
    // A stated span ("100–500 km") is known by its ends; its midpoint is no source's figure.
    const span = /\d\s*–/.test(c.display) && c.min !== undefined && c.max !== undefined;
    const lo = span ? c.min : (c.median ?? c.min);
    const hi = span ? c.max : (c.median ?? c.max);
    if (lo === undefined && hi === undefined) continue;
    const shown = figureOf(spec, semantic, c);
    if (!shown || shown.unitNotEvidenced) continue;
    out.push({
      atLeast: lo ?? -Infinity,
      atMost: hi ?? Infinity,
      confirmed: spec.claims.some((x) => claimCounts(x) && claimGrade(x) === "confirmed"),
      shown: spec.scope ? { ...shown, label: `${shown.label} (${spec.scope})` } : shown,
    });
  }
  return out;
}

/** The system's figure for a measure: the best one, or the best confirmed one. */
export function measuredFigure(
  d: Pick<Drone, "specs">,
  m: FigureMeasure,
  confirmedOnly = false,
): MeasuredFigure | undefined {
  const { bySemantic, figures } = knownOf(d.specs);
  let of = figures.get(m.id);
  if (!of) figures.set(m.id, (of = read(bySemantic, m)));
  return confirmedOnly ? of.find((f) => f.confirmed) : of[0];
}

/** Whether the system's figure lies inside the bounds; one without a figure never does. */
export function meetsFigure(
  d: Pick<Drone, "specs">,
  f: FigureFilter,
  confirmedOnly = false,
): boolean {
  const figure = measuredFigure(d, f.measure, confirmedOnly);
  if (!figure) return false;
  return (
    (f.min === undefined || figure.atLeast >= f.min * f.measure.factor) &&
    (f.max === undefined || figure.atMost <= f.max * f.measure.factor)
  );
}
