import type { BackupRun } from "@/entities/ops/backup";

/**
 * Port for what the operations checks read from the database: whether it answers, and the runs
 * the backup service recorded (`backup_runs`, written by scripts/backup/backup.sh, never by the
 * app). Methods throw on a storage failure.
 */
export interface OpsRepo {
  /** Resolves when the database answers a trivial query. */
  ping(): Promise<void>;
  /** The newest `limit` backup runs, newest first. */
  backupRuns(limit: number): Promise<BackupRun[]>;
}
