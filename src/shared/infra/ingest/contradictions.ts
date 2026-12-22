import { consensus, rawPoint } from "@/entities/drone/consensus";
import {
  GROUND_TEXT,
  groundAgainst,
  groundsKey,
  pickStands,
  sameFigure,
  type ContradictionGround,
} from "@/entities/drone/contradiction-grounds";
import { withoutReport } from "@/entities/drone/starting-data";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import { ProviderOutageError, type ContradictionAdjudicator } from "@/shared/contracts/ai";
import type { DroneRepository } from "@/shared/contracts/repository";

/**
 * Contested figures, settled by the deep model instead of a reader. consensus() already flags a
 * spec as disputed when its sources materially disagree; this asks, once per disputed spec,
 * which of the reports behind the disagreement is best supported - and records the answer on
 * the claims themselves, but only where the machine's own evidence backs it.
 *
 * A verdict never deletes or rewrites a claim: the report said what it said, and provenance
 * stays whole. The "supported" claim is marked as the one the check backed, a report stating the
 * same figure is marked supported with it, and every other report is marked an outlier only with
 * a ground of its own (contradiction-grounds.ts: a failed check, an earned objection, a confirmed
 * pick against an unconfirmed report, or two independent sources against one). One report without a ground leaves the whole dispute unresolved, which is the
 * honest outcome when both reports are faithful to their sources (plan §7.3). The bar no longer
 * moves with analysts' reviews: nothing here reads a person's verdict but to leave the claims a
 * person rejected out of the question.
 */

/** Specs checked per run, so this cannot eat the triage budget. */
export const MAX_CONTRADICTION_CHECKS = 10;
/** Below this the model's pick is not considered at all. */
export const CONTRADICTION_CONFIDENCE = 0.7;

export interface ContradictionReport {
  /** Specs the check actually asked about. */
  checked: number;
  /** Claims marked as an outlier. */
  outliers: number;
  /** Specs the model picked a report for, left open because a report had no ground against it. */
  unresolved: number;
  /** Why the check stopped early, when it did. */
  stopReason?: string;
}

/**
 * A disputed spec needs a check when it has never had one, or when a claim arrived since the
 * last one - which keeps the question one-shot per disagreement while re-opening it when new
 * reporting joins a settled fight.
 */
export function needsCheck(s: SpecAttribute): boolean {
  if (s.claims.length < 2 || !consensus(s).disputed) return false;
  const checkedAt = s.contradictionCheckedAt ? Date.parse(s.contradictionCheckedAt) : Number.NaN;
  if (!Number.isFinite(checkedAt)) return true;
  // A pick left open for want of a ground is asked again once the evidence it lacked has moved.
  if (s.contradictionGroundsKey !== undefined && s.contradictionGroundsKey !== groundsKey(s))
    return true;
  return s.claims.some((c) => Date.parse(c.date) > checkedAt);
}

export function disputedSpecs(d: Drone): SpecAttribute[] {
  return d.specs.filter(needsCheck);
}

