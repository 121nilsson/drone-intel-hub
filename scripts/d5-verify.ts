/**
 * D5 step C: verify A and B without touching the database.
 *
 *   npx tsx scripts/d5-verify.ts --a <A dir> --b <B dir>
 *
 * Replays the transformation into memory, compares exact bytes, checks manifests, ordering,
 * accounting and locator traceability. Nothing is rewritten. Exit 2 on any finding.
 */
import { readFlags } from "../src/entities/normalization/semantic-eval/cli-args";
import { readAFiles, readBFiles } from "./lib/d5-shared";
import { FAIL_CLOSED_PROFILE, profileForVersion } from "./lib/d5-types";
import { verifyD5 } from "./lib/d5-verify";

function refuse(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

const flags = readFlags(process.argv.slice(2), { "--a": "", "--b": "" });
if (!flags.ok) refuse(flags.reason);
const v = flags.values;
for (const required of ["--a", "--b"] as const) {
  if (v[required].length === 0) refuse(`${required} is required`);
}

try {
  const a = readAFiles(v["--a"]);
  const b = readBFiles(v["--b"]);
  const profile = profileForVersion(b.manifest.transformationVersion);
  if (profile === undefined) {
    refuse(`unsupported transformation version ${b.manifest.transformationVersion}`);
  }
  const issues = verifyD5(a, b, profile ?? FAIL_CLOSED_PROFILE);
  if (issues.length > 0) refuse(`verification failed:\n- ${issues.join("\n- ")}`);
  process.stdout.write(`D5 verification passed: ${b.manifest.occurrenceCount} occurrences\n`);
} catch (e) {
  refuse(`refused: ${(e as Error).message}`);
}
