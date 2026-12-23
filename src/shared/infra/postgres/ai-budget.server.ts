import {
  budgetBlock,
  budgetPeriod,
  capDay,
  cutToLoop,
  DAY_MS,
  dailyBalance,
  directions,
  reserveOutput,
  unlabelledShare,
  type BudgetPolicy,
  type BudgetStatus,
  type Direction,
} from "@/entities/ops/ai-budget";
import { loopOf } from "@/entities/ops/loop-shares";
import type {
  Admission,
  BudgetCorrection,
  BudgetRepo,
  ProposedAttempt,
} from "@/shared/contracts/ai-budget";
import type { TransactionSql as Tx } from "postgres";
import { UNLABELLED } from "@/shared/contracts/ai-usage-repo";
import { db } from "./db.server";

interface State {
  input_untracked: string | null;
  output_untracked: string | null;
  tracking_since: Date;
  day_start: Date | null;
  input_allowance: string | null;
  output_allowance: string | null;
  input_paused: boolean;
  output_paused: boolean;
}

async function lockAccount(sql: Tx, p: BudgetPolicy) {
  await sql`insert into ai_budget_state(account) values (${p.account}) on conflict do nothing`;
  const [state] = await sql<
    State[]
  >`select * from ai_budget_state where account=${p.account} for update`;
  if (!state) throw new Error("Missing budget state");
  return state;
}

async function balance(sql: Tx, p: BudgetPolicy, locked?: State, preview = false) {
  const state = locked ?? (await lockAccount(sql, p));
  // Take a fresh snapshot after waiting for the account lock. A previous holder
  // may have committed a reservation or crossed the reset while we waited.
  const [clock] = await sql<{ instant: Date; first: Date | null }[]>`
    select clock_timestamp() as instant, min(sent_at) as first from ai_attempts
    where account=${p.account} and not caller_funded`;
  const period = budgetPeriod(clock!.instant.getTime(), p.resetMinute);
  const day = new Date(period.day),
    week = new Date(period.week);
  // Preserve the initial coverage marker after attempt details expire.
  const since = Math.min(state.tracking_since.getTime(), clock!.first?.getTime() ?? Infinity);
  const estimated = since > period.week;
  const [row] = await sql`select * from (select
    coalesce(sum(coalesce(input,reserved_input)*input_factor) filter(where sent_at < ${day}),0) as previous_input,
    coalesce(sum(coalesce(output,reserved_output)*output_factor) filter(where sent_at < ${day}),0) as previous_output,
    coalesce(sum(coalesce(input,reserved_input)*input_factor) filter(where sent_at >= ${day}),0) as today_input,
    coalesce(sum(coalesce(output,reserved_output)*output_factor) filter(where sent_at >= ${day}),0) as today_output,
    coalesce(sum(coalesce(input,reserved_input)) filter(where sent_at >= ${day} and provider=${p.provider}),0) as raw_input,
    coalesce(sum(coalesce(output,reserved_output)) filter(where sent_at >= ${day} and provider=${p.provider}),0) as raw_output,
    count(*) filter(where input is null or output is null)::int as incomplete
    from ai_attempts where account=${p.account} and sent_at>=${week} and not caller_funded) usage
    cross join (select coalesce(sum((after->>'input')::numeric),0) as input,
    coalesce(sum((after->>'output')::numeric),0) as output from autonomy_events
    where target_collection='ai_budget_state' and target_id=${p.account}
    and action='ai_budget_corrected' and correlation_id=${week.toISOString()}) corrections`;
  const limit = (dir: Direction) => {
    const usage = {
      prior: Number(row!["previous_" + dir]),
      today: Number(row!["today_" + dir]),
      raw: Number(row!["raw_" + dir]),
    };
    const gap = state[dir === "input" ? "input_untracked" : "output_untracked"];
    const daily = dailyBalance(
      p.weekly[dir],
      p.reservePercent,
      period.daysLeft,
      usage,
      estimated,
      gap === null ? null : Number(gap),
      Number(row![dir]),
    );
    const frozen = state[dir === "input" ? "input_allowance" : "output_allowance"];
    if (daily && state.day_start?.getTime() === period.day && frozen !== null) {
      daily.allowance = Number(frozen);
      daily.remaining = Math.min(daily.weeklyRemaining, Math.max(0, daily.allowance - usage.today));
    }
    const raw = p.daily[dir];
    return {
      // Stored for the day; the fixed most is laid over it, so setting one acts at once.
      paced: daily?.allowance ?? null,
      daily: dir === "output" ? capDay(daily, p.dailyOutput, usage.today) : daily,
      correction: Number(row![dir]),
      rawRemaining: raw === null ? null : Math.max(0, raw - usage.raw),
    };
  };
  const limits = { input: limit("input"), output: limit("output") };
  const paused = {
    input: limits.input.daily?.remaining === 0,
    output: limits.output.daily?.remaining === 0,
  };
  if (!preview)
    for (const direction of directions) {
      const was = state[direction === "input" ? "input_paused" : "output_paused"];
      if (paused[direction] === was) continue;
      const action = was ? "ai_budget_resumed" : "ai_budget_deferred";
      const reason = was
        ? "Capacity available"
        : limits[direction].daily?.weeklyRemaining === 0
          ? "Weekly allowance exhausted"
          : "Daily allowance exhausted";
      await sql`insert into autonomy_events(action,actor,actor_kind,target_collection,target_id,before,after,reason)
      values(${action},'ai-budget','system','ai_budget_state',${p.account + ":" + direction},
       ${sql.json({ paused: was })},${sql.json({ paused: !was, periodStart: day.toISOString(), nextReset: new Date(limits[direction].daily?.weeklyRemaining === 0 ? period.nextWeek : period.nextDay).toISOString() })},${reason})`;
    }
  const [saved] = preview
    ? [state]
    : await sql<
        State[]
      >`update ai_budget_state set tracking_since=${new Date(since)},day_start=${day},
    input_untracked=${limits.input.daily?.untracked ?? null},output_untracked=${limits.output.daily?.untracked ?? null},
    input_allowance=${limits.input.paced},output_allowance=${limits.output.paced},
    input_paused=${paused.input},output_paused=${paused.output} where account=${p.account} returning *`;
  if (!saved) throw new Error("Missing budget state");
  const status: BudgetStatus = {
    provider: p.provider,
    account: p.account,
    estimated,
    trackedFrom: since,
    incomplete: Number(row!["incomplete"]),
    limits,
    nextDay: new Date(period.nextDay).toISOString(),
    nextWeek: new Date(period.nextWeek).toISOString(),
  };
  return { status, saved };
}

