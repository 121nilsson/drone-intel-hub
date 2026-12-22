import type {
  AdjudicationStore,
  ExternalAnswerStore,
  CorpusVersions,
  GitCorpusStore,
  HarvestStore,
} from "@/shared/contracts/evaluation-repo";
import { db } from "@/shared/infra/postgres/db.server";
import { sanitizeJson } from "@/shared/infra/json-sanitize";
import type { JSONValue } from "postgres";

export function createPostgresCorpusVersions(): CorpusVersions {
  return {
    async pinnedVersion() {
      const rows = await db()`select coalesce(max(version), 0) as v from eval_corpus_version`;
      return (rows[0]?.["v"] as number) ?? 0;
    },

    async recordVersion(version, note) {
      await db()`insert into eval_corpus_version (version, created_at, note) values (${version}, now(), ${note})`;
    },
  };
}

export function createPostgresGitCorpusStore(): GitCorpusStore {
  return {
    async latestFixtures() {
      const rows = await db()`
        select distinct on (id) id, version, kind, fixture, status, origin, decided_by
        from eval_corpus order by id, version desc`;
      return rows.map((r) => ({
        id: r["id"] as string,
        version: r["version"] as number,
        kind: r["kind"] as "positive" | "negative",
        fixture: r["fixture"],
        status: r["status"] as string,
        origin: r["origin"] as string,
        decidedBy: (r["decided_by"] as string | null) ?? null,
      }));
    },

    async insertGitFixture({ id, kind, fixture }) {
      await db()`
        insert into eval_corpus (id, version, kind, fixture, status, origin, observed_at)
        values (${id}, 1, ${kind}, ${db().json(sanitizeJson(fixture as unknown as JSONValue))}, 'approved', 'git_import', now())`;
    },

    async supersedeGitFixture({ id, version, kind, fixture }) {
      return await db().begin(async (tx) => {
        const old = await tx`
          update eval_corpus set status = 'superseded', decided_at = now(), decided_by = 'git_import'
          where id = ${id} and version = ${version} and origin in ('git_import', 'agreement')
            and status = 'approved' and decided_by is null
          returning id`;
        if (!old.length) return false;
        await tx`
          insert into eval_corpus (id, version, kind, fixture, status, origin, observed_at, supersedes)
          values (${id}, ${version + 1}, ${kind}, ${db().json(sanitizeJson(fixture as unknown as JSONValue))}, 'approved', 'git_import', now(), ${version})`;
        return true;
      });
    },
  };
}

export function createPostgresHarvestStore(): HarvestStore {
  return {
    async fixtureIdExists(id) {
      const exists = await db()`select 1 from eval_corpus where id = ${id}`;
      return exists.length > 0;
    },

    async insertHarvestedFixture({ id, version, fixture }) {
      await db()`
        insert into eval_corpus (id, version, kind, fixture, status, origin, source_report, observed_at)
        values (${id}, ${version}, 'positive', ${db().json(sanitizeJson(fixture as unknown as JSONValue))}, 'approved', 'agreement', null, now())`;
    },
  };
}

export function createPostgresAdjudicationStore(): AdjudicationStore {
  return {
    async adjudicatedIds() {
      return (await db()`select id from eval_corpus where id like 'adj-%'`).map(
        (r) => r["id"] as string,
      );
    },

    async insertAdjudicatedPositive({ id, fixture, status, decidedAt, decidedBy }) {
      await db()`insert into eval_corpus (id, version, kind, fixture, status, origin, observed_at, decided_at, decided_by)
            values (${id}, 1, 'positive', ${db().json(sanitizeJson(fixture as unknown as JSONValue))}, ${status}, 'adjudication', now(), ${decidedAt}, ${decidedBy})
            on conflict (id, version) do nothing`;
    },

    async insertAdjudicatedNegative({ id, fixture }) {
      await db()`insert into eval_corpus (id, version, kind, fixture, status, origin, observed_at)
            values (${id}, 1, 'negative', ${db().json(sanitizeJson(fixture as unknown as JSONValue))}, 'pending_fix', 'adjudication', now())
            on conflict (id, version) do nothing`;
    },

    async analystTally() {
      const rows = await db()`
    select status, count(*)::int as n from eval_corpus
    where origin = 'adjudication' and kind = 'positive' and decided_by = 'analyst'
      and status in ('approved', 'rejected')
    group by status`;
      return rows.map((r) => ({ status: r["status"] as string, n: r["n"] as number }));
    },

    async revokeAutonomousApprovals() {
      await db()`
    update eval_corpus set status = 'pending', decided_at = null, decided_by = null
    where origin = 'adjudication' and decided_by = 'autonomous' and status = 'approved'`;
    },
  };
}

export function createPostgresExternalAnswerStore(): ExternalAnswerStore {
  return {
    async externalAnswers() {
      // The latest version of each: a superseded answer that came back is stored as a new one.
      const rows = await db()`
    select * from (
      select distinct on (id) id, status, fixture, observed_at, decided_at, decided_by
      from eval_corpus where origin = 'external' order by id, version desc
    ) latest order by observed_at desc, id`;
      return rows.map((r) => ({
        id: r["id"] as string,
        status: r["status"] as string,
        fixture: r["fixture"],
        observedAt: r["observed_at"] as Date,
        decidedAt: (r["decided_at"] as Date | null) ?? null,
        decidedBy: (r["decided_by"] as string | null) ?? null,
      }));
    },

    async insertExternalAnswer({ id, fixture, decidedBy }) {
      // A new version only where the id is unknown or its latest version was superseded: an answer
      // in force is not doubled, and one the owner rejected never comes back.
      const rows = await db()`
        insert into eval_corpus (id, version, kind, fixture, status, origin, observed_at, decided_at, decided_by)
        select ${id}, coalesce(max(version), 0) + 1, 'positive',
               ${db().json(sanitizeJson(fixture as unknown as JSONValue))}, 'approved', 'external',
               now(), now(), ${decidedBy}
        from eval_corpus where id = ${id}
        having coalesce(bool_and(status = 'superseded'), true)
        on conflict (id, version) do nothing
        returning id`;
      return rows.length > 0;
    },

    async withdrawExternalAnswer(id, status, decidedBy) {
      const rows = await db()`
        update eval_corpus set status = ${status}, decided_at = now(), decided_by = ${decidedBy}
        where id = ${id} and origin = 'external' and status = 'approved'
        returning id`;
      return rows.length > 0;
    },
  };
}
