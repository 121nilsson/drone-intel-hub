import {
  collectiveIndex,
  entryNameFailure,
  RETIRE_AUTO_CATEGORY,
  retireGate,
  retireProtection,
  retiredInForce,
  withdrawRetirement,
  withRetirement,
  type RetireContext,
} from "@/entities/drone/entry-retirement";
import type { Candidate, Drone } from "@/entities/drone/types";
import { DocumentConflictError } from "@/shared/contracts/store";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The identity loop that retires an entry whose name today's rules say is not a system
 * (entities/drone/entry-retirement.ts), and restores one whose name stops failing the rule or that
 * gains a protection.
 *
 * Why it may run without an analyst: the gate is deterministic and reads only the name and what an
 * analyst or an earlier loop wrote on the record, never a model or a report; a retirement files and
 * deletes nothing (the entry only leaves the readers' catalogue, `catalogueView`), so restoring it
 * brings everything back; the marker keeps the rule and the sentence; every retirement and restore
 * is a ledger event; the cap comes from the loop's own ledger; and an analyst who restores an entry
 * keeps it for good (`retireReview`), which counts as a reversal against the loop's cap.
 */

export const MAX_RETIRE_PER_RUN = 3;
export const MAX_RETIRE_CHECKS_PER_RUN = 50;
export const RETIRE_RECHECK_MS = 24 * 3_600_000;
export const RETIRE_ACTOR = "identity:retire";

export interface RetirePromotionReport {
  ran: boolean;
  reason: string;
  checked: number;
  applied: string[];
  withdrawn: string[];
  /** An analyst's restores whose reversal is now in the ledger. */
  settled: number;
}

const skipped = (reason: string): RetirePromotionReport => ({
  ran: false,
  reason,
  checked: 0,
  applied: [],
  withdrawn: [],
  settled: 0,
});

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

/** What leaves the readers' catalogue with the entry. */
const heldBy = (d: Drone) => ({
  claims: d.specs.reduce((n, s) => n + s.claims.length, 0),
  events: d.reportedEvents?.length ?? 0,
});

/** The ledger event for an entry retired. */
export function entryRetiredEvent(args: {
  drone: Drone;
  actor: string;
  reason: string;
}): EventInput {
  const auto = args.drone.retiredAuto;
  return {
    action: "entry_auto_retired",
    actor: args.actor,
    actorKind: "system",
    targetCollection: "drones",
    targetId: args.drone.id,
    category: RETIRE_AUTO_CATEGORY,
    before: { retired: false, name: args.drone.name },
    after: {
      retired: true,
      rule: auto?.rule ?? null,
      name: auto?.name ?? args.drone.name,
      ...heldBy(args.drone),
    },
    reason: args.reason,
    reversible: true,
  };
}

/** The ledger event for a retirement taken back, by the loop, the breaker or an analyst. */
export function entryRestoredEvent(args: {
  drone: Drone;
  actor: string;
  actorKind: "system" | "analyst";
  reason: string;
}): EventInput {
  const auto = args.drone.retiredAuto;
  return {
    action: "entry_auto_restored",
    actor: args.actor,
    actorKind: args.actorKind,
    targetCollection: "drones",
    targetId: args.drone.id,
    category: RETIRE_AUTO_CATEGORY,
    before: { retired: true, rule: auto?.rule ?? null, name: auto?.name ?? args.drone.name },
    after: { retired: false },
    reason: args.reason,
    reversible: true,
  };
}

const olderThan = (at: string | undefined, now: number) =>
  !at || Number.isNaN(Date.parse(at)) || now - Date.parse(at) >= RETIRE_RECHECK_MS;

export async function runRetirePromotion(
  opts: { now?: Date; maxApply?: number; maxChecks?: number } = {},
): Promise<RetirePromotionReport> {
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const documents = await services.backend.documents();
  const rows = new Map<string, { doc: Drone; rev: number }>();
  for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  const stored = () => [...rows.values()].map((r) => r.doc);

  /** Write a stored document at the revision this run read; false when it moved on. */
  const save = async (doc: Drone): Promise<boolean> => {
    const row = rows.get(doc.id);
    if (!row) return false;
    try {
      rows.set(doc.id, { doc, rev: await documents.put("drones", doc, row.rev) });
      return true;
    } catch (e) {
      if (e instanceof DocumentConflictError) return false;
      throw e;
    }
  };

  const report: RetirePromotionReport = { ...skipped("ok"), ran: true };

  // 0. An analyst's restore is owed its ledger event, which is what counts it as a reversal of
  // this loop. It is bookkeeping, not a change to the catalogue, so it is done with the switch off too.
  for (const doc of stored()) {
    const auto = doc.retiredAuto;
    if (!doc.retireReview || !auto?.revokedAt || auto.reversalRecorded) continue;
    if (!(await save({ ...doc, retiredAuto: { ...auto, reversalRecorded: true } }))) continue;
    report.settled++;
    await recordAutonomyEvent(
      entryRestoredEvent({
        drone: doc,
        actor: "analyst",
        actorKind: "analyst",
        reason: `an analyst restored ${doc.name}, which the system had retired; it is never retired again`,
      }),
    );
  }

  if (!autonomySwitchEnabled("identity_retire"))
    return { ...report, ran: false, reason: "switched off" };

  const maxApply =
    opts.maxApply ??
    (await readLoopCap(RETIRE_ACTOR, ["entry_auto_retired"], MAX_RETIRE_PER_RUN, now)).cap;
  const maxChecks = opts.maxChecks ?? MAX_RETIRE_CHECKS_PER_RUN;
  const candidates: Candidate[] = ((await documents.load("candidates")) ?? []).map((r) => r.doc);
  const collective = collectiveIndex(stored());
  const context = (): RetireContext => ({
    stored: stored(),
    candidates,
    now: now.getTime(),
    collective,
  });

  // 1. Recheck what is retired, first, so a restore is never starved by new retirements.
  for (const doc of stored()) {
    if (!retiredInForce(doc)) continue;
    const failure = entryNameFailure(doc, collective);
    const protection = retireProtection(doc, context(), failure?.about);
    // Two readers retired it for what the reports say it is (entry-kind.server.ts): a name that
    // passes the rules is why it came to them. A protection restores it like any other.
    if ((failure || doc.retiredAuto?.rule === "readers") && !protection) {
      if (olderThan(doc.retiredAuto?.checkedAt, now.getTime()))
        await save({ ...doc, retiredAuto: { ...doc.retiredAuto!, checkedAt: at } });
      continue;
    }
    const why = protection
      ? `it gained a protection: ${protection}`
      : "its name no longer fails the rules";
    const next = withdrawRetirement(doc, why, at);
    if (!next || !(await save(next))) continue;
    report.withdrawn.push(doc.id);
    await recordAutonomyEvent(
      entryRestoredEvent({
        drone: doc,
        actor: RETIRE_ACTOR,
        actorKind: "system",
        reason: `${doc.name} is no longer retired - ${why}`,
      }),
    );
  }

  // 2. Retire what the rules say is not a system, at most the cap.
  for (const doc of stored().sort((a, b) => a.id.localeCompare(b.id))) {
    if (report.checked >= maxChecks || report.applied.length >= maxApply) break;
    if (retiredInForce(doc)) continue;
    const gate = retireGate(doc, context());
    if (!gate.failure) continue;
    report.checked++;
    if (!gate.pass) continue;
    const next = withRetirement(doc, gate.failure, at);
    if (!(await save(next))) continue;
    report.applied.push(doc.id);
    const held = heldBy(doc);
    await recordAutonomyEvent(
      entryRetiredEvent({
        drone: next,
        actor: RETIRE_ACTOR,
        reason: `${doc.name} is not a system: ${gate.failure.reason}; ${held.claims} claim(s) and ${held.events} event(s) stay on it, out of the catalogue`,
      }),
    );
  }
  return report;
}
