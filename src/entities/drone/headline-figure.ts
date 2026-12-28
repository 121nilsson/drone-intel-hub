import { isActivitySpec } from "./activity";
import { claimCounts, claimGrade } from "./claim-review";
import { consensus } from "./consensus";
import { specGroupOf } from "./spec-groups";
import { attributeSemantic } from "./spec-engine";
import { withoutReport } from "./starting-data";
import type { Drone, SpecAttribute } from "./types";
import { isFinancialSpec } from "@/entities/procurement/routing";

/**
 * The one figure that best says what an entry is, for a list row. Which figure is best depends on
 * what kind of system it is: an interceptor is known by its engagement range, an airframe by how
 * far and how fast it flies. The first attribute in the kind's order that the entry has, with a
 * figure in it, wins; a contract value, a count of events or a bare word never does.
 *
 * The order is a superset of the dossier's key figures (`HEADLINE_ORDER` in spec-groups.ts), so
 * an entry with one of those never shows less here than there. Pure.
 */

export type HeadlineKind = "airframe" | "effector" | "vehicle" | "component";

const AIRFRAME = [
  "range.max",
  "range.operational",
  "range.combat_radius",
  "range.combat",
  "range.ferry",
  "range.engagement",
  "speed.max",
  "speed.cruise",
  "speed.stated",
  "speed",
  "endurance.flight",
  "payload.capacity",
  "payload.warhead",
  "altitude.max",
  "altitude.service_ceiling",
  "weight.mtow",
  "weight.launch",
  "weight.total",
  "weight.empty",
  "range.detection",
  "dimension.wingspan",
  "dimension.length",
];

const EFFECTOR = [
  "range.engagement",
  "range.max",
  "range.operational",
  "range.detection",
  "altitude.target_max",
  "speed.target_max",
  "speed.max",
  "speed.stated",
  "payload.warhead",
  "capacity.target_channels",
  "rate_of_fire",
  "weight.launch",
  "weight.total",
  "dimension.caliber",
];

const VEHICLE = [
  "range.max",
  "range.operational",
  "speed.max",
  "speed.cruise",
  "speed.stated",
  "speed",
  "endurance.flight",
  "payload.capacity",
  "payload.warhead",
  "weight.total",
  "weight.mtow",
  "weight.launch",
  "weight.empty",
  "dimension.length",
];

const COMPONENT = [
  "range.detection",
  "range.engagement",
  "range.max",
  "power.laser",
  "weight.total",
  "weight.launch",
  "dimension.length",
];

export const HEADLINE_ORDER_BY_KIND: Record<HeadlineKind, readonly string[]> = {
  airframe: AIRFRAME,
  effector: EFFECTOR,
  vehicle: VEHICLE,
  component: COMPONENT,
};

type KindInput = Pick<Drone, "domain" | "scope" | "systemClass">;

/** What kind of system this is, as far as the entry says; an unclassed air entry is an airframe. */
export function headlineKind(d: KindInput): HeadlineKind {
  if (d.scope === "counter_uas" || d.systemClass === "effector" || d.systemClass === "complex")
    return "effector";
  if (d.systemClass === "payload_ew" || d.systemClass === "subsystem") return "component";
  if (d.domain === "Land" || d.domain === "Sea") return "vehicle";
  return "airframe";
}

export interface HeadlineFigure {
  label: string;
  /** The consensus value with its unit. */
  display: string;
  /** Every counted claim behind it is one the checks could not settle. */
  unconfirmed: boolean;
  disputed: boolean;
  /** Independent sources behind the figure. */
  sources: number;
  semantic: string;
  /**
   * No report states a unit for this figure, so consensus would print "unit unknown". The value
   * is shown anyway, with this set, and is never written with the attribute's unit as if a report
   * had said it.
   */
  unitNotEvidenced?: boolean;
}

/** A property of the system: not a count of events and not a deal. */
const isHardware = (s: SpecAttribute) => !isActivitySpec(s) && !isFinancialSpec(s);

