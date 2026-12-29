import type { DispatchRepository } from "@/shared/contracts/repository";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { archiveVersions, isStale, requeueStale } from "@/shared/infra/ingest/requeue";
import { serverServices } from "@/shared/infra/server-services.server";
import { describeShift, type ProbeShift } from "./probe-standing";
import { pipelineShift } from "./probe-standing.server";
import {
  heldAgainst,
  holdInForce,
  REREAD_MAX_HOLD_MS,
  REREAD_WAIT_MS,
  rereadDecision,
  type HoldEvent,
  type RereadRelease,
} from "./reread-hold";

/**
 * The server side of the archive re-read hold (reread-hold.ts): reads this pipeline version's
 * hold events from the ledger and the probes' reading of the version, decides, and writes the
 * event when the state changes. The ledger is its only state.
 */

export const PROBE_BRAKE_ACTOR = "probe-brake";
const ARCHIVE_TARGET = "archive";
const EVENTS_READ = 100;
const HOURS = 3_600_000;

export interface RereadStanding {
  /** Whether the sync may hand stale posts back for re-analysis now. */
  run: boolean;
  /** Set once, when the hold starts with no probe evidence: the caller starts a probe run. */
  startProbes: boolean;
  /** For the sync's log line when the re-read is held. */
  reason: string;
}

const RUN: RereadStanding = { run: true, startProbes: false, reason: "" };

const fieldsOf = (ev: AutonomyEvent) =>
  (ev.after ?? {}) as { pipeline?: unknown; previous?: unknown };

async function versionEvents(): Promise<HoldEvent[]> {
  const events = await serverServices().ledger.byActions(
    ["pipeline_reread_held", "pipeline_reread_released"],
    EVENTS_READ,
  );
  return events
    .filter((ev) => fieldsOf(ev).pipeline === PIPELINE_VERSION)
    .map((ev) => {
      const previous = fieldsOf(ev).previous;
      return {
        action: ev.action as HoldEvent["action"],
        at: ev.at,
        verdict: ev.verdict,
        ...(typeof previous === "string" ? { previous } : {}),
      };
    });
}

const numbers = (shift: ProbeShift | undefined) =>
  shift ? { paired: shift.paired, worse: shift.worse, better: shift.better, p: shift.p } : {};

const RELEASED: Record<RereadRelease, string> = {
  passed: "the known-answer probes read no worse than under the version the archive is in",
  unprobed: `the probes did not cover it within ${REREAD_WAIT_MS / HOURS} hours`,
  max_age: `it was held for ${REREAD_MAX_HOLD_MS / (24 * HOURS)} days; new posts are read by this version in any case`,
  no_baseline: "the versions the stale posts are in have no probe readings to compare with",
};

/**
 * May the sync re-read the archive under the current pipeline version? `baselines` are the
 * versions the archive is in (`archiveVersions`): the comparison is with those and not with
 * whatever was deployed last, so a version held as worse is never what its successor is measured
 * against.
 *
 * A failed read of the ledger or the probes lets the re-read run, as it did before there was a
 * hold, and so does a first hold that could not be written: without its event neither clock
 * would ever start. The brake never stops work on what it could not read or record.
 */
