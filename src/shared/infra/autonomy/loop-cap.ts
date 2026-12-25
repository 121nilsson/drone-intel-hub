import { ENTRY_KIND_ACTOR } from "@/entities/drone/entry-kind";
import { WITHDRAWAL_OF, type AutonomyEvent } from "@/shared/contracts/verification";

/**
 * How many things a self-healing loop may apply in one run, read from its own ledger events
 * (docs/self-healing-identity-plan.md, "The lean contract", step 5). There is no trust table and
 * no analyst: the cap grows with the actions that survived a daily recheck and falls back when
 * the loop's recent actions keep being reversed.
 */

/** An action counts as survived once it has stood for one daily recheck. */
export const SURVIVAL_MS = 24 * 3_600_000;
/** Surviving actions it takes to earn one more per run. */
export const SURVIVORS_PER_STEP = 10;
/** The window the reversal rate is read over, newest applied events first. */
export const RATE_WINDOW = 20;
export const RATE_REDUCE = 0.3;
export const RATE_PAUSE = 0.5;
/** A paused loop restarts at cap 1 once its newest reversal is this old. */
export const RESTART_AFTER_MS = 7 * 24 * 3_600_000;
/**
 * Below this many applied events no rate is read: one reversal out of one action would otherwise
 * be 100 % and pause a loop that has barely begun.
 */
export const MIN_RATE_SAMPLE = 5;

export interface LoopCap {
  cap: number;
  survived: number;
  /** Reversed share of the last applied events, or null when there are too few to read. */
  reversalRate: number | null;
  reason: string;
}

/**
 * A loop's own events among those of the kinds it writes. Scopes and retirements are made by two
 * loops, a rule and a pair of readers: neither may live on the other's record, nor be stopped for
 * the other's mistakes. The withdrawals are kept for both, since they only date a reversal.
 */
export const ownEvents = (loop: string, events: readonly AutonomyEvent[]): AutonomyEvent[] =>
  events.filter(
    (e) =>
      WITHDRAWAL_OF[e.action] || (e.actor === ENTRY_KIND_ACTOR) === (loop === ENTRY_KIND_ACTOR),
  );

/**
 * `events` are one loop's applied events and, optionally, its withdrawal events (the kinds in
 * `WITHDRAWAL_OF`), which date the reversals. Order does not matter. `max` is the loop's ceiling.
 */
export function loopCap(
  events: readonly AutonomyEvent[],
  now: Date,
  opts: { max: number },
): LoopCap {
  const max = Math.max(1, opts.max);
  const withdrawals = new Map<string, AutonomyEvent>();
  const applied: AutonomyEvent[] = [];
  for (const e of events) {
    if (WITHDRAWAL_OF[e.action]) withdrawals.set(e.id, e);
    else applied.push(e);
  }
  applied.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  const survived = applied.filter(
    (e) => !e.reversedBy && now.getTime() - Date.parse(e.at) >= SURVIVAL_MS,
  ).length;
  const grown = Math.min(max, Math.max(1, 1 + Math.floor(survived / SURVIVORS_PER_STEP)));

  const recent = applied.slice(0, RATE_WINDOW);
  if (recent.length < MIN_RATE_SAMPLE)
    return { cap: grown, survived, reversalRate: null, reason: `${survived} survived` };
  const reversed = recent.filter((e) => e.reversedBy);
  const rate = reversed.length / recent.length;
  const share = `${reversed.length} of the last ${recent.length} applied were reversed`;

  if (rate > RATE_PAUSE) {
    // The reversal's own time when the withdrawal is in the list; its absence is read as recent.
    const newest = Math.max(
      ...reversed.map((e) => {
        const w = e.reversedBy ? withdrawals.get(e.reversedBy) : undefined;
        return w ? Date.parse(w.at) : now.getTime();
      }),
    );
    if (now.getTime() - newest >= RESTART_AFTER_MS)
      return { cap: 1, survived, reversalRate: rate, reason: `${share}; restarting at 1` };
    return { cap: 0, survived, reversalRate: rate, reason: `${share}; paused` };
  }
  if (rate > RATE_REDUCE)
    return { cap: 1, survived, reversalRate: rate, reason: `${share}; held at 1` };
  return { cap: grown, survived, reversalRate: rate, reason: `${survived} survived` };
}
