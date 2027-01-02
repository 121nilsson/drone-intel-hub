import { useState } from "react";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { runState, type BackupRun, type BackupRunState } from "@/entities/ops/backup";
import type { OpsStatus } from "@/shared/contracts/ops-report";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { bytes, dateTime } from "@/shared/ui/format";
import { Panel, Tag } from "@/shared/ui/primitives";
import { Explain } from "@/shared/ui/explain";
import { Figures, Stat } from "@/shared/ui/stat";
import { NotifyLine } from "./notify-line";
import { useOpsStatus } from "./use-operations-status";

/**
 * Whether a broken disk or a wrong `docker compose down -v` would cost more than a day, and whether
 * the server is up. The backup service writes the runs; this page only reads them.
 */

const mono = "font-mono text-xs tabular-nums";

const STATE_TONE: Record<BackupRunState, "success" | "warning" | "danger" | "muted"> = {
  ok: "success",
  running: "muted",
  unverified: "warning",
  failed: "danger",
  interrupted: "danger",
};

const STATE_LABEL: Record<BackupRunState, string> = {
  ok: "restored",
  running: "running",
  unverified: "did not restore",
  failed: "failed",
  interrupted: "interrupted",
};

const ago = (iso: string, now: number) => {
  const h = (now - Date.parse(iso)) / 3_600_000;
  if (h < 1) return `${Math.max(0, Math.round(h * 60))} min ago`;
  return h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
};

const uptime = (s: number) =>
  s < 3600
    ? `${Math.round(s / 60)} min`
    : s < 172_800
      ? `${Math.round(s / 3600)} h`
      : `${Math.round(s / 86_400)} days`;

const count = (n: number | undefined) => (n === undefined ? "—" : n.toLocaleString("en-US"));

/** What a run said: its error, and the rest beside it, such as images it could not copy. */
const said = (r: BackupRun) => (
  <>
    {r.error && <span className="block text-destructive">{r.error}</span>}
    {r.detail && <span className="block text-muted-foreground">{r.detail}</span>}
  </>
);

function columns(now: Date): readonly Column<BackupRun>[] {
  return [
    {
      id: "started",
      header: "Started (UTC)",
      className: `${mono} whitespace-nowrap`,
      cell: (r) => dateTime(r.startedAt),
      cardCell: (r) => <span className={mono}>{dateTime(r.startedAt)}</span>,
    },
    { id: "trigger", header: "By", className: mono, cell: (r) => r.trigger },
    {
      id: "state",
      header: "Result",
      inCard: "aside",
      cell: (r) => {
        const s = runState(r, now);
        return <Tag tone={STATE_TONE[s]}>{STATE_LABEL[s]}</Tag>;
      },
    },
    {
      id: "size",
      header: "Dump",
      align: "right",
      className: mono,
      cell: (r) => (r.dumpBytes === undefined ? "—" : bytes(r.dumpBytes)),
    },
    {
      id: "check",
      header: "Restore check",
      className: "text-xs",
      inCard: "line",
      cell: (r) =>
        r.error || r.detail ? said(r) : <span className="text-muted-foreground">—</span>,
      cardCell: (r) => (r.error || r.detail ? <div className="text-xs">{said(r)}</div> : null),
    },
  ];
}

function HealthLine({ status }: { status: OpsStatus }) {
  const h = status.health;
  return (
    <p className="text-sm">
      {h.ok ? (
        <>
          The server answers
          {h.db === "ok"
            ? " and so does its database."
            : " (no database is configured, so there is nothing to back up)."}
        </>
      ) : (
        <span className="text-destructive">
          The database does not answer: {h.error ?? "unknown error"}.
        </span>
      )}{" "}
      <span className="text-muted-foreground">
        Up {uptime(h.uptimeS)}.{" "}
        {status.heartbeatConfigured
          ? "A heartbeat is sent to the outside watcher (HEARTBEAT_URL) every 10 minutes; see the Heartbeat job."
          : "No outside watcher is set (HEARTBEAT_URL), so nothing outside this machine notices when it is down."}
      </span>
    </p>
  );
}

function Runs({ runs, now }: { runs: BackupRun[]; now: Date }) {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      as="div"
      className="mt-4"
      title="Backup runs"
      count={runs.length}
      meta={`newest ${dateTime(runs[0]!.startedAt)} UTC`}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <DataTable
        bare
        tableFrom="3xl"
        label="Backup runs"
        columns={columns(now)}
        rows={runs}
        rowKey={(r) => r.id}
      />
    </DisclosureRow>
  );
}

