import { claimCounts, claimGrade } from "./claim-review";
import { readFigure, type Consensus, type ConsensusOptions, type CountedSource } from "./consensus";
import { HEADLINE_ORDER_BY_KIND, headlineKind, isHardwareFigure } from "./headline-figure";
import { attributeSemantic } from "./spec-engine";
import type { Drone, SpecAttribute, SpecClaim } from "./types";
import { unconfirmedReason, type UnconfirmedReason } from "./unconfirmed-reason";

/**
 * The four to six figures that say what a system can do, in the order its kind is known by
 * (headline-figure.ts): one per measure first (reach, speed, endurance, load, height), a confirmed
 * row before an unconfirmed one of the same measure. Size and weight, then a second row of a measure
 * and any other measured property, only fill up a short list. A figure no counted claim gives is
 * never one of them. Pure.
 */

/** Whether a figure rests on a confirmed claim. "unchecked": no check has looked at it yet. */
export type FigureStanding = "confirmed" | "unconfirmed" | "unchecked";

export function figureStanding(
  spec: Pick<SpecAttribute, "claims">,
  c: Pick<Consensus, "unconfirmed">,
): FigureStanding {
  if (c.unconfirmed) return "unconfirmed";
  return spec.claims.some((x) => claimCounts(x) && claimGrade(x) === "confirmed")
    ? "confirmed"
    : "unchecked";
}

export interface Capability {
  spec: SpecAttribute;
  figure: Consensus;
  /** The sources `figure.sources` counts. */
  sources: CountedSource[];
  /** The claims `figure.unconfirmedClaims` counts. */
  leftOut: SpecClaim[];
  standing: FigureStanding;
  /** Set when the standing is unconfirmed. */
  reason?: UnconfirmedReason;
}

export const MIN_CAPABILITIES = 4;
export const MAX_CAPABILITIES = 6;

/** What a figure measures, for "one per measure": detection is not reach, a warhead not a load. */
export function measureOf(semantic: string): string {
  if (semantic === "range.detection" || semantic === "payload.warhead") return semantic;
  return semantic.split(".")[0]!;
}

const isSize = (semantic: string) => /^(weight|dimension)\./.test(semantic);

/** The kind's own order, then what the other kinds are known by: a naval gun has a reach too. */
const orderFor = (d: Parameters<typeof headlineKind>[0]): string[] => [
  ...new Set([
    ...HEADLINE_ORDER_BY_KIND[headlineKind(d)],
    ...HEADLINE_ORDER_BY_KIND.effector,
    ...HEADLINE_ORDER_BY_KIND.airframe,
  ]),
];

export function capabilityOf(spec: SpecAttribute, options: ConsensusOptions = {}): Capability {
  const { figure, sources, leftOut } = readFigure(spec, options);
  const standing = figureStanding(spec, figure);
  const reason = standing === "unconfirmed" ? unconfirmedReason(spec) : undefined;
  return { spec, figure, sources, leftOut, standing, ...(reason ? { reason } : {}) };
}

export function capabilities(
  d: Pick<Drone, "specs" | "domain" | "scope" | "systemClass">,
  options: ConsensusOptions = {},
): Capability[] {
  const order = orderFor(d);
  const rows = d.specs
    .map((spec) => ({ spec, semantic: attributeSemantic(spec) }))
    .filter((x) => isHardwareFigure(x.spec, x.semantic))
    .map((x) => {
      const at = order.indexOf(x.semantic);
      return { ...x, ranked: at !== -1, rank: at === -1 ? order.length : at };
    })
    .sort((a, b) => a.rank - b.rank)
    .map((x) => ({ ...x, ...capabilityOf(x.spec, options) }))
    .filter((x) => /\d/.test(x.figure.display) && (x.ranked || x.figure.unit));
  const measures = new Map<string, typeof rows>();
  for (const x of rows.filter((r) => r.ranked)) {
    const measure = measureOf(x.semantic);
    measures.set(measure, [...(measures.get(measure) ?? []), x]);
  }
  const best = [...measures.values()].map(
    (same) => same.find((x) => x.standing === "confirmed") ?? same[0]!,
  );
  const chosen = new Set(best.filter((x) => !isSize(x.semantic)).slice(0, MAX_CAPABILITIES));
  for (const x of [...best, ...rows]) {
    if (chosen.size >= MIN_CAPABILITIES) break;
    chosen.add(x);
  }
  return rows
    .filter((x) => chosen.has(x))
    .map(({ spec, figure, sources, leftOut, standing, reason }) => ({
      spec,
      figure,
      sources,
      leftOut,
      standing,
      ...(reason ? { reason } : {}),
    }));
}
