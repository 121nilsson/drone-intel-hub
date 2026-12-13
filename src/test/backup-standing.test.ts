import { describe, expect, it } from "vitest";
import {
  BACKUP_OVERDUE_MS,
  BACKUP_RUN_STALE_MS,
  backupStanding,
  runState,
  type BackupRun,
} from "@/entities/ops/backup";
import { backupAlerts, notableAlerts } from "@/entities/ops/notable";

const NOW = new Date("2026-12-13T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

let n = 0;
const run = (
  h: number,
  status: BackupRun["status"],
  extra: Partial<BackupRun> = {},
): BackupRun => ({
  id: String(++n),
  trigger: "schedule",
  startedAt: hoursAgo(h),
  ...(status === "running" ? {} : { finishedAt: hoursAgo(h - 0.1) }),
  status,
  ...(status === "ok" || status === "unverified"
    ? { dumpFile: `droneint-${n}.dump`, dumpBytes: 1000 }
    : {}),
  ...extra,
});

const keys = (runs: BackupRun[]) => backupAlerts(runs, NOW).map((a) => a.key);

describe("backup standing", () => {
  it("says no backup has run and raises nothing when the service never wrote a row", () => {
    const s = backupStanding([], NOW);
    expect(s.state).toBe("none");
    expect(keys([])).toEqual([]);
  });

  it("is ok with a dump that restored last night, and raises nothing", () => {
    const runs = [run(8, "ok"), run(32, "ok")];
    const s = backupStanding(runs, NOW);
    expect(s.state).toBe("ok");
    expect(s.lastVerified?.id).toBe(runs[0]!.id);
    expect(keys(runs)).toEqual([]);
  });

  it("reports a failed last run with its error, and names how old the newest dump is", () => {
    const runs = [run(2, "failed", { error: "pg_dump failed: disk full" }), run(26, "ok")];
    const s = backupStanding(runs, NOW);
    expect(s.state).toBe("failed");
    expect(s.sentence).toContain("disk full");
    expect(s.sentence).toContain("26 h old");
    expect(keys(runs)).toEqual(["alert:backup-failed"]);
  });

  it("does not count a dump that failed its restore check as proof, and keeps the last that did", () => {
    const runs = [
      run(3, "unverified", { error: "tables differ: drones empty (had 900); " }),
      run(27, "ok"),
    ];
    const s = backupStanding(runs, NOW);
    expect(s.state).toBe("unverified");
    expect(s.lastDump?.id).toBe(runs[0]!.id);
    expect(s.lastVerified?.id).toBe(runs[1]!.id);
    expect(s.overdue).toBe(false);
    expect(keys(runs)).toEqual(["alert:backup-unverified"]);
  });

  it("is overdue when the newest dump is older than 36 hours, even if that run was fine", () => {
    const runs = [run(40, "ok")];
    expect(backupStanding(runs, NOW).state).toBe("overdue");
    expect(keys(runs)).toEqual(["alert:backup-overdue"]);
    // The alert's time is when the dump became overdue, so it is stable from run to run.
    expect(backupAlerts(runs, NOW)[0]!.at).toBe(
      new Date(Date.parse(runs[0]!.startedAt) + BACKUP_OVERDUE_MS).toISOString(),
    );
  });

  it("raises both the failure and the overdue dump when failures have gone on for days", () => {
    const runs = [run(1, "failed"), run(25, "failed"), run(60, "ok")];
    expect(keys(runs).sort()).toEqual(["alert:backup-failed", "alert:backup-overdue"]);
  });

  it("reads a run left running for hours as interrupted, and a fresh one as still running", () => {
    expect(runState(run(BACKUP_RUN_STALE_MS / 3_600_000 + 1, "running"), NOW)).toBe("interrupted");
    expect(runState(run(0.2, "running"), NOW)).toBe("running");
    const stuck = [run(7, "running"), run(30, "ok")];
    expect(backupStanding(stuck, NOW).state).toBe("failed");
    expect(keys(stuck)).toEqual(["alert:backup-failed"]);
  });

  it("is not an alarm while the night's run is still under way", () => {
    const runs = [run(0.1, "running"), run(24, "ok")];
    expect(backupStanding(runs, NOW).state).toBe("ok");
    expect(keys(runs)).toEqual([]);
  });

  it("reaches the notifier through notableAlerts, linked to the panel", () => {
    const alerts = notableAlerts({
      now: NOW,
      events: [],
      jobs: [],
      paused: [],
      ceilings: [],
      backups: [run(2, "failed")],
    });
    expect(alerts.map((a) => [a.key, a.link])).toContainEqual([
      "alert:backup-failed",
      "/operations#backups",
    ]);
    expect(notableAlerts({ now: NOW, events: [], jobs: [], paused: [], ceilings: [] })).toEqual([]);
  });
});
