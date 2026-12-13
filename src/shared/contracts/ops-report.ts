import type { BackupRun, BackupStanding } from "@/entities/ops/backup";

/** What /health answers. `db` is `none` when the app runs without a database. */
export interface HealthReport {
  ok: boolean;
  db: "ok" | "down" | "none";
  uptimeS: number;
  error?: string;
}

/** The Operations page's "Backups and health" panel. Read-only; no address is ever included. */
export interface OpsStatus {
  health: HealthReport;
  backups: {
    runs: BackupRun[];
    standing: BackupStanding;
    /** Set when the runs could not be read. */
    unavailable?: string;
  };
  /** Whether HEARTBEAT_URL is set; the address may carry a secret and is never shown. */
  heartbeatConfigured: boolean;
}
