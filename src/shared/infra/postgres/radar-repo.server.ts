import type { JSONValue } from "postgres";
import {
  FILED_OUTCOMES,
  RECORDED_STATUSES,
  WAITING_STATUSES,
  type ArchivedPost,
  type PostLinks,
  type RadarMention,
  type RadarPost,
} from "@/entities/radar/record";
import type { ShownFigure } from "@/entities/radar/figures";
import type { OperatorReading } from "@/entities/radar/firsts";
import type { RadarRepo } from "@/shared/contracts/radar";
import { sanitizeJson } from "@/shared/infra/json-sanitize";
import { db, type Sql } from "@/shared/infra/postgres/db.server";

type Nullable<T> = {
  [K in keyof T]-?: Exclude<T[K], undefined> | (undefined extends T[K] ? null : never);
};

interface LinksRow {
  id: string;
  outcome: PostLinks["outcome"] | null;
  drone_ids: unknown;
  filed_on: unknown;
}

interface ArchivedRow extends LinksRow {
  source_id: string;
  source_name: string | null;
  status: ArchivedPost["status"];
  collected_at: Date;
  judged_at: Date | null;
  published_at: string | null;
  semantics: ArchivedPost["semantics"] | null;
  dated_later: boolean;
  duplicate_of: string | null;
  gate_version: string | null;
  own_search: boolean;
  platform: ArchivedPost["platform"] | null;
  kind: ArchivedPost["kind"] | null;
  alignment: string | null;
}

interface FactsRow {
  post_id: string;
  content_hash: string | null;
  reader: string | null;
  degraded: boolean;
  origins: unknown;
  photos: unknown;
}

/** An absent field is left out: the domain has no nulls. */
const present = <T extends object>(row: Nullable<T>): T =>
  Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as T;

/** A row read back: the driver's dates as the ISO times the domain keeps. */
const isoDates = <T extends object>(row: object): T =>
  present<T>(
    Object.fromEntries(
      Object.entries(row).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]),
    ) as Nullable<T>,
  );

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

const linksOf = (r: LinksRow): PostLinks =>
  present<PostLinks>({
    id: r.id,
    outcome: r.outcome ?? null,
    droneIds: strings(r.drone_ids),
    filedOn: strings(r.filed_on),
  });