/** What calls without a stated purpose have used today: weighted on the account, raw on the provider. */
async function unlabelledToday(sql: Tx, p: BudgetPolicy, status: BudgetStatus) {
  const day = new Date(Date.parse(status.nextDay) - DAY_MS);
  const [row] = await sql<Record<string, string>[]>`select
    coalesce(sum(coalesce(input,reserved_input)*input_factor),0) as weighted_input,
    coalesce(sum(coalesce(output,reserved_output)*output_factor),0) as weighted_output,
    coalesce(sum(coalesce(input,reserved_input)) filter(where provider=${p.provider}),0) as raw_input,
    coalesce(sum(coalesce(output,reserved_output)) filter(where provider=${p.provider}),0) as raw_output
    from ai_attempts where account=${p.account} and sent_at>=${day} and not caller_funded
      and purpose=${UNLABELLED}`;
  const amounts = (unit: string) => ({
    input: Number(row![unit + "_input"]),
    output: Number(row![unit + "_output"]),
  });
  return { weighted: amounts("weighted"), raw: amounts("raw") };
}

/** Weighted output per purpose since the budget day began; no count yet: the reservation. */
async function outputByPurpose(sql: Tx, p: BudgetPolicy, status: BudgetStatus) {
  const day = new Date(Date.parse(status.nextDay) - DAY_MS);
  const rows = await sql<{ purpose: string; output: string; reserve: string }[]>`select purpose,
    coalesce(sum(coalesce(output,reserved_output)*output_factor),0) as output,
    coalesce(max(reserved_output*output_factor),0) as reserve
    from ai_attempts where account=${p.account} and sent_at>=${day} and not caller_funded
    group by purpose`;
  const by = (key: "output" | "reserve") =>
    Object.fromEntries(rows.map((r) => [r.purpose, Number(r[key])]));
  return { used: by("output"), reserve: by("reserve") };
}

/** The refusal a call earns by its loop's share; none while the loop has enough left. */
async function loopBlock(
  sql: Tx,
  p: BudgetPolicy,
  status: BudgetStatus,
  a: ProposedAttempt,
  raw: { input: number; output: number },
) {
  const loop = loopOf(a.purpose);
  if (!loop || !status.limits.output.daily) return undefined;
  const { used } = await outputByPurpose(sql, p, status);
  const spent = loop.purposes.reduce((n, purpose) => n + (used[purpose] ?? 0), 0);
  const block = budgetBlock(cutToLoop(status, loop.percent, spent), raw, {
    input: a.inputFactor,
    output: a.outputFactor,
  });
  return block && { ...block, scope: "loop" as const };
}

