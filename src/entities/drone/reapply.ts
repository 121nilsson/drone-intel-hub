/**
 * When a decision the system withdrew may come back (docs/self-healing-identity-plan.md, section 8).
 * One rule for the four kinds that act on their own: alias, variant relation, merge and origin
 * fill. Pure: the caller passes the marker, the evidence it counts now, and the time.
 *
 * - An analyst's ruling is final and is the caller's check (`ruled`): nothing returns over it.
 * - It needs strictly more independent evidence than the most it ever rested on (`peakEvidence`).
 * - A cool-down since the withdrawal has to pass: 1, 2, 4, then 8 days for flap 1, 2, 3, 4 and on.
 * - From the third flap it is `disputed`: two more independent sources than its peak, and the
 *   longest cool-down. Flapping on thin evidence is a sign the evidence does not decide it.
 */

/** Cool-down in days after flap 1, 2, 3 and 4 or more. */
export const COOLDOWN_DAYS = [1, 2, 4, 8] as const;
/** The flap at which a decision becomes disputed. */
export const DISPUTED_FROM_FLAP = 3;
/** Extra independent evidence a disputed decision needs beyond its peak. */
export const DISPUTED_EXTRA_EVIDENCE = 2;

const DAY_MS = 86_400_000;

/** The part of an automatic marker this module reads and writes (every kind carries it). */
export interface WithdrawalHistory {
  revokedAt?: string;
  /** How many times the system has withdrawn this decision. */
  flaps?: number;
  /** The most independent evidence the decision has rested on, at an apply or a withdrawal. */
  peakEvidence?: number;
}

/** Withdrawals so far; a marker revoked before flaps were counted has had one. */
export function flapsOf(marker: WithdrawalHistory): number {
  return Math.max(marker.flaps ?? 0, marker.revokedAt ? 1 : 0);
}

/** From the third flap a decision is disputed, withdrawn or applied. */
export const isDisputed = (marker: WithdrawalHistory | undefined): boolean =>
  !!marker && flapsOf(marker) >= DISPUTED_FROM_FLAP;

/** The cool-down in ms after the marker's latest withdrawal. */
export function cooldownMs(marker: WithdrawalHistory): number {
  const flaps = flapsOf(marker);
  if (flaps < 1) return 0;
  if (isDisputed(marker)) return COOLDOWN_DAYS[COOLDOWN_DAYS.length - 1]! * DAY_MS;
  return COOLDOWN_DAYS[Math.min(flaps, COOLDOWN_DAYS.length) - 1]! * DAY_MS;
}

/** The fields a revoke writes: the withdrawal, one more flap, and the peak evidence. */
export function withdrawal(
  marker: WithdrawalHistory,
  /** What the decision rested on when it was applied (the kind's own count). */
  stoodOn: number,
  at: string,
  /** What the evidence counts now, when the withdrawing code has read it. */
  evidenceNow?: number,
): { revokedAt: string; flaps: number; peakEvidence: number } {
  return {
    revokedAt: at,
    flaps: (marker.flaps ?? 0) + 1,
    peakEvidence: Math.max(marker.peakEvidence ?? 0, stoodOn, evidenceNow ?? 0),
  };
}

/** What a new marker keeps from the withdrawn one it replaces: the flaps and the peak. */
export function carriedHistory(
  previous: WithdrawalHistory | undefined,
  /** What the new marker rests on. */
  stoodOn: number,
): { flaps?: number; peakEvidence?: number } {
  if (!previous || !flapsOf(previous)) return {};
  return {
    flaps: flapsOf(previous),
    peakEvidence: Math.max(previous.peakEvidence ?? 0, stoodOn),
  };
}

export interface ReapplyCheck {
  ok: boolean;
  /** Why not, in a sentence fit for a ledger reason or a block. */
  reason?: string;
  /** The evidence count it needs. */
  needed: number;
  /** Earliest time the cool-down allows (ISO), when there was a withdrawal. */
  notBefore?: string;
}

/** True once the cool-down since the withdrawal has passed (also for a marker never withdrawn). */
export function cooldownOver(marker: WithdrawalHistory, now: number): boolean {
  if (!marker.revokedAt) return true;
  const at = Date.parse(marker.revokedAt);
  return Number.isNaN(at) || now - at >= cooldownMs(marker);
}

/**
 * May the withdrawn decision return? `stoodOn` is the count on the marker itself, `evidence` what
 * is counted now. A marker that was never withdrawn is always allowed. An analyst's ruling is
 * `ruled`: it blocks for good.
 */
export function reapplyCheck(
  marker: WithdrawalHistory | undefined,
  now: { evidence: number; stoodOn: number; at: number; ruled?: boolean },
): ReapplyCheck {
  if (!marker?.revokedAt) return { ok: true, needed: 0 };
  if (now.ruled) return { ok: false, needed: Infinity, reason: "an analyst ruled on it" };
  const peak = Math.max(marker.peakEvidence ?? 0, now.stoodOn);
  const disputed = isDisputed(marker);
  const needed = peak + (disputed ? DISPUTED_EXTRA_EVIDENCE : 1);
  const notBefore = new Date(
    (Date.parse(marker.revokedAt) || 0) + cooldownMs(marker),
  ).toISOString();
  const tag = disputed ? "disputed after " : "";
  if (now.evidence < needed)
    return {
      ok: false,
      needed,
      notBefore,
      reason: `withdrawn on ${peak} piece(s) of evidence (${tag}${flapsOf(marker)} withdrawal(s)); it needs ${needed} and has ${now.evidence}`,
    };
  if (!cooldownOver(marker, now.at))
    return {
      ok: false,
      needed,
      notBefore,
      reason: `withdrawn on ${marker.revokedAt} (${flapsOf(marker)} withdrawal(s)); it waits until ${notBefore}`,
    };
  return { ok: true, needed, notBefore };
}