/** Groups whose figures describe the hardware; cost and the programme leftovers never lead a row. */
const HARDWARE_GROUPS = new Set(["performance", "physical", "payload"]);

/** A figure of the hardware itself: not an event count, a deal, a price or a programme number. */
export const isHardwareFigure = (s: SpecAttribute, semantic: string): boolean =>
  isHardware(s) && !semantic.endsWith(".count") && HARDWARE_GROUPS.has(specGroupOf(semantic));

/**
 * What the reports said for an attribute whose value is held back because none states a unit, with
 * the claim it is read from: a report's value before starting data. Undefined when nothing numeric
 * is held.
 */
export function heldBackFigure(spec: SpecAttribute) {
  const values = spec.claims.filter((x) => claimCounts(x) && typeof x.value === "number");
  const claim = values.find((x) => !withoutReport(x)) ?? values[0];
  return claim && { claim, display: `${String(claim.value)} (unit not evidenced)` };
}

/** The same in words, also where the value was stored as text ("1800-2000"). */
export const heldBackText = (spec: SpecAttribute): string | undefined => {
  const stated = spec.claims.find((x) => claimCounts(x) && /\d/.test(String(x.value)));
  return (
    heldBackFigure(spec)?.display ?? (stated && `${String(stated.value)} (unit not evidenced)`)
  );
};

export function figureOf(
  spec: SpecAttribute,
  semantic: string,
  c = consensus(spec),
): HeadlineFigure | undefined {
  if (/\d/.test(c.display)) {
    return {
      label: spec.label,
      display: c.display,
      unconfirmed: !!c.unconfirmed,
      disputed: c.disputed,
      sources: c.sources,
      semantic,
    };
  }
  // Held back for want of a unit: the value is still what the reports said.
  const held = heldBackFigure(spec);
  if (!held) return undefined;
  const { claim } = held;
  return {
    label: spec.label,
    display: held.display,
    unconfirmed: claimGrade(claim) === "unconfirmed",
    disputed: false,
    sources: withoutReport(claim)
      ? 0
      : new Set(spec.claims.filter((x) => claimCounts(x) && !withoutReport(x)).map((x) => x.source))
          .size,
    semantic,
    unitNotEvidenced: true,
  };
}

/** The `n` best figures of an entry, one per measure, best first. */
export function headlineFigures(d: Drone, n: number): HeadlineFigure[] {
  const order = HEADLINE_ORDER_BY_KIND[headlineKind(d)];
  // Best rank first; equal ranks (a scoped row, a second spelling) keep the stored order, which is
  // the one the dossier lists first. The best-ranked attribute may hold no figure at all (every
  // claim rejected, a bare word): the next is tried instead of showing nothing. Nothing outside
  // the order leads a row: a fuel capacity or a calibre says little about what an aircraft can
  // do, and reads as if it were the best that is known.
  const ranked = d.specs
    .filter((s) => isHardware(s) && s.claims.length)
    .map((spec) => ({ spec, semantic: attributeSemantic(spec) }))
    .map((x) => ({ ...x, rank: order.indexOf(x.semantic) }))
    .filter((x) => x.rank !== -1)
    .sort((a, b) => a.rank - b.rank);
  const best = new Map<string, HeadlineFigure>();
  // A figure with a unit outranks one without, wherever it sits in the order.
  const bare: HeadlineFigure[] = [];
  for (const { spec, semantic } of ranked) {
    if (best.size === n) break;
    if (best.has(semantic)) continue;
    const f = figureOf(spec, semantic);
    if (f?.unitNotEvidenced) bare.push(f);
    else if (f) best.set(semantic, f);
  }
  for (const f of bare) if (best.size < n && !best.has(f.semantic)) best.set(f.semantic, f);
  return [...best.values()];
}

export const headlineFigure = (d: Drone): HeadlineFigure | undefined => headlineFigures(d, 1)[0];