async function admit(
  sql: Tx,
  p: BudgetPolicy,
  a: ProposedAttempt,
  input: number,
): Promise<Admission> {
  const { status: current, saved } = await balance(sql, p);
  const [sample] = await sql<
    { n: number; p95: string | null }[]
  >`select count(*)::int as n,percentile_disc(0.95) within group(order by output) as p95
    from ai_attempts where provider=${a.provider} and model=${a.model} and purpose=${a.purpose}
      and tier is not distinct from ${a.tier}::text and output is not null and not caller_funded
      and sent_at>=clock_timestamp()-interval '30 days'`;
  const output = reserveOutput(sample!.n, sample!.p95 === null ? null : Number(sample!.p95));
  const block =
    budgetBlock(
      a.purpose === UNLABELLED
        ? unlabelledShare(current, p, await unlabelledToday(sql, p, current))
        : current,
      { input, output },
      { input: a.inputFactor, output: a.outputFactor },
    ) ?? (await loopBlock(sql, p, current, a, { input, output }));
  if (block) return { allowed: false, ...block };
  const [inserted] = await sql<{ sent_at: Date }[]>`insert into ai_attempts
    (request_key,send_order,id,sent_at,provider,account,caller_funded,model,purpose,tier,band,kind,outcome,duration_ms,
      reserved_input,reserved_output,input_factor,output_factor,input_source,output_source)
    select ${a.requestKey ?? null},${a.sendOrder ?? null},${a.id},clock_timestamp(),${a.provider},${p.account},false,${a.model},${a.purpose},${a.tier},${a.band},${a.kind},'pending',0,
      ${input},${output},${a.inputFactor},${a.outputFactor},${a.inputSource},${a.outputSource}
    where clock_timestamp()<${current.nextDay}::timestamptz on conflict do nothing returning sent_at`;
  if (!inserted) throw new Error("Duplicate attempt or period changed");
  // Still inside the same transaction. Recheck spend (settlements may have arrived)
  // and record pause transitions without creating and locking the account again.
  await balance(sql, p, saved);
  return { allowed: true, sentAt: inserted.sent_at.toISOString() };
}

async function correct(sql: Tx, p: BudgetPolicy, c: BudgetCorrection) {
  const { status: prior } = await balance(sql, p); // account lock also serializes undo and replay
  const week = new Date(Date.parse(prior.nextWeek) - 7 * 86400000).toISOString();
  if (c.weekStart !== week || !/^[\w-]{1,100}$/.test(c.id) || !c.reason.trim())
    throw new Error("Invalid correction or inactive budget week");
  const id = "budget:" + c.id;
  type Delta = { input: number; output: number; undo?: string };
  const [duplicate] = await sql<
    { target_id: string; correlation_id: string; after: Delta; reason: string }[]
  >`select target_id,correlation_id,after,reason from autonomy_events where id=${id}`;
  if (duplicate) {
    const same =
      "undo" in c.change
        ? duplicate.after.undo === c.change.undo
        : !duplicate.after.undo &&
          duplicate.after.input === c.change.input &&
          duplicate.after.output === c.change.output;
    if (
      !same ||
      duplicate.target_id !== p.account ||
      duplicate.correlation_id !== week ||
      duplicate.reason !== c.reason
    )
      throw new Error("Correction ID reused");
    return prior;
  }
  let delta;
  if ("undo" in c.change) {
    const [original] = await sql<
      { after: Delta }[]
    >`select after from autonomy_events where id=${"budget:" + c.change.undo}
      and action='ai_budget_corrected' and target_id=${p.account} and correlation_id=${week}
      and reversed_by is null and not (after ? 'undo') for update`;
    if (!original) throw new Error("No active correction to reverse");
    delta = { input: -original.after.input, output: -original.after.output, undo: c.change.undo };
  } else delta = c.change;
  for (const dir of directions)
    if (!Number.isSafeInteger(delta[dir]) || (delta[dir] && !prior.limits[dir].daily))
      throw new Error("Expected whole weighted units on a capped direction");
  const before = {
    input: prior.limits.input.daily?.weeklyRemaining ?? null,
    output: prior.limits.output.daily?.weeklyRemaining ?? null,
  };
  await sql`insert into autonomy_events(id,at,action,actor,actor_kind,target_collection,target_id,correlation_id,reason,before,after)
    values(${id},clock_timestamp(),'ai_budget_corrected','operator','analyst','ai_budget_state',${p.account},${week},
      ${c.reason},${sql.json(before)},${sql.json(delta)})`;
  if ("undo" in c.change)
    await sql`update autonomy_events set reversed_by=${id} where id=${"budget:" + c.change.undo}`;
  await sql`update ai_budget_state set day_start=null where account=${p.account}`;
  const { status: result } = await balance(sql, p);
  if (result.nextWeek !== prior.nextWeek) throw new Error("Budget week changed");
  return result;
}

/** The balance as it stands, without locking the account or recording anything. */
async function previewed(sql: Tx, policy: BudgetPolicy) {
  const [state] = await sql<State[]>`select * from ai_budget_state where account=${policy.account}`;
  const { status } = await balance(
    sql,
    policy,
    state ?? {
      input_untracked: null,
      output_untracked: null,
      tracking_since: new Date(),
      day_start: null,
      input_allowance: null,
      output_allowance: null,
      input_paused: false,
      output_paused: false,
    },
    true,
  );
  return status;
}

export const postgresBudget: BudgetRepo = {
  preview: async (policy) => db().begin((sql) => previewed(sql, policy)),
  outputToday: async (policy) =>
    db().begin(async (sql) => {
      const status = await previewed(sql, policy);
      return {
        allowance: status.limits.output.daily?.allowance ?? null,
        ...(await outputByPurpose(sql, policy, status)),
        nextDay: status.nextDay,
      };
    }),
  correct: async (policy, change) => db().begin((sql) => correct(sql, policy, change)),
  status: async (policy) => db().begin(async (sql) => (await balance(sql, policy)).status),
  admit: async (policy, attempt, input) => db().begin((sql) => admit(sql, policy, attempt, input)),
};
