import type { AttributeTolerance } from "@/entities/normalization/core-registry";
import { disputedAt, type Interval } from "./consensus";
import type { SpecClaim } from "./types";

/**
 * A figure that changed over time is a change, not a dispute: a system upgraded from 1,000 km to
 * 2,000 km has old reports and new reports, and the reader wants "2,000 km as of 2026, previously
 * 1,000 km". Pure detection over the point sources consensus() already counted (one per cluster,
 * graded and unit-checked); it never reads storage.
 */

/** A source repeating the old figure up to this long after the first new report is a straggler. */
export const STEP_OVERLAP_MS = 30 * 24 * 60 * 60 * 1000;

/** One counted point source: its value on the canonical unit and when it spoke, if known. */
export interface DriftPoint {
  value: number;
  /** Epoch ms of the report. Undefined when nothing places the source in time. */
  at: number | undefined;
}

/** Indexes into the points handed in, and the dates the step is told with. */
export interface StepSplit {
  earlier: number[];
  later: number[];
  /** First source of the later regime. */
  since: number;
  /** Last source of the earlier regime, a straggler not counted. */
  previousUntil: number;
}

/**
 * When a source spoke: the report's publication date, from the caller's posts (`publishedAt` by
 * `sourceId`) or stamped on the claim at ingest. Never the date the report was read: a re-analysis
 * rewrites that for every post, newest post first, so read dates would put the newest report
 * earliest and turn the old figure into the "current" one. A claim with no publication date (a
 * seed, reference or analyst-entered figure, or one read before the date was stamped) is not
 * placed in time, and a spec holding one never reads as a step.
 */
export function claimTime(
  claim: SpecClaim,
  publishedAt?: ReadonlyMap<string, string>,
): number | undefined {
  if (!claim.sourceId) return undefined;
  const published = publishedAt?.get(claim.sourceId) ?? claim.publishedAt;
  if (!published) return undefined;
  const at = Date.parse(published);
  return Number.isFinite(at) ? at : undefined;
}

const medianOf = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

const intervalsOf = (points: readonly DriftPoint[], idx: readonly number[]): Interval[] =>
  idx.map((i) => ({ lo: points[i]!.value, hi: points[i]!.value }));

/** One orientation of a value split: `earlier` spoke first, `later` last. */
function ordered(
  points: readonly DriftPoint[],
  earlier: readonly number[],
  later: readonly number[],
): StepSplit | undefined {
  if (later.length < 2) return undefined;
  const at = (i: number) => points[i]!.at!;
  const since = Math.min(...later.map(at));
  // Old-figure sources dated after the first new report are stragglers while they fall inside the
  // overlap. One after it means the old figure was still being reported: that is a dispute.
  const stragglers = earlier.filter((i) => at(i) > since);
  if (stragglers.some((i) => at(i) > since + STEP_OVERLAP_MS)) return undefined;
  const main = earlier.filter((i) => !stragglers.includes(i));
  if (main.length === 0) return undefined;
  const previousUntil = Math.max(...main.map(at));
  // No new-figure source may predate the end of the old regime (a tie cannot be told apart).
  if (later.some((i) => at(i) <= previousUntil)) return undefined;
  return { earlier: [...earlier], later: [...later], since, previousUntil };
}

/**
 * The step change in a set of point sources, or undefined when they are not one. It holds only when
 * the sources are a dispute today, split into two groups that each agree within the tolerance and
 * disagree with each other, the later group has two independent sources, the earlier one, and time
 * separates them (see `ordered`). A source without a date, or an ambiguous split, leaves the
 * dispute as it is.
 */
export function findStepChange(
  points: readonly DriftPoint[],
  tol: AttributeTolerance,
): StepSplit | undefined {
  if (points.length < 3 || points.some((p) => p.at === undefined)) return undefined;
  const all = points.map((_, i) => i);
  const central = medianOf(points.map((p) => p.value));
  if (!disputedAt(intervalsOf(points, all), central, tol)) return undefined;
  const byValue = [...all].sort((a, b) => points[a]!.value - points[b]!.value);
  const found: StepSplit[] = [];
  for (let k = 1; k < byValue.length; k++) {
    if (points[byValue[k - 1]!]!.value === points[byValue[k]!]!.value) continue;
    const low = byValue.slice(0, k);
    const high = byValue.slice(k);
    const agrees = (g: number[]) =>
      !disputedAt(intervalsOf(points, g), medianOf(g.map((i) => points[i]!.value)), tol);
    if (!agrees(low) || !agrees(high)) continue;
    for (const [earlier, later] of [
      [low, high],
      [high, low],
    ] as const) {
      const split = ordered(points, earlier, later);
      if (split) found.push(split);
    }
  }
  // Two readings of the same sources would be a judgement call; the dispute stays then.
  return found.length === 1 ? found[0] : undefined;
}
