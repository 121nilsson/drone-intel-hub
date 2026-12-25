import { NOTHING_DONE, type TaskRunRepo, type TaskRunRow } from "@/shared/contracts/task-run-repo";
import { db } from "@/shared/infra/postgres/db.server";

interface Row {
  task: string;
  trigger: TaskRunRow["trigger"];
  started_at: Date;
  heartbeat_at: Date | null;
  duration_ms: number | null;
  status: TaskRunRow["status"];
  summary: string | null;
  error: string | null;
}

/** PostgreSQL adapter for TaskRunRepo. */
export function createPostgresTaskRunRepo(): TaskRunRepo {
  return {
    async maintain(days, silentMs) {
      // finished_at records when the interruption was detected. Its duration is unknown.
      await db()`
        update task_runs
           set status = 'interrupted', finished_at = now(),
               error = 'No heartbeat or finish recorded before the timeout. End time unknown.'
         where status = 'running' and finished_at is null
           and coalesce(heartbeat_at, started_at) < now() - ${silentMs} * interval '1 millisecond'`;
      await db()`delete from task_runs
        where status <> 'running' and started_at < now() - make_interval(days => ${days})`;
    },

    async heartbeat(id) {
      await db()`update task_runs set heartbeat_at = now()
        where id = ${id} and status = 'running' and finished_at is null`;
    },

    async begin(task, trigger) {
      const [row] = await db()<{ id: string }[]>`
      insert into task_runs (task, trigger) values (${task}, ${trigger}) returning id`;
      return row ? Number(row.id) : undefined;
    },

    async finish(id, outcome) {
      // An actual outcome can supersede an inferred interruption after a storage outage.
      await db()`
      update task_runs
         set finished_at = now(), duration_ms = ${outcome.durationMs}, status = ${outcome.status},
             summary = ${outcome.summary}, error = ${outcome.error}
       where id = ${id} and status in ('running', 'interrupted')`;
    },

    async productive() {
      const rows = await db()<
        { task: string; first_at: Date; last_ok_at: Date | null; last_off_at: Date | null }[]
      >`
        select task, min(started_at) as first_at,
               max(started_at) filter (
                 where status = 'ok'
                    or (status = 'alert' and not starts_with(coalesce(summary, ''), ${NOTHING_DONE}))
               ) as last_ok_at,
               max(started_at) filter (where status = 'skipped' and summary ~ '\\moff$')
                 as last_off_at
          from task_runs group by task`;
      return rows.map((r) => ({
        task: r.task,
        firstAt: r.first_at,
        ...(r.last_ok_at ? { lastOkAt: r.last_ok_at } : {}),
        ...(r.last_off_at ? { lastOffAt: r.last_off_at } : {}),
      }));
    },

    async recent() {
      const rows = await db()<Row[]>`
        select task, trigger, started_at, heartbeat_at, duration_ms, status, summary, error from (
          select *, row_number() over (partition by task order by started_at desc) as n,
                    row_number() over (partition by task, status = 'skipped' order by started_at desc) as w
            from task_runs) r
         where n <= 20 or (w <= 20 and status <> 'skipped')
         order by started_at desc`;
      return rows.map((r) => ({
        task: r.task,
        trigger: r.trigger,
        startedAt: r.started_at,
        ...(r.heartbeat_at ? { heartbeatAt: r.heartbeat_at } : {}),
        durationMs: r.duration_ms,
        status: r.status,
        summary: r.summary,
        error: r.error,
      }));
    },
  };
}
