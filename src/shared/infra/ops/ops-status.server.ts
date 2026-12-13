import { backupStanding, type BackupRun } from "@/entities/ops/backup";
import type { OpsStatus } from "@/shared/contracts/ops-report";
import { serverServices } from "@/shared/infra/server-services.server";
import { heartbeatUrl } from "./env.server";
import { health } from "./health.server";

/** The runs the panel lists: a fortnight of nightly runs plus a few manual ones. */
const RUNS_SHOWN = 20;

export async function opsStatus(now = new Date()): Promise<OpsStatus> {
  const report = await health();
  let runs: BackupRun[] = [];
  let unavailable: string | undefined;
  try {
    runs = await serverServices().ops.backupRuns(RUNS_SHOWN);
  } catch (e) {
    unavailable = (e as Error)?.message ?? String(e);
  }
  return {
    health: report,
    backups: {
      runs,
      standing: backupStanding(runs, now),
      ...(unavailable ? { unavailable } : {}),
    },
    heartbeatConfigured: !!heartbeatUrl(),
  };
}
