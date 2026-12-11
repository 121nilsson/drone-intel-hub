import type { MissingSystem, RecallReport } from "@/entities/drone/recall";
import type { RecallRepo, RecallTrendPoint } from "@/shared/contracts/recall-repo";
import { sanitizeJson } from "@/shared/infra/json-sanitize";
import { db } from "@/shared/infra/postgres/db.server";
import type { JSONValue } from "postgres";

const KEEP_REPORTS = 26;

/** LIKE metacharacters in a name are literal: "_" and "%" occur in system names. */
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
}

/** PostgreSQL adapter for RecallRepo. */
export function createPostgresRecallRepo(): RecallRepo {
  return {
    async save(report) {
      await db()`insert into recall_reports (report)
        values (${db().json(sanitizeJson(report as unknown as JSONValue))})`;
      await db()`delete from recall_reports where id not in
        (select id from recall_reports order by created_at desc, id desc limit ${KEEP_REPORTS})`;
    },

    async latest() {
      const rows = await db()<{ report: RecallReport }[]>`
        select report from recall_reports order by created_at desc, id desc limit 1`;
      return rows[0]?.report ?? null;
    },

    async missing() {
      const rows = await db()<{ missing: MissingSystem[] | null }[]>`
        select report->'missing' as missing from recall_reports
         order by created_at desc, id desc limit 1`;
      return rows[0]?.missing ?? [];
    },

    async history(limit) {
      const rows = await db()<{ report: RecallTrendPoint }[]>`
        select report - 'missing' as report from (
          select report, created_at, id from recall_reports
           order by created_at desc, id desc limit ${limit}) newest
         order by created_at asc, id asc`;
      return rows.map((r) => r.report);
    },

    async namedInArchive(terms) {
      if (terms.length === 0) return new Set();
      const patterns = terms.map(likePattern);
      // Over the whole dispatches table, not the cached window of recent posts.
      const rows = await db()<{ term: string }[]>`
        select t.term from unnest(${[...terms]}::text[], ${patterns}::text[]) as t(term, pattern)
         where exists (select 1 from dispatches d
                        where coalesce(d.data->>'text', '') <> ''
                          and d.data->>'text' ilike t.pattern)`;
      return new Set(rows.map((r) => r.term));
    },
  };
}
