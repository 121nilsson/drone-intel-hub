import { serverServices } from "@/shared/infra/server-services.server";
import type { LedgerFacets, LedgerNarrowing, LedgerPage } from "@/shared/contracts/ledger-repo";
import {
  HEARTBEAT_EVENT_KINDS,
  type AutonomyActorKind,
  type AutonomyEvent,
  type AutonomyEventKind,
  type VerificationRunRecord,
  WITHDRAWAL_OF,
} from "@/shared/contracts/verification";

/**
 * The autonomy ledger (migrations/018). Rows are appended and never rewritten, except one field:
 * a withdrawal sets `reversed_by` on the event it undoes. Best-effort: a decision that cannot be
 * recorded is logged and dropped, never allowed to fail the work it describes. The catalogue is
 * the source of truth; this is how the loop's behaviour is audited and rolled back.
 */

/** Heartbeats kept of each kind, so a busy loop never shortens another's memory. Decisions are never pruned: `reversed_by` links point into them. */
const KEEP_HEARTBEATS = 2000;

export interface AutonomyEventInput {
  action: AutonomyEventKind;
  actor: string;
  actorKind: AutonomyActorKind;
  targetCollection: string;
  targetId: string;
  category?: string | null;
  verdict?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  checks?: unknown;
  confidence?: number | null;
  reversible?: boolean;
  correlationId?: string | null;
}

/** Records the event and returns its id, or null when it could not be recorded (best effort). */
export async function recordAutonomyEvent(input: AutonomyEventInput): Promise<string | null> {
  let id: string | null;
  try {
    const ledger = serverServices().ledger;
    id = await ledger.append({
      action: input.action,
      actor: input.actor.slice(0, 200),
      actorKind: input.actorKind,
      targetCollection: input.targetCollection.slice(0, 100),
      targetId: input.targetId.slice(0, 200),
      category: input.category ?? null,
      verdict: input.verdict ?? null,
      before: input.before,
      after: input.after,
      reason: input.reason?.slice(0, 2000) ?? null,
      checks: input.checks,
      confidence: input.confidence ?? null,
      reversible: input.reversible ?? true,
      correlationId: input.correlationId ?? null,
    });
    if ((HEARTBEAT_EVENT_KINDS as readonly string[]).includes(input.action)) {
      // Only heartbeat kinds, by explicit list, and never a row another event points back at.
      await ledger.pruneHeartbeats([input.action], KEEP_HEARTBEATS);
    }
  } catch (e) {
    console.error("[autonomy] could not record event", e);
    return null;
  }
  // A withdrawal that left no row must not mark an older applied event as reversed.
  if (!id) return null;
  await linkWithdrawal(input);
  return id;
}

/** A withdrawal points the event it undoes back at it. Best effort, like the record itself. */
async function linkWithdrawal(input: AutonomyEventInput): Promise<void> {
  const applied = WITHDRAWAL_OF[input.action];
  if (!applied) return;
  try {
    await serverServices().ledger.markReversed(
      input.action,
      applied,
      input.targetCollection.slice(0, 100),
      input.targetId.slice(0, 200),
    );
  } catch (e) {
    console.error("[autonomy] could not link a withdrawal to the event it undoes", e);
  }
}

/** A verification run, as the ledger records it: wherever the run happened, one row the same shape. */
export async function recordVerificationRunEvent(run: VerificationRunRecord): Promise<void> {
  await recordAutonomyEvent({
    action: "verification_run",
    actor: `verifier:${run.verifierVersion}`,
    actorKind: "verifier",
    targetCollection: "drones",
    targetId: "catalogue",
    verdict: run.missingText > 0 ? "partial" : "complete",
    before: run.before,
    after: run.after,
    reason:
      `${run.checked} claim(s) checked, ${run.changed} entry(ies) updated, ` +
      `${run.missingText} without source text`,
    // A run changes nothing by itself; the claims it re-verified carry their own verdicts.
    reversible: false,
  });
}

export interface LedgerPageRequest extends LedgerNarrowing {
  actions?: readonly string[];
  target?: string;
  before?: string;
  limit?: number;
}

/** Unlike `listAutonomyEvents`, a storage failure is thrown: the page shows it to the analyst. */
export async function readLedgerPage(req: LedgerPageRequest): Promise<LedgerPage> {
  return await serverServices().ledger.page({
    ...(req.actions?.length ? { actions: req.actions } : {}),
    ...(req.target ? { target: req.target } : {}),
    ...(req.before ? { before: req.before } : {}),
    ...(req.loop ? { loop: req.loop } : {}),
    ...(req.state ? { state: req.state } : {}),
    ...(req.changesOnly ? { changesOnly: true } : {}),
    limit: Math.min(Math.max(Math.floor(req.limit ?? 50), 1), 200),
  });
}

export async function readLedgerCounts(
  target?: string,
  since?: string,
  narrow: LedgerNarrowing = {},
): Promise<Record<string, number>> {
  return await serverServices().ledger.countsByAction(
    target || undefined,
    since || undefined,
    narrow,
  );
}

/** The loops and the quiet runs per day; null when the storage keeps no ledger to count. */
export async function readLedgerFacets(
  timeZone: string,
  target?: string,
): Promise<LedgerFacets | null> {
  return (await serverServices().ledger.facets?.(timeZone, target || undefined)) ?? null;
}

export async function listAutonomyEvents(limit = 100): Promise<AutonomyEvent[]> {
  try {
    return await serverServices().ledger.recent(Math.min(Math.max(limit, 1), 500));
  } catch (e) {
    console.error("[autonomy] could not read events", e);
    return [];
  }
}
