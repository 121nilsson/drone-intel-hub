import { toleranceFor } from "@/entities/normalization/core-registry";
import { semanticKeyFor } from "@/entities/normalization/semantic";
import {
  ANALYST_SOURCE,
  claimCounts,
  correctedPoint,
  isSearchOnly,
  kindHolds,
  readerHolds,
  readerObjects,
} from "@/entities/drone/claim-review";
import { consensus, rawPoint, type ConsensusOptions } from "@/entities/drone/consensus";
import { claimTime } from "@/entities/drone/figure-drift";
import { clusterObservations } from "@/entities/drone/verification-sources";
import { wilson } from "@/entities/drone/wilson";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { RawDispatch } from "@/entities/dispatch/types";
import { MIN_JUDGED, outletKey, type WeightInputs } from "./outlet-record";
import type { MonitoredSource, SourceKind } from "./types";

/**
 * How often an outlet's figures held up, as opposed to how often its posts were about drones
 * (outlet-record.ts). A claim is judged only against what at least two OTHER independent sources
 * agree on, so one outlet is never judged by a single contradicting voice.
 *
 *  - held: within the attribute's tolerance of what the others agree on.
 *  - outlier: outside it, marked an outlier by the contradiction check, or rejected by an analyst.
 *  - corrected: an applied unit correction. The figure was right and the unit slipped, so it is
 *    counted apart and is neither a hit nor a miss.
 *
 * A step change (figure-drift.ts) is not an outlier: a claim is judged against the others of its
 * own regime, so a source that reported the old figure while it was current held.
 */
export interface OutletAccuracy {
  key: string;
  /** A name seen for the outlet, for display. */
  name: string;
  held: number;
  outlier: number;
  corrected: number;
  /** held + outlier. */
  judged: number;
  /** held / judged; absent under MIN_JUDGED, never 0 % or 100 % from a handful of claims. */
  accuracy?: number;
  /** Wilson lower bound of held / judged at 95 %; absent with `accuracy`. */
  lowerBound?: number;
}

/** Lower end of the Wilson score interval for `held` of `n`. */
export const wilsonLowerBound = (held: number, n: number): number => wilson(held, n).lower;

type Verdict = "held" | "outlier" | "corrected";

/** The independent others' agreed figure for `target`, or undefined with fewer than two. */
function agreedFigure(
  spec: SpecAttribute,
  target: SpecClaim,
  pool: readonly SpecClaim[],
  tau: (central: number) => number,
): { value: number; unit: string | undefined } | undefined {
  const mine = rawPoint(spec, target);
  if (!mine) return undefined;
  const clusters = clusterObservations([target, ...pool.filter((c) => c !== target)]);
  const own = clusters.find((cl) => cl.includes(target));
  const others = clusters
    .filter((cl) => cl !== own)
    .flatMap((cl) => {
      const latest = cl.reduce((a, b) => (b.date > a.date ? b : a));
      const p = correctedPoint(latest) ?? rawPoint(spec, latest);
      return p && (p.unit ?? "") === (mine.unit ?? "") ? [p.value] : [];
    })
    .sort((a, b) => a - b);
  if (others.length < 2) return undefined;
  const median = others[Math.floor(others.length / 2)]!;
  const agreeing = others.filter((v) => Math.abs(v - median) < tau(median) || v === median);
  return agreeing.length >= 2 ? { value: median, unit: mine.unit } : undefined;
}

