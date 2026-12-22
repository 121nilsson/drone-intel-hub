import type { JSONValue } from "postgres";
import type { CoveragePost } from "@/entities/incident/coverage";
import type { RaidPost } from "@/entities/incident/raid-report";
import { MAX_POST_CHARS, READ_SCOPE, type IncidentPost } from "@/entities/incident/reading";
import type { ReadIncident } from "@/entities/incident/types";
import type { IncidentReadRepo, ReadingRef, ReadPost } from "@/shared/contracts/incidents";
import { sanitizeJson } from "@/shared/infra/json-sanitize";
import { db } from "@/shared/infra/postgres/db.server";

const json = (v: unknown) => db().json(sanitizeJson(v as JSONValue));

/** jsonb gives null for an absent field where the domain has no field at all. */
const withoutNulls = <T extends object>(row: object): T =>
  Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as T;

interface InForceRow {
  post_id: string;
  run_id: string;
  prompt_version: string;
  provider: string;
  model: string;
  read_at: Date;
  put_back_at: Date | null;
  items: ReadIncident[];
  post: object;
  cut: boolean;
}

const refs = (rows: readonly { post_id: string; run_id: string }[]): ReadingRef[] =>
  rows.map((r) => ({ postId: r.post_id, run: r.run_id }));

/** PostgreSQL adapter for IncidentReadRepo (migrations/052). */
export function createPostgresIncidentReadRepo(): IncidentReadRepo {
  /** Not flagged as aimed at a model, or cleared by an analyst (isSuspectPost). */
  const notSuspect = () => db()`
    (jsonb_typeof(d.data->'injectionSuspect') is distinct from 'object'
      or d.data->'injectionReview'->>'verdict' = 'cleared')`;

  const among = (readings: readonly ReadingRef[]) => db()`
    (post_id, run_id) in (select * from unnest(
      ${readings.map((r) => r.postId)}::text[], ${readings.map((r) => r.run)}::text[]))`;

  return {
    available: true,

    async unread(promptVersion, since, { scope, maxAttempts }) {
      const sql = db();
      const rows = await sql<{ post: object }[]>`
        select jsonb_build_object(
                 'id', d.id, 'status', d.status, 'text', d.data->'text',
                 'droneIds', d.data->'droneIds', 'publishedAt', d.data->'publishedAt',
                 'createdAt', d.data->'createdAt', 'injectionSuspect', d.data->'injectionSuspect',
                 'injectionReview', d.data->'injectionReview') as post
          from dispatches d
          left join incident_reads r on r.post_id = d.id
         where d.status = any(${[...scope.statuses]}) and d.created_at >= ${since}::timestamptz
           and coalesce(d.data->>'text', '') <> ''
           and (${scope.namedToo} or coalesce(jsonb_array_length(
                 case when jsonb_typeof(d.data->'droneIds') = 'array' then d.data->'droneIds' end), 0) = 0)
           and ${notSuspect()}
           and (r.post_id is null
                or (r.withdrawn_at is null
                    and (r.items is null or r.prompt_version <> ${promptVersion})
                    and (r.attempts < ${maxAttempts}
                         or r.attempts_version is distinct from ${promptVersion})))`;
      return rows.map((r) => withoutNulls<IncidentPost>(r.post));
    },

    async queued() {
      const [row] = await db()<{ n: number }[]>`
        select count(*)::int as n from dispatches
         where status = 'pending' and jsonb_typeof(data->'analysis') is distinct from 'object'`;
      return row?.n ?? 0;
    },

    async inForce(limit) {
      const rows = await db()<InForceRow[]>`
        select r.post_id, r.run_id, r.prompt_version, r.provider, r.model, r.read_at, r.put_back_at, r.items,
               jsonb_build_object(
                 'id', d.id, 'sourceName', d.data->'sourceName', 'url', d.data->'url',
                 'publishedAt', d.data->'publishedAt', 'createdAt', d.data->'createdAt') as post,
               length(coalesce(d.data->>'text', '')) > ${MAX_POST_CHARS} as cut
          from incident_reads r
          join dispatches d on d.id = r.post_id
         where r.withdrawn_at is null
           and jsonb_typeof(r.items) = 'array'
           and d.status = any(${[...READ_SCOPE.statuses]}) and ${notSuspect()}
         order by r.read_at desc, r.post_id
         limit ${limit}`;
      return rows.map((r) => ({
        reading: {
          postId: r.post_id,
          run: r.run_id,
          promptVersion: r.prompt_version,
          provider: r.provider,
          model: r.model,
          readAt: r.read_at.toISOString(),
          items: r.items,
          ...(r.put_back_at ? { putBackAt: r.put_back_at.toISOString() } : {}),
        },
        post: withoutNulls<ReadPost>(r.post),
        ...(r.cut ? { cut: true as const } : {}),
      }));
    },

    async raidPosts(since) {
      // Only a prefilter, wider than what parseRaidPost takes.
      const rows = await db()<{ post: object }[]>`
        select jsonb_build_object(
                 'id', d.id, 'sourceName', d.data->'sourceName', 'url', d.data->'url',
                 'text', d.data->'text', 'publishedAt', d.data->'publishedAt',
                 'createdAt', d.data->'createdAt') as post
          from dispatches d
         where d.status = any(${[...READ_SCOPE.statuses]}) and d.created_at >= ${since}::timestamptz
           and d.data->>'text' ~* '(air force|air defen[cs]e|UAF|повітрян|воздушн|ВВС)'
           and d.data->>'text' ~* '(drone|UAV|unmanned|БПЛА|дрон|беспилотник|безпілотник)'
           and d.data->>'text' ~* '(night|evening|1[789][:.][0-9]{2}|p[.]?m|ніч|ночі|ночь|ночью)'
           and ${notSuspect()}`;
      return rows.map((r) => withoutNulls<RaidPost>(r.post));
    },

    async coverage(since, firstVersion) {
      const rows = await db()<{ post: object }[]>`
        select jsonb_build_object(
                 'publishedAt', d.data->'publishedAt', 'createdAt', d.data->'createdAt',
                 'unaskedText', case
                   when r.items is null and coalesce(substring(
                     d.data->'analysis'->>'promptVersion' from 'drone-osint-v([0-9]{1,6})')::int, 0)
                       < ${firstVersion}
                   then d.data->'text' end) as post
          from dispatches d
          left join incident_reads r on r.post_id = d.id
         where d.status = 'processed' and d.created_at >= ${since}::timestamptz`;
      return rows.map((r) => withoutNulls<CoveragePost>(r.post));
    },

    async save(r) {
      const [row] = await db()<{ before: ReadIncident[] | null }[]>`
        with old as (
          select items from incident_reads where post_id = ${r.postId} and withdrawn_at is null)
        insert into incident_reads
          (post_id, run_id, prompt_version, provider, model, read_at, items)
        values (${r.postId}, ${r.run}, ${r.promptVersion}, ${r.provider}, ${r.model},
                ${r.readAt}::timestamptz, ${json(r.items)})
        on conflict (post_id) do update
          set run_id = excluded.run_id, prompt_version = excluded.prompt_version, provider = excluded.provider,
              model = excluded.model, read_at = excluded.read_at, items = excluded.items,
              attempts = 0, put_back_at = null
        where incident_reads.withdrawn_at is null
        returning (select items from old) as before`;
      return row?.before ?? [];
    },

    async noteUnreadable(postId, reader, at) {
      // An older version's answer stands until this version has one: only the attempts move, and
      // those of an older version are not held against this one.
      await db()`
        insert into incident_reads 
          (post_id, prompt_version, provider, model, read_at, attempts, attempts_version)
        values (${postId}, ${reader.promptVersion}, ${reader.provider}, ${reader.model},
                ${at}::timestamptz, 1, ${reader.promptVersion})
        on conflict (post_id) do update
          set attempts_version = excluded.attempts_version,
              attempts = case
                when incident_reads.attempts_version = excluded.attempts_version
                then incident_reads.attempts + 1 else 1 end`;
    },

    async withdraw(readings, reason, at) {
      if (!readings.length) return [];
      const rows = await db()<{ post_id: string; run_id: string }[]>`
        update incident_reads set withdrawn_at = ${at}::timestamptz, withdrawn_reason = ${reason}
         where ${among(readings)} and withdrawn_at is null
        returning post_id, run_id`;
      return refs(rows);
    },

    async restore(readings, at) {
      if (!readings.length) return [];
      const rows = await db()<{ post_id: string; run_id: string }[]>`
        update incident_reads
           set withdrawn_at = null, withdrawn_reason = null, put_back_at = ${at}::timestamptz
         where ${among(readings)} and withdrawn_at is not null
        returning post_id, run_id`;
      return refs(rows);
    },

    async controlAnswers(reader) {
      const rows = await db()<{ control_id: string; is_right: boolean; asked_at: Date }[]>`
        select control_id, is_right, asked_at from incident_control_answers
         where provider = ${reader.provider} and model = ${reader.model}
           and prompt_version = ${reader.promptVersion}`;
      return rows.map((r) => ({
        controlId: r.control_id,
        right: r.is_right,
        askedAt: r.asked_at.toISOString(),
      }));
    },

    async saveControlAnswer(reader, answer, items) {
      await db()`
        insert into incident_control_answers
          (control_id, provider, model, prompt_version, asked_at, is_right, items)
        values (${answer.controlId}, ${reader.provider}, ${reader.model}, ${reader.promptVersion},
                ${answer.askedAt}::timestamptz, ${answer.right}, ${json(items)})
        on conflict (control_id, provider, model, prompt_version) do update
          set asked_at = excluded.asked_at, is_right = excluded.is_right, items = excluded.items`;
    },
  };
}
