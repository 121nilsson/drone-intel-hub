import { budgetSummary } from "../ai-budget.server";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { WITHDRAWAL_OF, type AutonomyEventKind } from "@/shared/contracts/verification";
import {
  ALERTS_FROM,
  notableAlerts,
  notableItems,
  recordKinds,
  type CeilingUse,
  type JobHealth,
  type NotableInput,
  type NotableItem,
  type PausedLoop,
  type UnreadSource,
} from "@/entities/ops/notable";
import { cronPeriodMs } from "@/shared/contracts/catch-up";
import { readCeilings } from "@/shared/infra/autonomy/cost-report.server";
import { loopCap, ownEvents } from "@/shared/infra/autonomy/loop-cap";
import { storedSwitch } from "@/shared/infra/autonomy/stored-switches.server";
import {
  autonomySwitchEnabled,
  isButtonSwitch,
  type AutonomySwitchName,
} from "@/shared/infra/autonomy/switches.server";
import { heartbeatUrl } from "@/shared/infra/ops/env.server";
import { notifyEnv } from "./env.server";
import { BREAKER_CATEGORIES } from "@/shared/infra/identity/invariants.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { isRunning } from "@/shared/infra/task-run-status.server";
import { parseSyncCooldown } from "@/shared/infra/sync-state-read.server";
import { rereadHoldInForce } from "@/shared/infra/evaluation/reread-hold.server";
import { isSpent } from "@/shared/infra/loop-budget.server";

/**
 * Reads what `entities/ops/notable.ts` needs from the stores. Each reader fails on its own: a store
 * that cannot be read leaves its alerts out and is named in `unread`, so the notifier does not take
 * them for cleared. It never hides the others and never raises an alert of its own.
 */

const RECORD_READ = 500;
/** Enough backup runs to find the newest dump that restored, a fortnight of nightly runs back. */
const BACKUP_RUNS_READ = 30;
const CAP_EVENTS_READ = 2000;

export const WITHDRAWAL_TABLE: Readonly<Record<string, string | undefined>> = WITHDRAWAL_OF;

/** Jobs that record no run when unset, so an old run is not read as a late one. */
const jobConfigured = (name: string) =>
  name === "ops:heartbeat"
    ? !!heartbeatUrl()
    : name === "ops:notify"
      ? !!notifyEnv().webhookUrl
      : true;

/** A loop its reversal rate has paused says so in its own words; the pause is its own alert. */
const PAUSED = /\bpaused\b/i;

/** Exported for its test. */
export async function readJobs(): Promise<JobHealth[]> {
  const { taskRuns } = serverServices();
  const [rows, outputs, on] = await Promise.all([
    taskRuns.recent(),
    taskRuns.productive(),
    Promise.all(
      SCHEDULED_TASKS.map(async (t) => {
        const name = t.switch as AutonomySwitchName | undefined;
        if (!name) return { on: true };
        return isButtonSwitch(name) ? storedSwitch(name) : { on: autonomySwitchEnabled(name) };
      }),
    ),
  ]);
  const switched = new Map(SCHEDULED_TASKS.map((t, i) => [t.name, on[i]!]));
  return SCHEDULED_TASKS.filter((t) => jobConfigured(t.name)).map((task) => {
    const runs = rows
      .filter((r) => r.task === task.name)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    let failedStreak = 0;
    for (const r of runs) {
      if (r.status === "skipped" || r.status === "running") continue;
      if (r.status !== "failed") break;
      failedStreak++;
    }
    const failed = runs.find((r) => r.status === "failed");
    const output = outputs.find((o) => o.task === task.name);
    const setting: { on: boolean; changedAt?: string } = switched.get(task.name)!;
    // A loop switched on today has not been idle for the month it was off, whether by its button or by
    // the environment, which shows only as runs that said "off".
    const onSince = [output?.lastOffAt?.toISOString() ?? "", setting.changedAt ?? ""]
      .sort()
      .at(-1)!;
    const since = [output?.firstAt.toISOString() ?? "", onSince].sort().at(-1)!;
    const said = runs.find((r) => r.status !== "running" && r.status !== "interrupted")?.summary;
    return {
      name: task.name,
      label: task.label,
      periodMs: cronPeriodMs(task.cron),
      // One that is still going is not late, however long it takes (task-run-status.server.ts).
      ...(runs[0] && !isRunning(runs[0], Date.now())
        ? { lastStartedAt: runs[0].startedAt.toISOString() }
        : {}),
      failedStreak,
      ...(failed ? { lastFailedAt: failed.startedAt.toISOString() } : {}),
      ...(failed?.error ? { lastError: failed.error } : {}),
      ...(output && setting.on && !PAUSED.test(said ?? "")
        ? {
            output: {
              firstAt: since,
              ...(output.lastOkAt && output.lastOkAt.toISOString() > onSince
                ? { lastOkAt: output.lastOkAt.toISOString() }
                : {}),
              ...(said ? { lastSaid: said } : {}),
            },
          }
        : {}),
    };
  });
}