function judgeSpec(
  spec: SpecAttribute,
  opts: ConsensusOptions,
  into: (claim: SpecClaim, verdict: Verdict) => void,
) {
  if (spec.claims.length < 3) return;
  const semantic = spec.semantic ?? semanticKeyFor(spec.key, spec.label);
  const tol = toleranceFor(semantic);
  const tau = (central: number) => Math.max(tol.rel * Math.abs(central), tol.abs);
  const step = consensus(spec, opts).stepChange;
  const until = step ? Date.parse(step.previousUntil) : undefined;
  // Under a step change a claim is judged among the claims of its own regime, and one that cannot
  // be placed in time is not judged at all.
  const regimeOf = (c: SpecClaim) => {
    const at = claimTime(c, opts.publishedAt);
    return at === undefined || until === undefined ? undefined : at <= until ? 0 : 1;
  };
  for (const claim of spec.claims) {
    // Only reports that came through the pipeline: reference, seed and analyst claims are nobody's outlet.
    if (!claim.sourceId || claim.source === ANALYST_SOURCE) continue;
    const regime = regimeOf(claim);
    if (step && regime === undefined) continue;
    const pool = spec.claims.filter(
      (c) => c !== claim && claimCounts(c) && !isSearchOnly(c) && (!step || regimeOf(c) === regime),
    );
    const agreed = agreedFigure(spec, claim, pool, tau);
    if (!agreed) continue;
    const against = () => {
      const mine = rawPoint(spec, claim);
      if (!mine || (mine.unit ?? "") !== (agreed.unit ?? "")) return undefined;
      return Math.abs(mine.value - agreed.value) < tau(agreed.value) ? "held" : "outlier";
    };
    // An analyst's word first, then what the checks say about the reading (not the post), then the
    // contradiction check, then the figure itself.
    const verdict: Verdict | undefined = claim.review
      ? claim.review.verdict === "rejected"
        ? "outlier"
        : against()
      : correctedPoint(claim)
        ? "corrected"
        : claim.autoCorrection?.applied ||
            claim.verification?.state === "rejected" ||
            readerObjects(claim) ||
            readerHolds(claim) ||
            kindHolds(claim)
          ? undefined
          : claim.adjudication?.verdict === "outlier"
            ? "outlier"
            : against();
    if (verdict) into(claim, verdict);
  }
}

/**
 * Accuracy per outlet over a catalogue. Entries merged into another are skipped, so a figure is
 * judged once. `opts.publishedAt` dates claims by their post, as consensus does.
 */
export function outletAccuracy(
  drones: Iterable<Drone>,
  opts: ConsensusOptions = {},
): Map<string, OutletAccuracy> {
  const steps = accuracySteps(drones, opts);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** The same, one step per entry, so a server can answer in between. */
export function* accuracySteps(
  drones: Iterable<Drone>,
  opts: ConsensusOptions = {},
): Generator<void, Map<string, OutletAccuracy>> {
  const tally = new Map<string, OutletAccuracy>();
  for (const drone of drones) {
    yield;
    if (drone.mergedInto) continue;
    for (const spec of drone.specs) {
      judgeSpec(spec, opts, (claim, verdict) => {
        const key = outletKey(claim.source);
        if (!key) return;
        const row = tally.get(key) ?? {
          key,
          name: claim.source.split(" · ")[0]!,
          held: 0,
          outlier: 0,
          corrected: 0,
          judged: 0,
        };
        row[verdict]++;
        row.judged = row.held + row.outlier;
        tally.set(key, row);
      });
    }
  }
  for (const row of tally.values()) {
    if (row.judged < MIN_JUDGED) continue;
    row.accuracy = row.held / row.judged;
    row.lowerBound = wilsonLowerBound(row.held, row.judged);
  }
  return tally;
}

/** The part of the tally the triage weight reads: outlets with an accuracy, by key. */
export function accuracyStandings(
  accuracy: ReadonlyMap<string, OutletAccuracy>,
): Map<string, { judged: number; lowerBound: number }> {
  return new Map(
    [...accuracy].flatMap(([key, a]) =>
      a.lowerBound === undefined ? [] : [[key, { judged: a.judged, lowerBound: a.lowerBound }]],
    ),
  );
}

/** Source kind by outlet key; feeds of one outlet share the first kind named. */
export function kindsByOutlet(sources: Iterable<MonitoredSource>): Map<string, SourceKind> {
  const kinds = new Map<string, SourceKind>();
  for (const s of sources) {
    const key = outletKey(s.name);
    if (key && s.kind && !kinds.has(key)) kinds.set(key, s.kind);
  }
  return kinds;
}

/**
 * What the triage weight (outlet-record.ts) takes besides the archive: each outlet's accuracy
 * standing and its source's kind. Built once per sync from the catalogue and the sources, in steps.
 */
export function* weightSteps(
  drones: Iterable<Drone>,
  sources: Iterable<MonitoredSource>,
  dispatches: Iterable<RawDispatch>,
): Generator<void, WeightInputs> {
  const publishedAt = new Map<string, string>();
  for (const d of dispatches) if (d.publishedAt) publishedAt.set(d.id, d.publishedAt);
  return {
    accuracy: accuracyStandings(yield* accuracySteps(drones, { publishedAt })),
    kinds: kindsByOutlet(sources),
  };
}
