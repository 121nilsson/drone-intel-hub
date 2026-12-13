import type { BackupRun, BackupRunStatus } from "@/entities/ops/backup";
import type { OpsRepo } from "@/shared/contracts/ops-repo";
import { db } from "@/shared/infra/postgres/db.server";

interface BackupRow {
  id: string;
  trigger: string;
  started_at: Date;
  finished_at: Date | null;
  status: string;
  dump_file: string | null;
  dump_bytes: number | null;
  media_files: number | null;
  media_bytes: number | null;
  tables_live: number | null;
  rows_live: number | null;
  tables_restored: number | null;
  rows_restored: number | null;
  kept: number | null;
  detail: string | null;
  error: string | null;
}

const STATUSES: ReadonlySet<string> = new Set(["running", "ok", "unverified", "failed"]);

/** The service writes the status as text; anything it should not have written reads as failed. */
const status = (s: string): BackupRunStatus =>
  STATUSES.has(s) ? (s as BackupRunStatus) : "failed";

type Counts = Pick<
  BackupRun,
  | "dumpBytes"
  | "mediaFiles"
  | "mediaBytes"
  | "tablesLive"
  | "rowsLive"
  | "tablesRestored"
  | "rowsRestored"
  | "kept"
>;

const opt = (k: keyof Counts, n: number | null): Counts => (n === null ? {} : { [k]: Number(n) });

function toRun(r: BackupRow): BackupRun {
  return {
    id: r.id,
    trigger: r.trigger,
    startedAt: r.started_at.toISOString(),
    ...(r.finished_at ? { finishedAt: r.finished_at.toISOString() } : {}),
    status: status(r.status),
    ...(r.dump_file ? { dumpFile: r.dump_file } : {}),
    ...opt("dumpBytes", r.dump_bytes),
    ...opt("mediaFiles", r.media_files),
    ...opt("mediaBytes", r.media_bytes),
    ...opt("tablesLive", r.tables_live),
    ...opt("rowsLive", r.rows_live),
    ...opt("tablesRestored", r.tables_restored),
    ...opt("rowsRestored", r.rows_restored),
    ...opt("kept", r.kept),
    ...(r.detail ? { detail: r.detail } : {}),
    ...(r.error ? { error: r.error } : {}),
  };
}

/** PostgreSQL adapter for OpsRepo. */
export function createPostgresOpsRepo(): OpsRepo {
  return {
    async ping() {
      await db()`select 1`;
    },

    async backupRuns(limit) {
      // Bigints come back as strings from the driver; a dump's size fits a double exactly.
      const rows = await db()<BackupRow[]>`
        select id::text as id, trigger, started_at, finished_at, status, dump_file,
               dump_bytes::float8 as dump_bytes, media_files, media_bytes::float8 as media_bytes,
               tables_live, rows_live::float8 as rows_live, tables_restored,
               rows_restored::float8 as rows_restored, kept, detail, error
          from backup_runs
         order by started_at desc
         limit ${limit}`;
      return rows.map(toRun);
    },
  };
}
