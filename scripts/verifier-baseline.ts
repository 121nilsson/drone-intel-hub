/**
 * Rewrites src/test/fixtures/verifier-known-answers.baseline.json, the only writer of that file.
 * It builds the known answers (src/shared/infra/evaluation/verifier-known-answers.ts), runs the
 * verifier on each, and writes the result unless that would make the verifier more lenient: a
 * wrong case caught at the baseline that verifies now, an invariant case that verifies, a caught
 * wrong case that is no longer built while its right case is still verified (one the verifier
 * now holds may go), an invariant that is no longer built, a case that changes kind, or a
 * new leak whose right case the verifier changed its mind about (see `decideBaseline`). Then it
 * exits 1, lists the cases and writes nothing. Removing or renaming a mutation on purpose is an
 * edit of the baseline file by hand, so that the review of the change sees it.
 *
 *   npm run verifier:baseline
 *   npm run verifier:baseline -- --init     (no baseline yet: every leak becomes a known leak)
 *
 * A missing, unreadable or empty baseline is an error, not a first baseline: a deleted file must
 * not turn every leak into a known one.
 *
 * Right cases changing state are written freely: that is a stricter rule's cost, and it shows as
 * the diff of the file in the PR.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { format, resolveConfig } from "prettier";
import type { Drone } from "@/entities/drone/types";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";
import { decideBaseline, parseBaseline } from "@/shared/infra/evaluation/verifier-baseline";
import {
  buildKnownAnswerCases,
  evaluateCases,
  fixturePrefix,
} from "@/shared/infra/evaluation/verifier-known-answers";

const FIXTURES = resolve("src/test/fixtures");
const FILE = resolve(FIXTURES, "verifier-known-answers.baseline.json");

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;

async function main() {
  const fixtures = readJson<EvalFixture[]>(resolve(FIXTURES, "eval-corpus.json"));
  const catalog = readJson<Drone[]>(resolve(FIXTURES, "eval-catalog.json"));
  const existing = parseBaseline(existsSync(FILE) ? readFileSync(FILE, "utf8") : undefined);
  if (!existing && !process.argv.includes("--init")) {
    console.error(
      `The baseline ${FILE} is missing, unreadable or has no cases. It was not rewritten: a first baseline accepts every leak as known. If this is the first one, run with --init.`,
    );
    process.exitCode = 1;
    return;
  }
  const results = evaluateCases(buildKnownAnswerCases(fixtures, catalog), catalog);
  const decision = decideBaseline(
    process.argv.includes("--init") ? undefined : existing,
    results,
    new Set(fixtures.map((f) => fixturePrefix(f.id))),
  );
  if (!decision.ok) {
    console.error(
      `Refused, the baseline was not written: the verifier got more lenient, or a caught case was lost.\n${decision.refusals.map((r) => `  ${r.message}`).join("\n")}\n` +
        "Fix the verifier. A leak added by hand, or a mutation removed or renamed by hand, is a change the review of the PR has to see.",
    );
    process.exitCode = 1;
    return;
  }
  const json = JSON.stringify({
    about:
      "Written by npm run verifier:baseline and checked by src/test/verifier-known-answers.test.ts. A wrong case with knownLeak is a gap the verifier has today.",
    cases: decision.next,
  });
  const text = await format(json, {
    ...(await resolveConfig(FILE)),
    parser: "json",
    filepath: FILE,
  });
  writeFileSync(FILE, text, "utf8");
  const leaks = decision.next.filter((e) => e.knownLeak).length;
  console.log(
    `Wrote ${decision.next.length} case(s), ${leaks} known leak(s): ${decision.changes.join(", ") || "no change"}.`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
