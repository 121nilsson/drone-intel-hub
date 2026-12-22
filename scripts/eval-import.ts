/**
 * The git corpus import from the command line: the same code the nightly rule job runs.
 *
 *   npx tsx --env-file=.env.local scripts/eval-import.ts
 */
import { importGitCorpus } from "@/shared/infra/evaluation/evaluation-corpus.server";

process.env["DATABASE_URL"] ||= "postgres://droneint:droneint@127.0.0.1:5435/droneint";

const { imported, updated, skipped, removed } = await importGitCorpus();
console.log(`imported ${imported}, updated ${updated}, skipped ${skipped}`);
if (removed.length) console.log(`no longer in git, left in the database: ${removed.join(", ")}`);
// The pool would keep the process alive.
process.exit(0);
