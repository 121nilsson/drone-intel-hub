import {
  PROVIDER_OUTAGE_KINDS,
  QUEUE_ROW,
  nextCooldown,
  providerErrorKind,
  type Cooldown,
  type SyncReport,
  type WorkProgress,
} from "@/shared/infra/ingest/auto-ingest";
import { serverServices } from "../server-services.server";
import { parseSyncCooldown, readSyncState } from "../sync-state-read.server";
import { scheduledDispatchCapture } from "../dispatch-capture/capture-event.server";

export type { SyncState } from "../sync-state-read.server";
export { readSyncState };

function parseCooldown(raw: unknown): Cooldown | null {
  return parseSyncCooldown(raw);
}

async function readCooldown(): Promise<Cooldown | null> {
  return parseCooldown(await serverServices().sourceSync.readCooldown());
}

async function writeCooldown(cooldown: Cooldown) {
  await serverServices().sourceSync.writeCooldown(cooldown);
}

async function clearCooldown() {
  await serverServices().sourceSync.clearCooldown();
}

async function writeProgress(progress: WorkProgress) {
  await serverServices().sourceSync.writeProgress(progress);
}

/**
 * Claim the throttle slot (the adapter makes this a compare-and-swap): overlapping cron ticks or
 * a manual click cannot both win, so a second run cannot start while one is in flight. Returns
 * false when the minimum interval has not elapsed. Timestamps the *start* of a run, which also
 * bounds retry frequency after a slow or failing run.
 */
async function claimSlot(minIntervalMs: number, force: boolean): Promise<boolean> {
  return serverServices().sourceSync.claimSlot(minIntervalMs, force);
}

async function storeResult(result: SyncReport[]) {
  await serverServices().sourceSync.storeResult(result);
}

async function releaseSlot() {
  try {
    await serverServices().sourceSync.releaseSlot();
  } catch {
    /* nothing to release */
  }
}

/**
 * Attempt one auto-ingest pass. `minIntervalMs` (default 1 min) is enforced by the
 * compare-and-swap above unless `force` is set, which the manual button uses.
 */
type SyncOptions = {
  minIntervalMs?: number;
  force?: boolean;
};

export function runAutoSync(opts?: SyncOptions) {
  return runSync(opts, false);
}

export function runScheduledAutoSync(minIntervalMs: number) {
  return runSync({ minIntervalMs }, true);
}

async function runSync(
  opts: SyncOptions | undefined,
  scheduled: boolean,
): Promise<{ ran: boolean; reason: string; alert?: string }> {
  const minIntervalMs =
    typeof opts?.minIntervalMs === "number" && opts.minIntervalMs >= 0
      ? opts.minIntervalMs
      : 60_000;
  const force = opts?.force === true;

  if (!serverServices().backend.capabilities.sql)
    return { ran: false, reason: "Auto-sync needs DATABASE_URL (PostgreSQL)" };

  let claimed: boolean;
  try {
    claimed = await claimSlot(minIntervalMs, force);
  } catch (e) {
    console.error("[auto-sync] throttle unavailable", e);
    return { ran: false, reason: "sync_state missing - apply migrations/002_sync_state.sql" };
  }
  if (!claimed) return { ran: false, reason: "Throttled: minimum interval not elapsed" };

  const report = async (progress: WorkProgress) => {
    try {
      await writeProgress(progress);
    } catch (e) {
      console.error("[auto-sync] progress", e);
    }
  };

  try {
    // A cooldown read failure must not block collection; it just means "no cooldown known".
    const cooldown = await readCooldown().catch(() => null);
    const cooling = cooldown && Date.parse(cooldown.until) > Date.now() ? cooldown : null;
    const { fetchAllSources } = await import("./fetch-posts.server");
    const prepareCapture = scheduled ? scheduledDispatchCapture() : undefined;
    const { reports, stopReason, stall, spared } = await fetchAllSources(report, {
      ...(prepareCapture ? { prepareCapture } : {}),
      ...(cooling ? { cooldownUntil: cooling.until } : {}),
      // Forcing the throttle (a manual run) also polls sources the cadence deferred: the
      // operator asked for the whole list, not the due part of it.
      ...(force ? { force: true } : {}),
    });
    await storeResult(reports);
    try {
      // Any provider-level outage that stopped the batch (rate limit, exhausted credits, auth,
      // provider down) gets the backoff treatment: without a cooldown, each cron tick claims a
      // batch and burns its window on the first call. Document-specific failures never stop the
      // batch, so they do not trigger a cooldown either.
      const kind = stopReason ? providerErrorKind(stopReason) : null;
      const reset = stopReason?.match(/^AI budget deferred until (\S+)$/)?.[1];
      if (reset || (kind && PROVIDER_OUTAGE_KINDS.has(kind)))
        await writeCooldown(nextCooldown(cooldown, Date.now(), reset));
      else if (!cooling && cooldown) await clearCooldown();
    } catch (e) {
      console.error("[auto-sync] cooldown", e);
    }
    // The queue is reported as a pseudo-source row, so exclude it from the source count and
    // from the unreachable count. Its failures (rate limits, bad posts) matter, but calling
    // them "sources failed" would misattribute them.
    const sources = reports.filter((r) => r.source !== QUEUE_ROW);
    const queue = reports.find((r) => r.source === QUEUE_ROW);
    const unreachable = sources.filter((r) => r.error).length;
    const parts = [`Collected ${sources.length} sources`];
    if (unreachable)
      parts.push(
        `${unreachable} unreachable${spared ? ` (${spared} at once: a fault here, not counted against them)` : ""}`,
      );
    if (queue?.error) parts.push(queue.error);
    if (queue?.triage) parts.push(queue.triage);
    if (queue?.media) parts.push(queue.media);
    if (queue?.reread) parts.push(queue.reread);
    return { ran: true, reason: parts.join(", "), ...(stall ? { alert: stall } : {}) };
  } catch (e) {
    // Release the slot so a transient failure does not lock out the next tick.
    await releaseSlot();
    const reason = e instanceof Error ? e.message : "Sync failed";
    // A thrown run must not leave the heartbeat on "fetching" until it goes stale.
    await writeProgress({
      phase: "done",
      current: reason,
      index: 0,
      total: 0,
      processed: 0,
      irrelevant: 0,
      merged: 0,
      queued: 0,
      failed: 0,
      remaining: 0,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
    return { ran: false, reason };
  }
}
