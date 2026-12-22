import { AUDIT_BUDGET, errorRateUpperBound } from "@/entities/drone/audit";
import type { AutonomyEvent, AutonomyEventKind } from "@/shared/contracts/verification";
import { WITHDRAWAL_OF } from "@/shared/contracts/verification";

/**
 * Who found that an autonomous decision was wrong (plan for known answers, step 4). Read from the
 * withdrawal that took it back, never stored: the actor and reason already say it, and reading
 * them applies to every decision in the ledger, not only those taken back after today.
 *
 * Only a finder outside the system that made the decision counts towards its error rate:
 *  - analyst: a person took it back;
 *  - probe: the known-answer probes showed it wrong (a model route they withdrew, actor
 *    `evaluation:probes`; no other decision kind is taken back by a probe yet);
 *  - external: an outside reference contradicted it (not yet wired either).
 * The system's own findings are reported beside it and never counted as independent:
 *  - self_recheck: the loop that made it took it back when its own evidence stopped holding;
 *  - invariant / breaker: the nightly check of the catalogue, or the breaker of a paused loop;
 *  - ai_brake: two readers from different model families (identity:jury). Outside the loop, but
 *    still the system judging itself.
 *  - other: any other automated actor (a repair, another loop).
 * Pure.
 */

export type Finder =
  | "analyst"
  | "probe"
  | "external"
  | "self_recheck"
  | "invariant"
  | "breaker"
  | "ai_brake"
  | "other";

export const FINDERS: readonly Finder[] = [
  "analyst",
  "probe",
  "external",
  "ai_brake",
  "invariant",
  "breaker",
  "self_recheck",
  "other",
];

/** The finders whose findings count as independent of the system. */
export const INDEPENDENT_FINDERS: ReadonlySet<Finder> = new Set(["analyst", "probe", "external"]);

const INVARIANTS_ACTOR = "identity:invariants";
const JURY_ACTOR = "identity:jury";

export function finderOf(
  withdrawal: Pick<AutonomyEvent, "actor" | "actorKind" | "reason">,
  applied?: Pick<AutonomyEvent, "actor">,
): Finder {
  if (withdrawal.actorKind === "analyst" || withdrawal.actor.startsWith("analyst"))
    return "analyst";
  if (withdrawal.actor.startsWith("evaluation:probes")) return "probe";
  if (withdrawal.actor.startsWith("external:")) return "external";
  if (withdrawal.actor === INVARIANTS_ACTOR)
    return withdrawal.reason?.startsWith("breaker:") ? "breaker" : "invariant";
  if (withdrawal.actor === JURY_ACTOR) return "ai_brake";
  if (applied && withdrawal.actor === applied.actor) return "self_recheck";
  return "other";
}

export interface FinderRow {
  /** The applied kind, e.g. alias_auto_applied. */
  applied: AutonomyEventKind;
  /** Decisions of this kind made in the window that can be taken back. */
  made: number;
  /** Of those, taken back, by who found the error. */
  takenBack: Record<Finder, number>;
  /** Taken back by an independent finder: the numerator of the error rate. */
  independent: number;
  /** One-sided 95 % upper bound on the independently found error rate. */
  bound: number;
  /** The ledger read was cut at its limit: older decisions in the window are not counted. */
  truncated: boolean;
}

export interface FinderReport {
  windowDays: number;
  rows: FinderRow[];
  budget: number;
}

const emptyCounts = () => Object.fromEntries(FINDERS.map((f) => [f, 0])) as Record<Finder, number>;

/**
 * Per decision kind, what the window's decisions came to. `applied` holds the applied events of
 * each kind (newest first, as read), `withdrawals` every withdrawal event the reversals point at.
 */
export function finderReport(args: {
  now: Date;
  windowDays: number;
  applied: ReadonlyMap<AutonomyEventKind, { events: readonly AutonomyEvent[]; truncated: boolean }>;
  withdrawals: readonly AutonomyEvent[];
}): FinderReport {
  const start = args.now.getTime() - args.windowDays * 86_400_000;
  const byId = new Map(args.withdrawals.map((w) => [w.id, w]));
  const rows: FinderRow[] = [];
  for (const [kind, { events, truncated }] of args.applied) {
    // A decision nobody can take back would only make the error rate look lower. One that was
    // taken back counts whatever its flag says, or a changed flag could lower the rate.
    const inWindow = events.filter(
      (e) => (e.reversible || e.reversedBy) && Date.parse(e.at) >= start,
    );
    if (!inWindow.length) continue;
    const takenBack = emptyCounts();
    for (const e of inWindow) {
      if (!e.reversedBy) continue;
      const w = byId.get(e.reversedBy);
      takenBack[w ? finderOf(w, e) : "other"]++;
    }
    const independent = [...INDEPENDENT_FINDERS].reduce((n, f) => n + takenBack[f], 0);
    rows.push({
      applied: kind,
      made: inWindow.length,
      takenBack,
      independent,
      bound: errorRateUpperBound(inWindow.length, independent),
      // Cut at the limit and the oldest read is still inside the window: some were not read.
      truncated: truncated && Date.parse(events[events.length - 1]!.at) >= start,
    });
  }
  rows.sort((a, b) => b.made - a.made || a.applied.localeCompare(b.applied));
  return { windowDays: args.windowDays, rows, budget: AUDIT_BUDGET };
}

/** The applied kinds a withdrawal can take back. */
export const APPLIED_KINDS: readonly AutonomyEventKind[] = [
  ...new Set(Object.values(WITHDRAWAL_OF)),
];
export const WITHDRAWAL_KINDS = Object.keys(WITHDRAWAL_OF) as AutonomyEventKind[];