/**
 * The source sync's own finding that collection has stopped, from its newest run that ran.
 * Exported for its test.
 */
export function stallFrom(
  rows: readonly { task: string; startedAt: Date; status: string; summary?: string | null }[],
): NotableInput["collectionStall"] {
  const runs = rows
    .filter((r) => r.task === "sources:sync" && r.status !== "skipped" && r.status !== "running")
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  if (runs[0]?.status !== "alert") return undefined;
  let first = runs[0];
  for (const r of runs) {
    if (r.status !== "alert") break;
    first = r;
  }
  return {
    since: first.startedAt.toISOString(),
    // The task summary is the stall sentence, then the run's usual line.
    summary: (runs[0].summary ?? "Collection stalled").split(". Collected ")[0]! + ".",
  };
}

async function readPaused(now: Date): Promise<PausedLoop[]> {
  const out: PausedLoop[] = [];
  for (const c of BREAKER_CATEGORIES) {
    const withdrawals = Object.entries(WITHDRAWAL_OF)
      .filter(([, of]) => of === c.applied)
      .map(([w]) => w);
    const events = await serverServices().ledger.byActions(
      [c.applied, ...withdrawals] as AutonomyEventKind[],
      CAP_EVENTS_READ,
    );
    const cap = loopCap(ownEvents(c.loop, events), now, { max: c.max });
    if (cap.cap === 0) out.push({ category: c.name, reason: cap.reason });
  }
  return out;
}

async function readTokenCeilings(): Promise<CeilingUse[]> {
  const sql = serverServices().backend.capabilities.sql;
  const out: CeilingUse[] = [];
  for (const c of await readCeilings(sql)) {
    // The Operations page shows the reason in place of the numbers; without a database there are none.
    if (sql && c.id === "output" && "unavailable" in c) throw new Error(c.unavailable);
    if (!c.output) continue;
    const { used, ceiling, kind, resets } = c.output;
    // The last call is refused some thousand tokens short of the ceiling, never exactly at it.
    out.push({
      name: c.name,
      used: isSpent(c.output) ? Math.max(used, ceiling) : used,
      ceiling,
      unit: kind === "share" ? "weighted output tokens" : "output tokens",
      ...(resets ? { resets } : {}),
    });
  }
  return out;
}

export async function readNotableInput(now: Date): Promise<NotableInput> {
  const services = serverServices();
  const unread: UnreadSource[] = [];
  async function tolerate<T>(
    what: string,
    alerts: readonly string[],
    read: () => Promise<T>,
    empty: T,
  ): Promise<T> {
    try {
      return await read();
    } catch (e) {
      console.error(`[notify] could not read ${what}`, e);
      unread.push({ what, alerts });
      return empty;
    }
  }
  const [events, jobs, paused, ceilings, cooldown, backups, budgets, rereadHold, stall] =
    await Promise.all([
      tolerate(
        "the ledger's decisions",
        [],
        () =>
          services.ledger.byActions(
            recordKinds(WITHDRAWAL_TABLE) as AutonomyEventKind[],
            RECORD_READ,
          ),
        [],
      ),
      tolerate("the job log", ALERTS_FROM.jobs, readJobs, []),
      tolerate("the loop caps", ALERTS_FROM.paused, () => readPaused(now), []),
      tolerate("the ceilings", ALERTS_FROM.ceilings, readTokenCeilings, []),
      tolerate(
        "the sync cooldown",
        ALERTS_FROM.providerOutage,
        async () => parseSyncCooldown(await services.sourceSync.readCooldown()),
        null,
      ),
      tolerate(
        "the backup runs",
        ALERTS_FROM.backups,
        () => services.ops.backupRuns(BACKUP_RUNS_READ),
        null,
      ),
      tolerate("the provider budgets", ALERTS_FROM.budgets, budgetSummary, []),
      tolerate(
        "the archive re-read hold",
        ALERTS_FROM.rereadHold,
        () => rereadHoldInForce(now),
        undefined,
      ),
      tolerate(
        "the source sync runs",
        ALERTS_FROM.collectionStall,
        async () => stallFrom(await services.taskRuns.recent()),
        undefined,
      ),
    ]);
  return {
    budgets,
    now,
    events,
    jobs,
    paused,
    ceilings,
    ...(cooldown ? { providerOutage: cooldown } : {}),
    ...(backups ? { backups } : {}),
    ...(rereadHold ? { rereadHold } : {}),
    ...(stall ? { collectionStall: stall } : {}),
    ...(unread.length ? { unread } : {}),
  };
}

export async function readNotable(now = new Date(), limit = 100): Promise<NotableItem[]> {
  return notableItems(await readNotableInput(now), WITHDRAWAL_TABLE, limit);
}

export async function readAlerts(now = new Date()): Promise<NotableItem[]> {
  return notableAlerts(await readNotableInput(now));
}
