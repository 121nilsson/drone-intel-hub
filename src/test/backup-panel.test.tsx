// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { backupStanding, type BackupRun } from "@/entities/ops/backup";
import { BackupPanel } from "@/features/autonomy/backup-panel";

let runs: BackupRun[];
vi.mock("@/features/autonomy/notify-line", () => ({ NotifyLine: () => null }));
vi.mock("@/features/autonomy/use-operations-status", () => ({
  useOpsStatus: () => ({
    data: {
      health: { ok: true, db: "ok", uptimeS: 60 },
      backups: { runs, standing: backupStanding(runs, new Date()) },
    },
  }),
}));

afterEach(cleanup);

describe("the backup runs on the Operations page", () => {
  it("show what failed and what the run said of the images, and no count it did not make", () => {
    const at = new Date(Date.now() - 3_600_000).toISOString();
    runs = [
      {
        id: "1",
        trigger: "schedule",
        startedAt: at,
        finishedAt: at,
        status: "failed",
        error: "pg_dump failed: No space left on device",
        detail: "images: 4 could not be copied (tried again in the next run)",
      },
    ];
    render(<BackupPanel />);
    expect(screen.getByText(/the last run did not count them/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Backup runs"));
    expect(screen.getAllByText("pg_dump failed: No space left on device").length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText(/^images: 4 could not be copied/).length).toBeGreaterThan(0);
  });
});
