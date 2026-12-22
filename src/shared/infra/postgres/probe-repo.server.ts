import type { ProbeRepo, ProbeRow } from "@/shared/contracts/probe-repo";
import { db } from "@/shared/infra/postgres/db.server";

interface Row {
  run_id: string;
  probed_at: Date;
  fixture_id: string;
  fixture_kind: string;
  language: string;
  route: string;
  outcome: string;
  check_kind: string;
  family: string;
  semantic: string | null;
  expected: string;
  got: string | null;
  result: string;
  detail: string | null;
  pipeline?: string | null;
  check_digest?: string | null;
  prediction?: number | null;
}

const toRow = (r: Row): ProbeRow => ({
  runId: r.run_id,
  probedAt: r.probed_at.toISOString(),
  fixtureId: r.fixture_id,
  fixtureKind:
    r.fixture_kind === "negative" ||
    r.fixture_kind === "mutation" ||
    r.fixture_kind === "seed" ||
    r.fixture_kind === "external"
      ? r.fixture_kind
      : "positive",
  language: r.language,
  route: r.route,
  outcome: r.outcome,
  kind: r.check_kind as ProbeRow["kind"],
  family: r.family,
  ...(r.semantic ? { semantic: r.semantic } : {}),
  expected: r.expected,
  ...(r.got ? { got: r.got } : {}),
  result: r.result as ProbeRow["result"],
  ...(r.detail ? { detail: r.detail } : {}),
  ...(r.pipeline ? { pipeline: r.pipeline } : {}),
  ...(r.check_digest ? { checkDigest: r.check_digest } : {}),
  ...(r.prediction !== null && r.prediction !== undefined
    ? { prediction: Number(r.prediction) }
    : {}),
});

/** PostgreSQL adapter for ProbeRepo (`probe_results`, migration 039). */
export function createPostgresProbeRepo(): ProbeRepo {
  return {
    async record(rows) {
      if (!rows.length) return;
      await db()`insert into probe_results ${db()(
        rows.map((r) => ({
          pipeline: r.pipeline ?? null,
          check_digest: r.checkDigest ?? null,
          prediction: r.prediction ?? null,
          run_id: r.runId,
          probed_at: r.probedAt,
          fixture_id: r.fixtureId,
          fixture_kind: r.fixtureKind,
          language: r.language,
          route: r.route,
          outcome: r.outcome,
          check_kind: r.kind,
          family: r.family,
          semantic: r.semantic ?? null,
          expected: r.expected,
          got: r.got ?? null,
          result: r.result,
          detail: r.detail ?? null,
        })),
      )}`;
    },

    async since(days) {
      const rows = await db()<Row[]>`
        select run_id, probed_at, fixture_id, fixture_kind, language, route, outcome, check_kind,
               family, semantic, expected, got, result, detail, check_digest
          from probe_results
         where probed_at >= now() - make_interval(days => ${days})
         order by probed_at desc, id desc`;
      return rows.map(toRow);
    },

    async graded(days) {
      const rows = await db()<Row[]>`
        select run_id, probed_at, fixture_id, fixture_kind, language, route, outcome, check_kind,
               family, semantic, expected, got, result, detail, pipeline, check_digest
          from probe_results
         where probed_at >= now() - make_interval(days => ${days})
           and fixture_kind <> 'seed'
           and pipeline is not null
           and (check_kind = 'error' or check_digest is not null)
         order by probed_at desc, id desc`;
      return rows.map(toRow);
    },

    async lastProbed() {
      const rows = await db()<{ fixture_id: string; at: Date }[]>`
        select fixture_id, max(probed_at) as at from probe_results group by fixture_id`;
      return new Map(rows.map((r) => [r.fixture_id, r.at.toISOString()]));
    },

    async prune(days) {
      const r = await db()`delete from probe_results
                            where probed_at < now() - make_interval(days => ${days})`;
      return r.count;
    },
  };
}
