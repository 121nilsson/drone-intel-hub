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

/** Whether a system of this kind is led by this figure: one a reader looks up a system for. */
export const isHeadlineSpec = (d: KindInput, spec: SpecAttribute): boolean =>
  HEADLINE_ORDER_BY_KIND[headlineKind(d)].includes(attributeSemantic(spec));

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

function figureOf(spec: SpecAttribute, semantic: string): HeadlineFigure | undefined {
  const c = consensus(spec);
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
  // A report's value before starting data, so the count is of the sources that gave the value.
  const values = spec.claims.filter((x) => claimCounts(x) && typeof x.value === "number");
  const claim = values.find((x) => !withoutReport(x)) ?? values[0];
  if (!claim) return undefined;
  return {
    label: spec.label,
    display: `${String(claim.value)} (unit not evidenced)`,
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

export function headlineFigure(d: Drone): HeadlineFigure | undefined {
  const order = HEADLINE_ORDER_BY_KIND[headlineKind(d)];
  const hardware = d.specs
    .filter((s) => isHardware(s) && s.claims.length)
    .map((spec) => ({ spec, semantic: attributeSemantic(spec) }));
  // Best rank first; equal ranks (a scoped row, a second spelling) keep the stored order, which is
  // the one the dossier lists first. The best-ranked attribute may hold no figure at all (every
  // claim rejected, a bare word): the next rank is tried instead of showing nothing.
  const ranked = hardware
    .map((x) => ({ ...x, rank: order.indexOf(x.semantic) }))
    .filter((x) => x.rank !== -1)
    .sort((a, b) => a.rank - b.rank);
  // Then any other measurement of the hardware, in the stored order: some figure is better than
  // a dash, and the label says what it is.
  const rest = hardware.filter(
    (x) =>
      !order.includes(x.semantic) &&
      !x.semantic.endsWith(".count") &&
      HARDWARE_GROUPS.has(specGroupOf(x.semantic)),
  );
  for (const { spec, semantic } of [...ranked, ...rest]) {
    const f = figureOf(spec, semantic);
    // A figure with a unit outranks one without, wherever it sits in the order.
    if (f && !f.unitNotEvidenced) return f;
  }
  for (const { spec, semantic } of [...ranked, ...rest]) {
    const f = figureOf(spec, semantic);
    if (f) return f;
  }
  return undefined;
}
