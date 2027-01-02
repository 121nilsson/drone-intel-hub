import type {
  PictureFilter,
  PictureHistoryRepo,
  ServiceRun,
} from "@/shared/contracts/picture-history-repo";
import { db } from "@/shared/infra/postgres/db.server";

const RUNS_KEPT_DAYS = 90;
const ACTIONS: Record<PictureFilter, string> = {
  people: "people_filter_set_aside",
  junk: "junk_filter_set_aside",
  kind: "picture_kind_set_aside",
};

/** PostgreSQL adapter for PictureHistoryRepo (migrations/061 and the ledger). */
export function createPostgresPictureHistoryRepo(): PictureHistoryRepo {
  return {
    async saveServiceRun(r) {
      await db()`
        insert into image_service_runs
          (run, at, task, device, pictures, failed, model_median_ms, model_p95_ms,
           answer_median_ms, answer_p95_ms, wall_ms, failure)
        values (${r.run}, ${r.at}, ${r.task}, ${r.device}, ${r.pictures}, ${r.failed},
                ${r.modelMedianMs}, ${r.modelP95Ms}, ${r.answerMedianMs}, ${r.answerP95Ms},
                ${r.wallMs}, ${r.failure})
        on conflict (run) do nothing`;
      await db()`delete from image_service_runs
                  where at < now() - make_interval(days => ${RUNS_KEPT_DAYS})`;
    },

    async serviceRuns(limit) {
      const rows = await db()<(Omit<ServiceRun, "at"> & { at: Date })[]>`
        select run, at, task, device, pictures, failed, model_median_ms as "modelMedianMs",
               model_p95_ms as "modelP95Ms", answer_median_ms as "answerMedianMs",
               answer_p95_ms as "answerP95Ms", wall_ms as "wallMs", failure
          from image_service_runs order by at desc limit ${limit}`;
      return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
    },

    async setAsidePerDay(since) {
      // The kind check's row holds the pages of each picture, the other two a list of pictures.
      const rows = await db()<{ action: string; day: string; pictures: string }[]>`
        select action, to_char(at at time zone 'UTC', 'YYYY-MM-DD') as day,
               sum(case jsonb_typeof(after->'pictures')
                     when 'array' then jsonb_array_length(after->'pictures')
                     when 'object' then (select count(*) from jsonb_object_keys(after->'pictures'))
                     else 0 end) as pictures
          from autonomy_events
         where action = any(${Object.values(ACTIONS)})
           and at >= (${since}::text || 'T00:00:00Z')::timestamptz
         group by 1, 2 order by 2`;
      return rows.flatMap((r) => {
        const filter = (Object.keys(ACTIONS) as PictureFilter[]).find(
          (f) => ACTIONS[f] === r.action,
        );
        return filter ? [{ filter, day: r.day, pictures: Number(r.pictures) }] : [];
      });
    },
  };
}
