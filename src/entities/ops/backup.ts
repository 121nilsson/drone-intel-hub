/**
 * Whether the backups can be trusted, from the rows the backup service writes to `backup_runs`
 * (scripts/backup/backup.sh). Pure: the infra layer reads the rows and hands them over.
 *
 * A run is `ok` only when its dump was restored into a scratch database and every table that
 * held rows still did. `unverified` means a dump exists that did not pass that check, so it is
 * counted as a dump for "is there a recent copy" but never as proof that the copy restores.
 */

export type BackupRunStatus = "running" | "ok" | "unverified" | "failed";

export interface BackupRun {
  id: string;
  trigger: string;
  startedAt: string;
  finishedAt?: string;
  status: BackupRunStatus;
  dumpFile?: string;
  dumpBytes?: number;
  mediaFiles?: number;
  mediaBytes?: number;
  tablesLive?: number;
  rowsLive?: number;
  tablesRestored?: number;
  rowsRestored?: number;
  /** Dumps in the folder after the run's pruning. */
  kept?: number;
  detail?: string;
  error?: string;
}

/** No dump this long means the nightly run was missed at least once. */
export const BACKUP_OVERDUE_MS = 36 * 3_600_000;
/** A run still `running` after this long was killed (the service stopped, the machine went off). */
export const BACKUP_RUN_STALE_MS = 6 * 3_600_000;

export type BackupRunState = BackupRunStatus | "interrupted";

export function runState(run: BackupRun, now: Date): BackupRunState {
  if (run.status !== "running") return run.status;
  const age = now.getTime() - Date.parse(run.startedAt);
  return age > BACKUP_RUN_STALE_MS ? "interrupted" : "running";
}

export type BackupState = "none" | "ok" | "running" | "unverified" | "overdue" | "failed";

export interface BackupStanding {
  state: BackupState;
  /** One sentence for the Operations page. */
  sentence: string;
  /** The newest run that left a dump, restored or not. */
  lastDump?: BackupRun;
  /** The newest run whose dump passed the restore check. */
  lastVerified?: BackupRun;
  /** The newest run that has ended (interrupted ones included). */
  lastFinished?: BackupRun;
  /** A dump is older than BACKUP_OVERDUE_MS, or none exists. */
  overdue: boolean;
}

const newestFirst = (runs: readonly BackupRun[]) =>
  [...runs].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));

const hours = (ms: number) => {
  if (ms < 3_600_000) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  const h = Math.round(ms / 3_600_000);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
};

/** The worst thing that is true of the backups right now, and the runs it rests on. */
export function backupStanding(runs: readonly BackupRun[], now: Date): BackupStanding {
  if (runs.length === 0) {
    return {
      state: "none",
      overdue: false,
      sentence:
        "No backup has run yet. The backup service in docker-compose.yml records each run here.",
    };
  }
  const sorted = newestFirst(runs);
  const lastDump = sorted.find((r) => r.status === "ok" || r.status === "unverified");
  const lastVerified = sorted.find((r) => r.status === "ok");
  const lastFinished = sorted.find((r) => runState(r, now) !== "running");
  const running = sorted.some((r) => runState(r, now) === "running");
  const dumpAge = lastDump ? now.getTime() - Date.parse(lastDump.startedAt) : Infinity;
  const overdue = dumpAge > BACKUP_OVERDUE_MS;
  const base = {
    ...(lastDump ? { lastDump } : {}),
    ...(lastVerified ? { lastVerified } : {}),
    ...(lastFinished ? { lastFinished } : {}),
    overdue,
  };
  const finishedState = lastFinished ? runState(lastFinished, now) : undefined;

  if (finishedState === "failed" || finishedState === "interrupted") {
    const what =
      finishedState === "failed"
        ? `The last backup failed${lastFinished?.error ? `: ${lastFinished.error}` : "."}`
        : "The last backup stopped before it finished.";
    return {
      ...base,
      state: "failed",
      sentence: `${what} ${lastDump ? `The newest dump is ${hours(dumpAge)} old.` : "There is no dump."}`,
    };
  }
  if (finishedState === "unverified") {
    return {
      ...base,
      state: "unverified",
      sentence: `The newest dump did not pass its restore check${lastFinished?.error ? ` (${lastFinished.error})` : ""}. ${
        lastVerified
          ? `The newest dump that restored is ${hours(now.getTime() - Date.parse(lastVerified.startedAt))} old and is kept.`
          : "No dump has passed the restore check yet."
      }`,
    };
  }
  if (overdue) {
    return {
      ...base,
      state: running ? "running" : "overdue",
      sentence: lastDump
        ? `The newest dump is ${hours(dumpAge)} old; one is expected every night.`
        : "No dump has been made yet.",
    };
  }
  if (!lastFinished && running) {
    return { ...base, state: "running", sentence: "The first backup is running." };
  }
  return {
    ...base,
    state: "ok",
    sentence: `The newest dump is ${hours(dumpAge)} old and was restored into a scratch database to prove it restores.`,
  };
}
