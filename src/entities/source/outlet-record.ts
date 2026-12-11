import { phoneticKey } from "@/entities/drone/name-key";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { SourceKind } from "./types";

/**
 * What an outlet's past reporting says its word is worth, so corroboration can weigh evidence
 * instead of counting heads. Two reposts of one name are not the same evidence as two outlets
 * that have both historically produced real drone reporting.
 *
 * Lives in entities rather than a feature because both the intake feature (to weigh corroboration)
 * and the Sources page (to show an outlet's track record) read it, and a feature may not depend on
 * another feature's internals.
 *
 * The key is the phonetic key of the outlet's name, because that is what a candidate's
 * "Outlet · url" source string reduces to when the outlet has to be recognised again.
 */

/** An outlet with no record weighs neutral: a new source is neither trusted nor mistrusted. */
export const NEUTRAL_WEIGHT = 1;
/** Below this many stored posts an outlet has no track record worth weighing. */
export const MIN_RECORD = 5;
/**
 * The weight window. An outlet whose every stored post turned out relevant weighs 1.5; one that
 * has never once produced a drone-related post weighs 0.5. The floor is deliberate: a noise
 * outlet's report still counts for something, but two of them together (1.0) fall below the
 * two-outlet evidence bar, so a name can no longer be promoted by copy-paste alone.
 */
export const MIN_WEIGHT = 0.5;
export const MAX_WEIGHT = 1.5;

/** Judged claims an outlet needs before its accuracy counts for anything (outlet-accuracy.ts). */
export const MIN_JUDGED = 10;
/**
 * What an outlet's accuracy does to its weight: the lower bound of its accuracy maps linearly
 * from ACCURACY_LOW (floor factor) to ACCURACY_HIGH (top factor), and 0.75 lands near 1. Neutral
 * until MIN_JUDGED claims have been judged, so a thin record neither earns nor costs anything.
 */
export const ACCURACY_FACTOR_MIN = 0.75;
export const ACCURACY_FACTOR_MAX = 1.15;
const ACCURACY_LOW = 0.5;
const ACCURACY_HIGH = 0.9;
/** A re-poster is a weaker witness for a NEW name than the outlet it copies. */
export const AGGREGATOR_FACTOR = 0.85;

/** The part of an outlet's accuracy the weight reads (outlet-accuracy.ts has the rest). */
export interface AccuracyStanding {
  judged: number;
  /** Wilson lower bound of held / judged. */
  lowerBound: number;
}

export function accuracyFactor(a: AccuracyStanding | undefined): number {
  if (!a || a.judged < MIN_JUDGED) return 1;
  const t = Math.min(
    1,
    Math.max(0, (a.lowerBound - ACCURACY_LOW) / (ACCURACY_HIGH - ACCURACY_LOW)),
  );
  return ACCURACY_FACTOR_MIN + t * (ACCURACY_FACTOR_MAX - ACCURACY_FACTOR_MIN);
}

/** "Ukrinform (War) · https://..." -> the phonetic key of "ukrinform": the outlet, whatever its feed. */
export function outletKey(source: string): string {
  return phoneticKey(source.split(" · ")[0]!.replace(/\(.*?\)/g, ""));
}

/** The outlet of a dispatch's own record, the same way outletKey reads a candidate's source. */
function outletKeyOfName(sourceName: string): string {
  return phoneticKey(sourceName.replace(/\(.*?\)/g, ""));
}

/** One outlet's row for the reliability panel and for corroboration weights. */
export interface OutletRecord {
  key: string;
  /** A name seen for the outlet, for display; several feeds can share one key. */
  name: string;
  stored: number;
  relevant: number;
  /** MIN_WEIGHT..MAX_WEIGHT; neutral while the record is too thin to weigh. */
  weight: number;
  /** The weight from relevance alone, before the factors below. */
  relevanceWeight: number;
  /** 1 until MIN_JUDGED claims were judged, then ACCURACY_FACTOR_MIN..MAX. */
  accuracyFactor: number;
  /** AGGREGATOR_FACTOR for a re-poster, else 1. */
  kindFactor: number;
}

/** What outletRecords may know beyond the archive; each is optional and neutral when missing. */
export interface WeightInputs {
  /** Accuracy by outlet key (outlet-accuracy.ts). */
  accuracy?: ReadonlyMap<string, AccuracyStanding>;
  /** Source kind by outlet key. */
  kinds?: ReadonlyMap<string, SourceKind>;
}

function recordWeight(stored: number, relevant: number): number {
  if (stored < MIN_RECORD) return NEUTRAL_WEIGHT;
  const share = Math.min(1, Math.max(0, relevant / stored));
  return MIN_WEIGHT + share;
}

/**
 * Per-outlet rows from the dispatch archive. Same yield definitions as the Sources page and the
 * collection cadence, so all three read one measure. The archive is capped, so this is the recent
 * record rather than all of history - enough to separate a reporting outlet from a copy-paste one.
 */
export function outletRecords(
  dispatches: Iterable<RawDispatch>,
  inputs: WeightInputs = {},
): OutletRecord[] {
  const record = new Map<string, { name: string; stored: number; relevant: number }>();
  for (const d of dispatches) {
    // One malformed document must not stop the sync that reads the whole archive.
    if (typeof d.sourceName !== "string") continue;
    const key = outletKeyOfName(d.sourceName);
    if (!key) continue;
    const r = record.get(key) ?? { name: d.sourceName, stored: 0, relevant: 0 };
    r.stored++;
    if (d.status === "processed" || d.outcome === "queued") r.relevant++;
    record.set(key, r);
  }
  return [...record.entries()].map(([key, { name, stored, relevant }]) => {
    const relevanceWeight = recordWeight(stored, relevant);
    const factor = accuracyFactor(inputs.accuracy?.get(key));
    const kindFactor = inputs.kinds?.get(key) === "aggregator" ? AGGREGATOR_FACTOR : 1;
    // The window holds: a noise outlet stays at the floor (two of them stay below the two-outlet
    // evidence bar) and no outlet passes the ceiling, whatever the factors say.
    const weight = Math.min(
      MAX_WEIGHT,
      Math.max(MIN_WEIGHT, relevanceWeight * factor * kindFactor),
    );
    return {
      key,
      name,
      stored,
      relevant,
      weight,
      relevanceWeight,
      accuracyFactor: factor,
      kindFactor,
    };
  });
}

/**
 * Weight per outlet, from the dispatch archive (outletRecords collapsed to the map corroboration
 * reads).
 */
export function outletWeights(
  dispatches: Iterable<RawDispatch>,
  inputs: WeightInputs = {},
): Map<string, number> {
  return new Map(outletRecords(dispatches, inputs).map((r) => [r.key, r.weight]));
}

/**
 * Corroboration evidence: the sum of the distinct outlets' weights. With no weights supplied
 * (a caller without the archive), every outlet weighs neutral, which is plain outlet counting -
 * yesterday's behaviour, unchanged.
 */
export function evidenceFrom(
  outlets: Iterable<string>,
  weights: ReadonlyMap<string, number> | undefined,
): number {
  let sum = 0;
  for (const key of outlets) sum += weights?.get(key) ?? NEUTRAL_WEIGHT;
  return sum;
}
