import type {
  AiAttempt,
  AttemptWindow,
  AttemptSummary,
  AccountWindow,
} from "@/shared/contracts/ai-attempts";
import { db } from "./db.server";

// Only the insert winner can update the legacy completed-reply projection.
export async function recordAttempt(a: AiAttempt) {
  await db()`with added as (
    insert into ai_attempts
      (request_key,send_order,id,sent_at,provider,account,caller_funded,model,reported_model,purpose,tier,band,kind,outcome,
       duration_ms,input,output,reserved_input,reserved_output,input_factor,output_factor,input_source,output_source)
    values (${a.requestKey ?? null},${a.sendOrder ?? null},${a.id},${a.sentAt},${a.provider},${a.account},${a.callerFunded},${a.model},${a.reportedModel},
      ${a.purpose},${a.tier},${a.band},${a.kind},${a.outcome},${a.durationMs},${a.input},${a.output},
      ${a.reservedInput ?? null},${a.reservedOutput ?? null},${a.inputFactor},${a.outputFactor},${a.inputSource},${a.outputSource})
    on conflict (id) do update set
       request_key=coalesce(ai_attempts.request_key,excluded.request_key),send_order=coalesce(ai_attempts.send_order,excluded.send_order),reported_model=excluded.reported_model, duration_ms=excluded.duration_ms,
       input=excluded.input, output=excluded.output, outcome=excluded.outcome
     where ai_attempts.outcome='pending' returning *
  ), expired as (
    delete from ai_attempts where sent_at < now() - interval '30 days'
  )
  insert into ai_usage_by_purpose(day,purpose,provider,model,calls,calls_unmetered,input,output)
  select (now() at time zone 'utc')::date,purpose,provider,model,1,
    case when input is null or output is null then 1 else 0 end,
    case when output is null then 0 else coalesce(input,0) end,
    case when input is null then 0 else coalesce(output,0) end
  from added where outcome in ('success','unusable')
  on conflict (day,purpose,provider,model) do update set
    calls=ai_usage_by_purpose.calls+1,
    calls_unmetered=ai_usage_by_purpose.calls_unmetered+excluded.calls_unmetered,
    input=ai_usage_by_purpose.input+excluded.input,
    output=ai_usage_by_purpose.output+excluded.output`;
}

export async function performance(
  window: AttemptWindow,
  accounts: AccountWindow[],
): Promise<AttemptSummary[]> {
  const starts = JSON.stringify(
    Object.fromEntries(accounts.map((a) => [a.account, a.resetMinute])),
  );
  return await db()<AttemptSummary[]>`
    with periods as (
      select key as account, value::int * interval '1 minute' as shift
      from jsonb_each_text(${starts}::text::jsonb)
    )
    select a.account,provider,model,coalesce(tier,'') as tier,purpose,band,kind,caller_funded as "callerFunded",
      count(*)::int as sent,
      count(*) filter(where outcome='success')::int as successes,
      count(*) filter(where outcome='timeout')::int as timeouts,
      count(*) filter(where reported_model<>model)::int as mismatches,
      count(*) filter(where input is null or output is null)::int as unknown,
      sum(input)::float8 as input, sum(output)::float8 as output,
      sum(weighted_input)::float8 as "weightedInput", sum(weighted_output)::float8 as "weightedOutput",
      avg(duration_ms) filter(where outcome='success') as mean,
      percentile_disc(0.5) within group(order by duration_ms) filter(where outcome='success') as p50,
      percentile_disc(0.95) within group(order by duration_ms) filter(where outcome='success') as p95
    from ai_attempts a left join periods using(account)
    where sent_at >= (case ${window}::text
      when 'today' then date_trunc('day',now() at time zone 'utc')
      when 'week' then date_trunc('week',(now() at time zone 'utc')-coalesce(shift, interval '0'))+coalesce(shift, interval '0')
      else (now() at time zone 'utc')-interval '30 days' end at time zone 'utc')
    group by a.account,provider,model,tier,purpose,band,kind,caller_funded
    order by count(*) desc,provider,model,purpose,band`;
}
