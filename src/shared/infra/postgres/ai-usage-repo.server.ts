import { dashboardHistory } from "./ai-performance.server";
import type { RouteAttempt } from "@/entities/ops/route-performance";
import { postgresBudget } from "./ai-budget.server";
import { performance, recordAttempt } from "./ai-attempts.server";
import type { AiUsageRepo, AiUsageRow } from "@/shared/contracts/ai-usage-repo";
import { db } from "@/shared/infra/postgres/db.server";

interface Row {
  day: string;
  purpose: string;
  provider: string;
  model: string;
  calls: number;
  calls_unmetered: number;
  input: string;
  output: string;
}

/** PostgreSQL adapter for AiUsageRepo (migrations/031). Days are UTC, whatever the server's zone. */
export function createPostgresAiUsageRepo(): AiUsageRepo {
  return {
    budget: postgresBudget,
    dashboardHistory,
    recordAttempt,
    performance,
    async routeAttempts(start, end) {
      return db()<RouteAttempt[]>`select provider,model,account,tier,kind,band,outcome,
        duration_ms as "durationMs",extract(epoch from sent_at)::float8*1000 as at,
        coalesce(reported_model<>model,false) as mismatch,
        (input is null or output is null) as estimated,
        coalesce(input,reserved_input)::float8 as input,coalesce(output,reserved_output)::float8 as output,
        (coalesce(input,reserved_input)*input_factor)::float8 as "weightedInput",
        (coalesce(output,reserved_output)*output_factor)::float8 as "weightedOutput"
        from ai_attempts where sent_at>=${start} and sent_at<=${end}
        and not caller_funded and outcome<>'pending' and tier in ('tier1','tier2')
        and purpose=('extraction_'||tier)`;
    },
    async record(call) {
      const metered = call.input !== null && call.output !== null;
      await db()`insert into ai_usage_by_purpose
          (day, purpose, provider, model, calls, calls_unmetered, input, output)
        values ((now() at time zone 'utc')::date, ${call.purpose}, ${call.provider}, ${call.model},
          1, ${metered ? 0 : 1}, ${metered ? call.input : 0}, ${metered ? call.output : 0})
        on conflict (day, purpose, provider, model) do update
          set calls = ai_usage_by_purpose.calls + 1,
              calls_unmetered = ai_usage_by_purpose.calls_unmetered + excluded.calls_unmetered,
              input = ai_usage_by_purpose.input + excluded.input,
              output = ai_usage_by_purpose.output + excluded.output`;
    },

    async since(days) {
      const rows = await db()<Row[]>`
        select to_char(day, 'YYYY-MM-DD') as day, purpose, provider, model, calls,
               calls_unmetered, input, output
          from ai_usage_by_purpose
         where day > (now() at time zone 'utc')::date - ${Math.max(1, Math.floor(days))}::int
         order by day`;
      return rows.map((r): AiUsageRow => ({
        day: r.day,
        purpose: r.purpose,
        provider: r.provider,
        model: r.model,
        calls: Number(r.calls),
        unmetered: Number(r.calls_unmetered),
        input: Number(r.input),
        output: Number(r.output),
      }));
    },
  };
}
