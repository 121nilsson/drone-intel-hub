import type { ProbeShift } from "./probe-standing";

/**
 * Whether the sync may re-read the archive under a new pipeline version, decided from what the
 * known-answer probes say about that version and from how long the re-read has waited. Pure; the
 * reader and the ledger writes are in reread-hold.server.ts.
 *
 * A new pipeline version reads new posts at once: that is what was deployed. The archive is
 * different, because re-reading it replaces thousands of stored readings with the new version's,
 * and nothing puts the old ones back. So the re-read waits until the probes have read the same
 * posts under this version and under the one the archive is in, and is held while they read
 * worse. It never waits for a person: with no probe evidence it starts after `REREAD_WAIT_MS`,
 * and a version the probes do call worse is re-read anyway after `REREAD_MAX_HOLD_MS`, since new
 * posts are read by it all the while.
 */

/** How long the re-read waits for the probes to cover the new version. */
export const REREAD_WAIT_MS = 36 * 3_600_000;
/** How long a version the probes call worse keeps the archive from being re-read. */
export const REREAD_MAX_HOLD_MS = 7 * 86_400_000;

export interface HoldEvent {
  action: "pipeline_reread_held" | "pipeline_reread_released";
  at: string;
  verdict?: string | undefined;
  /** The version the hold compares with: the one the archive is in. */
  previous?: string | undefined;
}

export type RereadRelease = "passed" | "unprobed" | "max_age" | "no_baseline";
export type RereadHold = "waiting" | "regressed";

export type RereadDecision =
  /** `release` is set when this is the moment the re-read is let through, to be recorded once. */
  | { run: true; release?: RereadRelease }
  /** `record` when the hold, or its turning from waiting to regressed, is not in the ledger yet. */
  | { run: false; hold: RereadHold; record: boolean; startProbes: boolean };

const released = (events: readonly HoldEvent[]) =>
  events.some((e) => e.action === "pipeline_reread_released");

/** When the version's first hold began, whatever its kind: both clocks count from it. */
function heldSince(events: readonly HoldEvent[]): number | undefined {
  const at = events
    .filter((e) => e.action === "pipeline_reread_held")
    .map((e) => Date.parse(e.at))
    .filter(Number.isFinite);
  return at.length ? Math.min(...at) : undefined;
}

/**
 * `events` are this pipeline version's hold and release events; `shift` is the probes' reading
 * of this version against the one the archive is in, undefined when that one was never probed.
 */
export function rereadDecision(input: {
  now: number;
  events: readonly HoldEvent[];
  shift: ProbeShift | undefined;
  /**
   * The archive is still in the version the hold compares with, so what went away is the
   * comparison: that version's probes were graded by other rules (PROBE_GRADER_VERSION).
   */
  regraded?: boolean;
}): RereadDecision {
  const { now, events, shift } = input;
  // Let through once is let through for the version: a later probe run does not stop a re-read
  // that is under way, it would only leave the archive half in one version and half in the other.
  if (released(events)) return { run: true };
  const since = heldSince(events);
  const calledWorse = events.some(
    (e) => e.action === "pipeline_reread_held" && e.verdict === "regressed",
  );
  // A grader change says nothing about the version it was held for: the hold runs its time out.
  if (!shift && input.regraded && calledWorse && since !== undefined)
    return now - since >= REREAD_MAX_HOLD_MS
      ? { run: true, release: "max_age" }
      : { run: false, hold: "regressed", record: false, startProbes: false };
  // Nothing to compare with: the re-read runs. A hold that was in force is ended in the ledger,
  // so the alert and the probes' reading order do not outlive it.
  if (!shift) return since === undefined ? { run: true } : { run: true, release: "no_baseline" };
  const waited = since === undefined ? 0 : now - since;
  if (shift.verdict === "no_regression") return { run: true, release: "passed" };
  if (shift.verdict === "too_few") {
    if (since !== undefined && waited >= REREAD_WAIT_MS) return { run: true, release: "unprobed" };
    return {
      run: false,
      hold: "waiting",
      record: since === undefined,
      startProbes: since === undefined,
    };
  }
  if (since !== undefined && waited >= REREAD_MAX_HOLD_MS) return { run: true, release: "max_age" };
  return {
    run: false,
    hold: "regressed",
    record: !calledWorse,
    startProbes: false,
  };
}

/**
 * The regressed hold in force for a version, from its events: since when, and when it ends at the
 * latest. Undefined while only waiting, once released, and once its maximum age has passed (the
 * sync lets the re-read through then, but only the next time there is something to re-read).
 */
export function holdInForce(
  events: readonly HoldEvent[],
  now: number,
): { since: string; until: string } | undefined {
  if (released(events)) return undefined;
  const regressed = events
    .filter((e) => e.action === "pipeline_reread_held" && e.verdict === "regressed")
    .map((e) => e.at)
    .sort();
  const first = heldSince(events);
  if (!regressed[0] || first === undefined) return undefined;
  const until = first + REREAD_MAX_HOLD_MS;
  return now < until ? { since: regressed[0], until: new Date(until).toISOString() } : undefined;
}

/** The version an unreleased hold compares with, for the probes to read its posts first. */
export function heldAgainst(events: readonly HoldEvent[]): string | undefined {
  if (released(events)) return undefined;
  return events.find((e) => e.action === "pipeline_reread_held" && e.previous)?.previous;
}