export function BackupPanel({ id }: { id?: string }) {
  const { data: status, error } = useOpsStatus();

  const now = new Date();
  const s = status?.backups.standing;
  const tone = !s
    ? ""
    : s.state === "ok" || s.state === "running"
      ? ""
      : s.state === "none"
        ? "text-muted-foreground"
        : "text-destructive";

  return (
    <Panel id={id} title="Backups, health and alerts">
      <div className="mb-2">
        <NotifyLine />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {status && s && (
        <>
          <HealthLine status={status} />
          <p className={`mt-2 text-sm ${tone}`}>{s.sentence}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            If the nightly run stops, the dumps already made stay where they are and nothing newer
            is saved. After 36 hours without one, an alert goes to the feed, and to the webhook when
            one is set.
          </p>
          {status.backups.unavailable && (
            <p className="mt-2 text-sm text-destructive">
              The backup runs could not be read: {status.backups.unavailable}
            </p>
          )}
          {status.backups.runs.length > 0 && (
            <>
              <Figures cols={4} className="mt-4">
                <Stat
                  flat
                  label="Newest dump"
                  value={s.lastDump ? ago(s.lastDump.startedAt, now.getTime()) : "none"}
                  hint={
                    s.lastDump?.dumpBytes !== undefined
                      ? `${bytes(s.lastDump.dumpBytes)} · ${s.lastDump.dumpFile ?? ""}`
                      : undefined
                  }
                />
                <Stat
                  flat
                  label="Newest that restored"
                  value={s.lastVerified ? ago(s.lastVerified.startedAt, now.getTime()) : "none"}
                  hint={
                    s.lastVerified
                      ? `${count(s.lastVerified.tablesRestored)} tables, ${count(s.lastVerified.rowsRestored)} rows`
                      : "no dump has passed the restore check"
                  }
                />
                <Stat
                  flat
                  label="Dumps kept"
                  value={count(s.lastFinished?.kept)}
                  hint="in BACKUP_HOST_DIR (default ./backups beside docker-compose.yml)"
                />
                <Stat
                  flat
                  label="Images mirrored"
                  value={count(s.lastFinished?.mediaFiles)}
                  hint={
                    s.lastFinished?.mediaBytes !== undefined
                      ? `${bytes(s.lastFinished.mediaBytes)} in the media folder of the backups`
                      : "the last run did not count them; see what it said below"
                  }
                />
              </Figures>
              <Runs runs={status.backups.runs} now={now} />
            </>
          )}
        </>
      )}
      <div className="mt-4">
        <Explain>
          <p>
            The backup service (in docker-compose.yml) dumps the database with pg_dump every night
            at BACKUP_AT (UTC, default 03:40), and at once when it starts after that time was
            missed, for example because the machine was asleep. The dumps go to ./backups beside
            docker-compose.yml, outside every Docker volume, so `docker compose down -v` or a broken
            volume does not take them along. It keeps the newest BACKUP_KEEP dumps (default 14), and
            always the newest one that restored.
          </p>
          <p>
            Restore check: each dump is restored into a scratch database and compared with the live
            one. It passes when every table is there and every table that held rows still does. A
            dump that fails the check is kept but never counted as proof.
          </p>
          <p>
            Images: the media folder in the backups mirrors the stored images. Files are named by
            their content and never change, so the mirror copies only new files and drops the ones
            the app deleted.
          </p>
          <p>
            Alerts (feed and webhook): a failed or interrupted run, a dump that did not restore, and
            no dump for 36 hours.
          </p>
          <p>
            Health: Docker asks /health every 30 seconds. A server that gives no answer three times
            in a row (and is older than five minutes) is killed and started again by Docker. A
            server that answers but cannot reach its database is reported unhealthy and left
            running. With HEARTBEAT_URL set, the Heartbeat job pings an outside watcher every 10
            minutes while all is well; the watcher alerts when the pings stop.
          </p>
          <p>
            Restore by hand: `docker compose stop app`, then `docker compose run --rm backup restore
            FILE` with a file from ./backups, then `docker compose start app`. `docker compose run
            --rm backup now` makes a backup at once; `list` shows what is kept.
          </p>
        </Explain>
      </div>
    </Panel>
  );
}
