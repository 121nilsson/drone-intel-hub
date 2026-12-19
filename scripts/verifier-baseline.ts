/**
 * Rewrites src/test/fixtures/verifier-known-answers.baseline.json, the only writer of that file.
 * It builds the known answers (src/shared/infra/evaluation/verifier-known-answers.ts), runs the
 * verifier on each, and writes the result unless that would make the verifier more lenient: a
 * wrong case caught at the baseline that verifies now, an invariant case that verifies, or a new
 * leak whose right case the verifier only started to accept (see `decideBaseline`). Then it exits
 * 1, lists the cases and writes nothing.
 *
 *   npm run verifier:baseline
 *
 * Right cases changing state are written freely: that is a stricter rule's cost, and it shows as
 * the diff of the file in the PR.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { format, resolveConfig } from "prettier";
import type { Drone } from "@/entities/drone/types";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";
import { decideBaseline, type BaselineEntry } from "@/shared/infra/evaluation/verifier-baseline";
import {
  buildKnownAnswerCases,
  evaluateCases,
} from "@/shared/infra/evaluation/verifier-known-answers";

const FIXTURES = resolve("src/test/fixtures");
const FILE = resolve(FIXTURES, "verifier-known-answers.baseline.json");

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;

async function main() {
  const fixtures = readJson<EvalFixture[]>(resolve(FIXTURES, "eval-corpus.json"));
  const catalog = readJson<Drone[]>(resolve(FIXTURES, "eval-catalog.json"));
  const existing = existsSync(FILE) ? readJson<{ cases: BaselineEntry[] }>(FILE).cases : undefined;
  const results = evaluateCases(buildKnownAnswerCases(fixtures, catalog), catalog);
  const decision = decideBaseline(existing, results);
  if (!decision.ok) {
    console.error(
      `Refused: the verifier got more lenient. The baseline was not written.\n${decision.refusals.map((r) => `  ${r.message}`).join("\n")}\n` +
        "Fix the verifier. A leak added by hand is a more lenient verifier, which only its owner accepts.",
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
