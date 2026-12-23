import type { WeekPoint } from "@/entities/ops/ai-performance";
import type { TrafficRow, PerformanceHistory } from "@/shared/contracts/ai-performance";
import { db } from "./db.server";

/** One rollup per model for percentiles and daily slices for stacks. Never average percentiles. */
export async function dashboardHistory(
  start: Date,
  until: Date,
  weeks: Record<string, string>,
): Promise<PerformanceHistory> {
  const sql = db();
  const traffic = await sql<TrafficRow[]>`
 with attempts as (
 select *,to_char(sent_at at time zone 'UTC','YYYY-MM-DD') as day from ai_attempts
 where sent_at>=${start} and sent_at<=${until} and not caller_funded and outcome<>'pending'
 )
 select provider,model,day,purpose,count(*)::int as sent,
 count(*) filter(where outcome='success')::int as successes,
 count(*) filter(where outcome='timeout')::int as timeouts,
 count(*) filter(where outcome='transport')::int as transport,
 count(*) filter(where outcome='http')::int as http,
 count(*) filter(where outcome='unusable')::int as unusable,
 count(*) filter(where input is null or output is null)::int as incomplete,
 coalesce(sum(input),0)::float8 as input,coalesce(sum(output),0)::float8 as output,
 coalesce(sum(weighted_input),0)::float8 as "weightedInput",coalesce(sum(weighted_output),0)::float8 as "weightedOutput",
 percentile_disc(.5) within group(order by duration_ms) filter(where outcome='success') as p50,
 percentile_disc(.95) within group(order by duration_ms) filter(where outcome='success') as p95
 from attempts group by grouping sets ((provider,model),(provider,model,day,purpose))
 order by sent desc,provider,model,day,purpose`;
  const week = await sql<WeekPoint[]>`
 with periods as (select key as account,value::timestamptz as opening from jsonb_each_text(${JSON.stringify(weeks)}::text::jsonb))
 select account,floor(extract(epoch from (sent_at-opening))/86400)::int as day,
 coalesce(sum(coalesce(input,reserved_input)*input_factor),0)::float8 as input,
 coalesce(sum(coalesce(output,reserved_output)*output_factor),0)::float8 as output
 from ai_attempts join periods using(account)
 where not caller_funded and sent_at>=opening and sent_at<=${until}
 group by account,day`;
  return { traffic, week };
}