export async function adjudicateContradictions(
  drones: DroneRepository,
  opts: { adjudicate?: ContradictionAdjudicator; max?: number; now?: number } = {},
): Promise<ContradictionReport> {
  const rep: ContradictionReport = { checked: 0, outliers: 0, unresolved: 0 };
  if (!opts.adjudicate) return rep;
  const now = opts.now ?? Date.now();
  const max = opts.max ?? MAX_CONTRADICTION_CHECKS;
  const all = drones.list();
  const queue = all.flatMap((d) => disputedSpecs(d).map((spec) => ({ drone: d, spec })));
  for (const { drone, spec } of queue.slice(0, max)) {
    // A claim an analyst rejected is settled. Offering it as a candidate would let the check
    // back a figure a person has already ruled out, so it is left out of the question and its
    // record is left as it is. Starting data is no report, so it can neither be backed nor lose.
    const asked = spec.claims.flatMap((c, i) =>
      c.review?.verdict === "rejected" || withoutReport(c) ? [] : [i],
    );
    let verdict;
    try {
      verdict = await opts.adjudicate({
        drone,
        specLabel: spec.unit ? `${spec.label} (${spec.unit})` : spec.label,
        // The order of `asked` is the index space the verdict answers in.
        claims: asked
          .map((i) => spec.claims[i]!)
          .map((c) => {
            // The figure as a number, when the claim can be read as one. The model is asked
            // which report is best supported, so it has to see the numbers: "0.8 Mach",
            // "Mach 0.8" and "0.8 Маха" are one figure, and read as three strings they
            // look like a disagreement that is not there.
            const point = rawPoint(spec, c);
            return {
              value: String(c.value),
              ...(point ? { normalizedValue: point.value } : {}),
              ...(point?.unit ? { normalizedUnit: point.unit } : {}),
              source: c.source,
              ...(c.evidence ? { evidence: c.evidence } : {}),
            };
          }),
      });
    } catch (e) {
      // An outage would fail every remaining call too; anything else is this one spec.
      if (e instanceof ProviderOutageError) {
        rep.stopReason = e.message;
        break;
      }
      continue;
    }
    rep.checked++;
    const at = new Date(now).toISOString();
    const picked =
      verdict.confidence >= CONTRADICTION_CONFIDENCE &&
      verdict.supported >= 0 &&
      verdict.supported < asked.length
        ? asked[verdict.supported]!
        : undefined;
    // Each report the pick would set aside needs a ground of its own; one without leaves the
    // dispute open. A report stating the picked figure stands with it.
    const askedClaims = asked.map((i) => spec.claims[i]!);
    const grounds = new Map<number, ContradictionGround | "same">();
    let open = picked === undefined || !pickStands(spec.claims[picked]!);
    if (!open)
      for (const i of asked) {
        if (i === picked) continue;
        const pc = spec.claims[picked!]!;
        const c = spec.claims[i]!;
        const g = sameFigure(spec, pc, c) ? "same" : groundAgainst(spec, pc, c, askedClaims);
        if (!g) {
          open = true;
          break;
        }
        grounds.set(i, g);
      }
    if (open) {
      if (picked !== undefined) rep.unresolved++;
      // Asked, not answered: the one-shot marker still applies, so an undecidable disagreement
      // is not re-asked on every run.
      // A pick that wanted a ground keeps the evidence it was weighed on, so the dispute is asked
      // again when that evidence moves; one the model could not make is not.
      const { contradictionGroundsKey: _was, ...rest } = spec;
      void _was;
      const next: SpecAttribute = {
        ...rest,
        contradictionCheckedAt: at,
        ...(picked !== undefined ? { contradictionGroundsKey: groundsKey(spec) } : {}),
      };
      drones.upsert({
        ...drone,
        specs: drone.specs.map((s) => (s === spec ? next : s)),
        updatedAt: at,
      });
      continue;
    }
    const claims = spec.claims.map((c, i) => {
      if (!asked.includes(i)) return c;
      const g = grounds.get(i);
      const backed = i === picked || g === "same";
      return {
        ...c,
        adjudication: {
          verdict: backed ? ("supported" as const) : ("outlier" as const),
          confidence: verdict.confidence,
          at,
          ...(i === picked && verdict.reason ? { reason: verdict.reason } : {}),
          ...(!backed && g ? { ground: g, reason: `set aside: ${GROUND_TEXT[g]}` } : {}),
        },
      };
    });
    rep.outliers += claims.filter((c) => c.adjudication?.verdict === "outlier").length;
    const { contradictionGroundsKey: _settled, ...settled } = spec;
    void _settled;
    drones.upsert({
      ...drone,
      specs: drone.specs.map((s) =>
        s === spec ? { ...settled, claims, contradictionCheckedAt: at } : s,
      ),
      updatedAt: at,
    });
  }
  return rep;
}