/** PostgreSQL adapter for RadarRepo (migrations/058_radar.sql). */
export function createPostgresRadarRepo(connection: () => Sql = db): RadarRepo {
  const json = (v: unknown) => connection().json(sanitizeJson(v as JSONValue));

  /**
   * The entries the candidates of `posts` (a CTE with id and candidate_ids) were filed on. A
   * candidate is tied to its post in two ways and neither is whole: one from before `dispatchId`
   * was written is only in the post's list, and one a re-read kept is no longer in that list.
   */
  const filedOn = () => {
    const sql = connection();
    const filed = sql`
      c.status in ('merged', 'promoted') and coalesce(c.data->>'resolvedInto', '') <> ''`;
    return sql`
      select t.post_id, jsonb_agg(t.subject) as subjects
        from (
          select p.id as post_id, c.data->>'resolvedInto' as subject
            from posts p join candidates c on c.data->>'dispatchId' = p.id
           where ${filed}
          union
          select p.id, c.data->>'resolvedInto'
            from posts p
            cross join lateral jsonb_array_elements_text(
              case when jsonb_typeof(p.candidate_ids) = 'array'
                   then p.candidate_ids else '[]'::jsonb end) as listed(id)
            join candidates c on c.id = listed.id
           where ${filed}) t
       group by t.post_id`;
  };

  return {
    available: true,

    async recordingBegan() {
      const [row] = await connection()<{ began: Date | null }[]>`
        select min(recorded_at) as began from radar_posts`;
      return row?.began?.toISOString() ?? null;
    },

    async unrecorded(after, limit) {
      const sql = connection();
      // created_at is the column's: it keeps the first collection where the document was rewritten.
      const rows = await sql<ArchivedRow[]>`
        with posts as materialized (
          select d.id, d.source_id, d.status, d.created_at, d.processed_at,
                 d.data->>'sourceName' as source_name, d.data->>'publishedAt' as published_at,
                 d.data->'provenance'->'sourceTimestamp'->>'semantics' as semantics,
                 coalesce(d.data->'pageDate'->>'found' = 'date', false) as dated_later,
                 d.data->>'duplicateOf' as duplicate_of, d.data->>'gateVersion' as gate_version,
                 d.data ? 'collectedBy' as own_search, d.data->>'outcome' as outcome,
                 d.data->'droneIds' as drone_ids, d.data->'candidateIds' as candidate_ids
            from dispatches d
           where d.status = any(${[...RECORDED_STATUSES]}) and d.id > ${after}
             and not exists (select 1 from radar_posts r where r.post_id = d.id)
           order by d.id
           limit ${limit}),
        filed as (${filedOn()})
        select p.id, p.source_id, p.source_name, p.status, p.created_at as collected_at,
               p.processed_at as judged_at, p.published_at, p.semantics, p.dated_later, p.duplicate_of,
               p.gate_version, p.own_search, p.outcome, p.drone_ids, f.subjects as filed_on,
               s.platform, s.data->>'kind' as kind, s.data->>'alignment' as alignment
          from posts p
          left join filed f on f.post_id = p.id
          left join sources s on s.id = p.source_id
         order by p.id`;
      return rows.map((r) => ({
        ...linksOf(r),
        ...present<Omit<ArchivedPost, keyof PostLinks>>({
          sourceId: r.source_id,
          sourceName: r.source_name ?? "",
          status: r.status,
          collectedAt: r.collected_at.toISOString(),
          judgedAt: r.judged_at?.toISOString() ?? null,
          publishedAt: r.published_at,
          semantics: r.semantics ?? null,
          datedLater: r.dated_later || null,
          duplicateOf: r.duplicate_of,
          gateVersion: r.gate_version,
          ownSearch: r.own_search,
          platform: r.platform ?? null,
          kind: r.kind ?? null,
          alignment: r.alignment,
        }),
      }));
    },

    async record(records) {
      if (!records.length) return { posts: 0, mentions: 0, backfilled: 0 };
      // One statement: a post recorded without its mentions would get them as late ones next night.
      const [row] = await connection()<{ posts: number; mentions: number; backfilled: number }[]>`
        with added as (
          insert into radar_posts
            (post_id, source_id, outlet, platform, kind, alignment, status, duplicate_of,
             collected_at, published_at, date_basis, gate_version, own_search, judged_at,
             recorded_at, age_hours, backfilled)
          select "postId", "sourceId", outlet, platform, kind, alignment, status, "duplicateOf",
                 "collectedAt", "publishedAt", "dateBasis", "gateVersion", "ownSearch", "judgedAt",
                 "recordedAt", "ageHours", backfilled
            from jsonb_to_recordset(${json(records.map((r) => r.post))}) as p(
              "postId" text, "sourceId" text, outlet text, platform text, kind text,
              alignment text, status text, "duplicateOf" text, "collectedAt" timestamptz,
              "publishedAt" timestamptz, "dateBasis" text, "gateVersion" text,
              "ownSearch" boolean, "judgedAt" timestamptz, "recordedAt" timestamptz,
              "ageHours" double precision, backfilled boolean)
          on conflict (post_id) do nothing
          returning post_id, backfilled),
        named as (
          insert into radar_mentions (post_id, subject, filed, late, written_at)
          select "postId", subject, filed, late, "writtenAt"
            from jsonb_to_recordset(${json(records.flatMap((r) => r.mentions))}) as m(
              "postId" text, subject text, filed boolean, late boolean, "writtenAt" timestamptz)
           where "postId" in (select post_id from added)
          on conflict (post_id, subject, filed) do nothing
          returning 1)
        select (select count(*)::int from added) as posts,
               (select count(*)::int from added where backfilled) as backfilled,
               (select count(*)::int from named) as mentions`;
      return row ?? { posts: 0, mentions: 0, backfilled: 0 };
    },

    async tiedSince(before) {
      const sql = connection();
      const rows = await sql<(LinksRow & { mentioned: unknown; matched_only: unknown })[]>`
        with posts as materialized (
          select d.id, d.data->>'outcome' as outcome, d.data->'droneIds' as drone_ids,
                 d.data->'candidateIds' as candidate_ids
            from dispatches d join radar_posts r on r.post_id = d.id
           where r.recorded_at < ${before}::timestamptz),
        filed as (${filedOn()}),
        named as (
          select post_id, jsonb_agg(subject) as subjects,
                 jsonb_agg(subject) filter (where not filed) as matched
            from (select post_id, subject, bool_or(filed) as filed
                    from radar_mentions group by post_id, subject) m
           group by post_id),
        tied as (
          select p.id, p.outcome,
                 case when jsonb_typeof(p.drone_ids) = 'array'
                      then p.drone_ids else '[]'::jsonb end as drone_ids,
                 coalesce(f.subjects, '[]'::jsonb) as filed_on,
                 coalesce(n.subjects, '[]'::jsonb) as mentioned,
                 coalesce(n.matched, '[]'::jsonb) as matched_only
            from posts p
            left join filed f on f.post_id = p.id
            left join named n on n.post_id = p.id)
        select id, outcome, drone_ids, filed_on, mentioned, matched_only from tied
         where not mentioned @> drone_ids
            or not mentioned @> filed_on
            -- Only matched when its row was written, and filed since.
            or exists (
              select 1 from jsonb_array_elements_text(matched_only) as m(subject)
               where filed_on ? m.subject
                  or (outcome = any(${[...FILED_OUTCOMES]}) and drone_ids ? m.subject))`;
      return rows.map((r) => ({
        ...linksOf(r),
        mentioned: strings(r.mentioned),
        matchedOnly: strings(r.matched_only),
      }));
    },

    async addMentions(mentions) {
      if (!mentions.length) return 0;
      const rows = await connection()`
        insert into radar_mentions (post_id, subject, filed, late, written_at)
        select "postId", subject, filed, late, "writtenAt"
          from jsonb_to_recordset(${json(mentions)}) as m(
            "postId" text, subject text, filed boolean, late boolean, "writtenAt" timestamptz)
        on conflict (post_id, subject, filed) do nothing
        returning 1`;
      return rows.length;
    },

    async waiting() {
      const rows = await connection()<{ status: "pending" | "failed"; n: number }[]>`
        select d.status, count(*)::int as n
          from dispatches d
         where d.status = any(${[...WAITING_STATUSES]})
           and not exists (select 1 from radar_posts r where r.post_id = d.id)
         group by d.status`;
      const n = (status: string) => rows.find((r) => r.status === status)?.n ?? 0;
      return { pending: n("pending"), failed: n("failed") };
    },

    async recorded(sinceIso) {
      const sql = connection();
      const [posts, mentions] = await Promise.all([
        sql`
          select post_id as "postId", source_id as "sourceId", outlet, platform, kind, alignment,
                 status, duplicate_of as "duplicateOf", collected_at as "collectedAt",
                 published_at as "publishedAt", date_basis as "dateBasis",
                 gate_version as "gateVersion", own_search as "ownSearch",
                 judged_at as "judgedAt", recorded_at as "recordedAt", age_hours as "ageHours",
                 backfilled
            from radar_posts
           where collected_at >= ${sinceIso}::timestamptz
           order by collected_at, post_id`,
        sql`
          select m.post_id as "postId", m.subject, m.filed, m.late, m.written_at as "writtenAt"
            from radar_mentions m join radar_posts p on p.post_id = m.post_id
           where p.collected_at >= ${sinceIso}::timestamptz
           order by p.collected_at, m.post_id, m.subject`,
      ]);
      return {
        posts: posts.map((r) => isoDates<RadarPost>(r)),
        mentions: mentions.map((r) => isoDates<RadarMention>(r)),
      };
    },

    async facts(sinceIso) {
      const rows = await connection()<FactsRow[]>`
        with read as (
          select distinct on (data->>'dispatchId') data->>'dispatchId' as post_id,
                 data->'origins' as origins, data->'photos' as photos
            from candidates
           where data ? 'origins' or data ? 'photos'
           order by data->>'dispatchId', created_at desc)
        select r.post_id, d.data->>'contentHash' as content_hash,
               d.data->>'pipelineVersion' as reader, d.data ? 'degradedRead' as degraded,
               c.origins, c.photos
          from radar_posts r
          join dispatches d on d.id = r.post_id
          left join read c on c.post_id = r.post_id
         where r.collected_at >= ${sinceIso}::timestamptz and r.status <> 'irrelevant'`;
      return new Map(
        rows.map((r) => [
          r.post_id,
          {
            ...(r.content_hash ? { contentHash: r.content_hash } : {}),
            ...(strings(r.origins).length ? { origins: strings(r.origins) } : {}),
            ...(strings(r.photos).length ? { photos: strings(r.photos) } : {}),
            ...(r.reader ? { reader: r.reader } : {}),
            ...(r.degraded ? { degraded: true } : {}),
          },
        ]),
      );
    },

    async queuedNames() {
      const rows = await connection()<{ name: string; post_id: string }[]>`
        select btrim(data->'extraction'->>'name') as name, data->>'dispatchId' as post_id
          from candidates
         where (status = 'pending'
                or (status = 'discarded' and data->'agedOut'->>'reason' = 'uncorroborated'))
           and coalesce(btrim(data->'extraction'->>'name'), '') <> ''
           and coalesce(data->>'dispatchId', '') <> ''`;
      return rows.map((r) => ({ name: r.name, postId: r.post_id }));
    },

    async operatorReadings() {
      // The whole reading is some twenty times as much, and it is read here for every filed report.
      const rows = await connection()<
        { post_id: string; subject: string; reading: OperatorReading["reading"] }[]
      >`
        select data->>'dispatchId' as post_id, data->>'resolvedInto' as subject,
               jsonb_strip_nulls(jsonb_build_object(
                 'name', data->'extraction'->'name',
                 'matchId', data->'extraction'->'matchId',
                 'operators', coalesce(data->'extraction'->'operators', '[]'::jsonb),
                 'metadata', jsonb_build_object(
                   'engine', data->'extraction'->'metadata'->'engine',
                   'operatorsByModel', data->'extraction'->'metadata'->'operatorsByModel'),
                 'systemExtractions', (
                   select jsonb_agg(jsonb_build_object(
                            'name', s->'name', 'aliases', coalesce(s->'aliases', '[]'::jsonb),
                            'matchId', s->'matchId', 'operators', s->'operators'))
                     from jsonb_array_elements(
                       case when jsonb_typeof(data->'extraction'->'systemExtractions') = 'array'
                            then data->'extraction'->'systemExtractions' end) as s))) as reading
          from candidates
         where status in ('merged', 'promoted')
           and coalesce(data->>'dispatchId', '') <> ''
           and coalesce(data->>'resolvedInto', '') <> ''
           and (jsonb_path_exists(data, '$.extraction.operators[*]')
                or jsonb_path_exists(data, '$.extraction.systemExtractions[*].operators[*]'))`;
      return rows.map((r) => ({ postId: r.post_id, subject: r.subject, reading: r.reading }));
    },

    async shownFigures(since, before) {
      return await connection()<ShownFigure[]>`
        select to_char(night, 'YYYY-MM-DD') as night, result->'figures'->'rows' as rows
          from radar_nights
         where night >= ${since}::date and night < ${before}::date
           and jsonb_typeof(result->'figures'->'rows') = 'array'
         order by night`;
    },

    async saveNight(n) {
      await connection()`
        insert into radar_nights (night, computed_at, result)
        values (${n.night}::date, ${n.computedAt}::timestamptz, ${json(n.result)})
        on conflict (night) do update
          set computed_at = excluded.computed_at, result = excluded.result`;
    },

    async nights(limit) {
      const rows = await connection()<{ night: string; computed_at: Date; result: unknown }[]>`
        select to_char(night, 'YYYY-MM-DD') as night, computed_at, result
          from radar_nights order by night desc limit ${limit}`;
      return rows.map((r) => ({
        night: r.night,
        computedAt: r.computed_at.toISOString(),
        result: r.result,
      }));
    },
  };
}
