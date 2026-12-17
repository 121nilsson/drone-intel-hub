import type { ProbeShift } from "./probe-standing";

/**
 * Whether the sync may re-read the archive under a new pipeline version, decided from what the
 * known-answer probes say about that version and from how long the re-read has waited. Pure; the
 * reader and the ledger writes are in reread-hold.server.ts.
 *
 * A new pipeline version reads new posts at once: that is what was deployed. The archive is
 * different, because re-reading it replaces thousands of stored readings with the new version's,
 * and nothing puts the old ones back. So the re-read waits until the probes have read the same
 * posts under both versions, and is held while they read worse. It never waits for a person: with
 * no probe evidence it starts after `REREAD_WAIT_MS`, and a version the probes do call worse is
 * re-read anyway after `REREAD_MAX_HOLD_MS`, since new posts are read by it all the while.
 */

/** How long the re-read waits for the probes to cover the new version. */
export const REREAD_WAIT_MS = 36 * 3_600_000;
/** How long a version the probes call worse keeps the archive from being re-read. */
export const REREAD_MAX_HOLD_MS = 7 * 86_400_000;

export interface HoldEvent {
  action: "pipeline_reread_held" | "pipeline_reread_released";
  at: string;
  verdict?: string | undefined;
}

export type RereadRelease = "passed" | "unprobed" | "max_age";
export type RereadHold = "waiting" | "regressed";

export type RereadDecision =
  /** `release` is set when this is the moment the re-read is let through, to be recorded once. */
  | { run: true; release?: RereadRelease }
  /** `record` when the hold, or its turning from waiting to regressed, is not in the ledger yet. */
  | { run: false; hold: RereadHold; record: boolean; startProbes: boolean };

/**
 * `events` are this pipeline version's hold and release events; `shift` is the probes' reading
 * of this version against the previous one, undefined when no earlier version was ever probed.
 */
export function rereadDecision(input: {
  now: number;
  events: readonly HoldEvent[];
  shift: ProbeShift | undefined;
}): RereadDecision {
  const { now, events, shift } = input;
  // Let through once is let through for the version: a later probe run does not stop a re-read
  // that is under way, it would only leave the archive half in one version and half in the other.
  if (events.some((e) => e.action === "pipeline_reread_released")) return { run: true };
  if (!shift) return { run: true };
  const held = events.filter((e) => e.action === "pipeline_reread_held");
  const since = held.length ? Math.min(...held.map((e) => Date.parse(e.at))) : undefined;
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
    record: !held.some((e) => e.verdict === "regressed"),
    startProbes: false,
  };
}

/** The regressed hold in force for a version, from its events; undefined once it was released. */
export function holdInForce(events: readonly HoldEvent[]): { since: string } | undefined {
  if (events.some((e) => e.action === "pipeline_reread_released")) return undefined;
  const regressed = events
    .filter((e) => e.action === "pipeline_reread_held" && e.verdict === "regressed")
    .map((e) => e.at)
    .sort();
  return regressed[0] ? { since: regressed[0] } : undefined;
}