export async function rereadStanding(
  input: { baselines?: readonly string[]; now?: Date } = {},
): Promise<RereadStanding> {
  if (!autonomySwitchEnabled("probe_brake")) return RUN;
  if (!serverServices().backend.capabilities.sql) return RUN;
  const now = input.now ?? new Date();
  try {
    const events = await versionEvents();
    if (events.some((e) => e.action === "pipeline_reread_released")) return RUN;
    const compared = await pipelineShift(input.baselines ?? []);
    const baseline = compared?.baseline;
    const shift = compared?.shift;
    const against = heldAgainst(events);
    const decision = rereadDecision({
      now: now.getTime(),
      events,
      shift,
      regraded: !!against && !!input.baselines?.includes(against),
    });
    const after = {
      pipeline: PIPELINE_VERSION,
      ...(baseline ? { previous: baseline } : {}),
      ...numbers(shift),
    };
    if (decision.run) {
      if (decision.release)
        await recordAutonomyEvent({
          action: "pipeline_reread_released",
          actor: PROBE_BRAKE_ACTOR,
          actorKind: "system",
          targetCollection: "dispatches",
          targetId: ARCHIVE_TARGET,
          category: "probe_brake",
          verdict: decision.release,
          after,
          reason: `Archive re-read under ${PIPELINE_VERSION} let through: ${RELEASED[decision.release]}${shift && (decision.release === "passed" || decision.release === "max_age") ? ` (${describeShift(shift)})` : ""}`,
          reversible: false,
        });
      return RUN;
    }
    const reason =
      decision.hold === "regressed"
        ? `the known-answer probes read worse under ${PIPELINE_VERSION} than under ${baseline ?? against}: ${shift ? describeShift(shift) : "found before the grading rules changed"}; held for at most ${REREAD_MAX_HOLD_MS / (24 * HOURS)} days`
        : `waiting for the known-answer probes to read ${PIPELINE_VERSION} (${shift?.paired ?? 0} post(s) read under both versions so far), at most ${REREAD_WAIT_MS / HOURS} hours`;
    if (decision.record) {
      const id = await recordAutonomyEvent({
        action: "pipeline_reread_held",
        actor: PROBE_BRAKE_ACTOR,
        actorKind: "system",
        targetCollection: "dispatches",
        targetId: ARCHIVE_TARGET,
        category: "probe_brake",
        verdict: decision.hold,
        after,
        reason: `Archive re-read held: ${reason}`,
        reversible: true,
      });
      // With an earlier hold event the clocks are running, so the hold stands unrecorded.
      if (!id && !events.some((e) => e.action === "pipeline_reread_held")) {
        console.error("[probe-brake] the hold could not be recorded; letting the re-read run");
        return RUN;
      }
    }
    return { run: false, startProbes: decision.startProbes, reason };
  } catch (e) {
    console.error("[probe-brake] could not decide on the archive re-read; letting it run", e);
    return RUN;
  }
}

/**
 * The hold the alert tells of: this version's re-read is held because the probes read worse.
 * Undefined while only waiting, once released or past its maximum age, and with the brake off.
 */
export async function rereadHoldInForce(
  now: Date = new Date(),
): Promise<{ pipeline: string; since: string; until: string } | undefined> {
  if (!autonomySwitchEnabled("probe_brake")) return undefined;
  if (!serverServices().backend.capabilities.sql) return undefined;
  const hold = holdInForce(await versionEvents(), now.getTime());
  return hold ? { pipeline: PIPELINE_VERSION, ...hold } : undefined;
}

/**
 * The version a hold that is not yet released compares with, so the probes read the posts that
 * version read first. Undefined with the brake off. Throws on a storage failure.
 */
export async function holdBaseline(): Promise<string | undefined> {
  if (!autonomySwitchEnabled("probe_brake")) return undefined;
  if (!serverServices().backend.capabilities.sql) return undefined;
  return heldAgainst(await versionEvents());
}

/**
 * Start a probe run now, without waiting for it: a new pipeline version should not wait for the
 * nightly run before its re-read can be judged. It runs as the scheduled job does, under the
 * probes' own daily ceiling, and `runProbes` refuses a second run while one is under way.
 */
export function startProbeRun(): void {
  void (async () => {
    try {
      const { runProbes } = await import("./probes.server");
      const { probeOutcome, recordTaskRun } = await import("@/shared/infra/task-runs.server");
      await recordTaskRun("evaluation:probes", "schedule", () => runProbes(), probeOutcome);
    } catch (e) {
      console.error("[probe-brake] the probe run it started failed", e);
    }
  })();
}

/** `rereadStanding` for the versions these posts are in, starting the probes when it asks for them. */
export async function staleStanding(
  posts: readonly RawDispatch[],
  opts: { now?: Date; start?: () => void } = {},
): Promise<RereadStanding> {
  const standing = await rereadStanding({
    baselines: archiveVersions(posts),
    ...(opts.now ? { now: opts.now } : {}),
  });
  if (standing.startProbes) (opts.start ?? startProbeRun)();
  return standing;
}

/**
 * The sync's re-read of stale posts, through the hold: hands up to `limit` of them back for
 * analysis unless the hold says wait. Asked only when there is something to re-read.
 */
export async function requeueStaleWhenClear(
  dispatches: DispatchRepository,
  limit: number,
  opts: { now?: Date; start?: () => void } = {},
): Promise<{ requeued: number; held?: string }> {
  const all = dispatches.list();
  if (!all.some(isStale)) return { requeued: 0 };
  const standing = await staleStanding(all, opts);
  if (!standing.run) return { requeued: 0, held: standing.reason };
  return { requeued: requeueStale(dispatches, limit) };
}
