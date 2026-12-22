import type { RawDispatch } from "@/entities/dispatch/types";
import type {
  AnalyticsRepo,
  Job,
  Send,
  Fetch,
  Probe,
  EventRow,
  Observation,
} from "@/shared/contracts/analytics";
import { rowLimit } from "@/shared/contracts/analytics";
import { db } from "./db.server";

const date = (v: number) => new Date(v);
export const postgresAnalytics: AnalyticsRepo = {
  async posts(q) {
    // Only the text prefix used by the language detector and the length leave SQL.
    const rows = await db()<{ data: RawDispatch }[]>`select jsonb_build_object(
 'createdAt',created_at,'publishedAt',data->>'publishedAt','processedAt',data->>'processedAt',
 'sourceName',coalesce(data->>'sourceName','Unknown'),'sourceId',data->>'sourceId',
 'status',status,'attempts',data->'attempts','pipelineVersion',data->>'pipelineVersion',
 'text',case when ${q.section}=1 then left(data->>'text',512) else '' end,
 'chars',case when ${q.section}=1 then length(data->>'text') else 0 end,
 'media',case when ${q.section}=7 then data->'media' else null end,'outcome',data->>'outcome') as data
 from dispatches where created_at>=${date(q.start)} and created_at<${date(q.end)}
 order by created_at desc,id limit ${rowLimit}`;
    return rows.map((r) => r.data);
  },
  async sends(q) {
    return db()<
      Send[]
    >`select extract(epoch from sent_at)::float8*1000 as at,provider,model,purpose,kind,outcome,duration_ms as duration,input::float8,output::float8,
 (weighted_input+weighted_output)::float8 as weighted,request_key as key,send_order as ordinal,band,caller_funded as funded
 from ai_attempts where sent_at>=${date(q.start)} and sent_at<${date(q.end)} order by sent_at desc,id limit ${rowLimit}`;
  },
  async ledger(q) {
    return db()<
      EventRow[]
    >`select extract(epoch from e.at)::float8*1000 as at,e.action,e.actor_kind as actor,
 extract(epoch from u.at)::float8*1000 as undo,e.reversible,
 case when e.reason ilike '%invariant%' then 'Invariant' when e.reason ilike '%jury%' then 'Jury'
 when e.reason ilike '%support%' then 'Support changed' when e.actor_kind='analyst' then 'Analyst' else 'Other' end as reason,
 case when e.action='verification_run' then e.after end as counts,
 case when e.action='verification_run' then e.actor end as version
 from autonomy_events e left join autonomy_events u on u.id=e.reversed_by
 where e.at>=${date(q.start)} and e.at<${date(q.end)} order by e.at desc,e.id limit ${rowLimit}`;
  },
  async jobs(q) {
    return db()<
      Job[]
    >`select extract(epoch from started_at)::float8*1000 as at,task,duration_ms::float8 as duration,status,trigger from task_runs
 where started_at<${date(q.end)} and (started_at>=${date(q.start)} or (duration_ms is not null and finished_at>${date(q.start)}) or status='running')
 order by started_at desc limit ${rowLimit}`;
  },
  async fetches(q) {
    return db()<
      Fetch[]
    >`select extract(epoch from at)::float8*1000 as at,source_id as id,ok,fetched,relevant from source_fetch_log
 where at>=${date(q.start)} and at<${date(q.end)} order by at desc limit ${rowLimit}`;
  },
  async probes(q) {
    return db()<
      Probe[]
    >`select extract(epoch from probed_at)::float8*1000 as at,pipeline as version,check_digest as digest,family,result,prediction as score
 from probe_results where probed_at>=${date(q.start)} and probed_at<${date(q.end)} and fixture_kind<>'seed' and result<>'error' and check_digest is not null and pipeline is not null order by probed_at desc,id desc limit ${rowLimit}`;
  },
  async media(q) {
    return db()<
      { at: number; read: number | null; bytes: number }[]
    >`select extract(epoch from stored_at)::float8*1000 as at,extract(epoch from read_at)::float8*1000 as read,bytes::float8 from media_assets where removed_at is null and ((stored_at>=${date(q.start)} and stored_at<${date(q.end)}) or (read_at>=${date(q.start)} and read_at<${date(q.end)})) order by stored_at desc limit ${rowLimit}`;
  },
  async backups(q) {
    return db()<
      { at: number; status: string; bytes: number | null }[]
    >`select extract(epoch from started_at)::float8*1000 as at,status,dump_bytes::float8 as bytes from backup_runs where started_at>=${date(q.start)} and started_at<${date(q.end)} order by started_at desc limit 2000`;
  },
  async samples(q) {
    return db()<
      Observation[]
    >`select extract(epoch from observed)::float8*1000 as at,metrics from analytics_samples where observed>=${date(q.start)} and observed<${date(q.end)} order by observed`;
  },
  async sizes() {
    const [row] = await db()<
      {
        bytes: number;
        pending: number;
        processed: number;
        images: number;
        unread: number;
        media: number;
      }[]
    >`select pg_database_size(current_database())::float8 as bytes,
 (select count(*)::int from dispatches where status='pending') as pending,
 (select count(*)::int from dispatches where status='processed') as processed,
 count(*)::int as images,count(*) filter(where reading is null)::int as unread,coalesce(sum(bytes),0)::float8 as media from media_assets where removed_at is null`;
    const tables = await db()<
      { name: string; size: number }[]
    >`select relname as name,pg_total_relation_size(relid)::float8 as size from pg_stat_user_tables order by size desc limit 6`;
    return { ...row!, ...Object.fromEntries(tables.map((t) => ["table " + t.name, t.size])) };
  },
  async save(at, metrics, grades) {
    return db().begin(async (sql) => {
      await sql`select pg_advisory_xact_lock(7301031)`;
      const [prior] = await sql<
        { observed: Date; grades: Record<string, string> }[]
      >`select observed,grades from analytics_claim_state where singleton`;
      if (prior && prior.observed.getTime() >= at) return false;
      const data = { ...metrics };
      if (prior)
        for (const [id, next] of Object.entries(grades)) {
          const old = prior.grades[id];
          if (old && old !== next) {
            const k = "transition " + old + " → " + next;
            data[k] = (data[k] ?? 0) + 1;
          }
        }
      const [won] =
        await sql`insert into analytics_samples(bucket,observed,metrics) values(${date(Math.floor(at / 3600000) * 3600000)},${date(at)},${sql.json(data)}) on conflict do nothing returning bucket`;
      if (!won) return false;
      await sql`insert into analytics_claim_state(singleton,observed,grades) values(true,${date(at)},${sql.json(grades)}) on conflict(singleton) do update set observed=excluded.observed,grades=excluded.grades`;
      await sql`delete from analytics_samples where bucket<now()-interval '400 days'`;
      return true;
    });
  },
};
