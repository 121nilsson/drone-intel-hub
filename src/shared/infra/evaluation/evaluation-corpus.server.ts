import { canonicalJsonStringify } from "@/entities/drone/claim-fingerprint";
import type { LatestFixtureRow } from "@/shared/contracts/evaluation-repo";
import { sanitizeJson } from "@/shared/infra/json-sanitize";
import { serverServices } from "@/shared/infra/server-services.server";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation";
import fs from "node:fs";
import path from "node:path";

/**
 * One seed for every run, on purpose: the sample must be the same sample, or a trend line compares
 * two different corpora and calls the difference progress. Stored with each report so a report can
 * be reproduced. The corpus version is what changes over time.
 */
export const EVAL_SEED = 1;

/**
 * The corpus version a run is pinned to, read before its report is stored. Storing a constant
 * instead would let a metric move caused by corpus growth (harvest added fixtures) read as a
 * heuristic change, because the trend compares consecutive reports. 0 means nothing is harvested
 * yet, which is a true statement about the corpus.
 */
export async function pinnedCorpusVersion(): Promise<number> {
  return serverServices().evaluation.pinnedVersion();
}

export interface GitImportResult {
  imported: number;
  /** Fixtures whose file answer changed: stored as a new version. */
  updated: number;
  skipped: number;
  /** Ids still in force from git that neither file holds any more. Left as they are. */
  removed: string[];
}

/** jsonb reorders keys and storage sanitizes text, so both sides go through the same form. */
const comparable = (fixture: unknown) => canonicalJsonStringify(sanitizeJson(fixture));

/**
 * Brings eval_corpus up to the git corpus files (origin=git_import, status=approved). A fixture
 * corrected in git supersedes the imported one, so nothing keeps grading against the old answer.
 * So does one that differs from a harvested (agreement) answer: that is the system's own, the file's
 * was read against the post. A version a person decided, one of any other origin, and a rejected
 * one are never touched.
 */
export async function importGitCorpus(): Promise<GitImportResult> {
  const { backend, evaluation } = serverServices();
  const result: GitImportResult = { imported: 0, updated: 0, skipped: 0, removed: [] };
  if (!backend.capabilities.sql) return result;
  const files = [
    { path: "src/test/fixtures/eval-corpus.json", kind: "positive" as const },
    { path: "src/test/fixtures/eval-mismatches.json", kind: "negative" as const },
  ];
  const latest = new Map((await evaluation.latestFixtures()).map((r) => [r.id, r]));
  const undecided = (r: LatestFixtureRow) => r.status === "approved" && r.decidedBy === null;
  const inFiles = new Set<string>();
  let filesRead = 0;
  for (const { path: p, kind } of files) {
    const full = path.resolve(process.cwd(), p);
    if (!fs.existsSync(full)) continue;
    filesRead++;
    for (const fx of JSON.parse(fs.readFileSync(full, "utf8")) as EvalFixture[]) {
      inFiles.add(fx.id);
      const row = latest.get(fx.id);
      if (!row) {
        await evaluation.insertGitFixture({ id: fx.id, kind, fixture: fx });
        result.imported++;
      } else if (
        undecided(row) &&
        (row.origin === "git_import" || row.origin === "agreement") &&
        (row.kind !== kind || comparable(row.fixture) !== comparable(fx)) &&
        (await evaluation.supersedeGitFixture({
          id: fx.id,
          version: row.version,
          kind,
          fixture: fx,
        }))
      ) {
        result.updated++;
      } else {
        result.skipped++;
      }
    }
  }
  // With a file missing, its ids would all read as removed.
  if (filesRead === files.length)
    result.removed = [...latest.values()]
      .filter((r) => r.origin === "git_import" && undecided(r) && !inFiles.has(r.id))
      .map((r) => r.id);
  return result;
}
