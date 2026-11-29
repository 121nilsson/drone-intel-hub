/**
 * D5 step B: derive FrameRow candidates, dispositions and quarantine from A only.
 *
 *   npx tsx scripts/d5-transform.ts --in <A dir> --out <B dir> --e2-root <allowed root>
 *
 * No database import, no connection and no source mutation. The default fail-closed profile
 * accepts no publication time and no content hash without a versioned proof.
 */
import { readFlags } from "../src/entities/normalization/semantic-eval/cli-args";
import { readAFiles, refuseIfNotEmpty, writeBFiles } from "./lib/d5-shared";
import { transformA } from "./lib/d5-transform";
import { FAIL_CLOSED_PROFILE } from "./lib/d5-types";
import { checkE2OutputPath } from "./lib/e2-output-guard";

function refuse(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

const flags = readFlags(process.argv.slice(2), {
  "--in": "",
  "--out": "",
  "--e2-root": "",
  "--profile": FAIL_CLOSED_PROFILE.version,
});
if (!flags.ok) refuse(flags.reason);
const v = flags.values;
for (const required of ["--in", "--out", "--e2-root"] as const) {
  if (v[required].length === 0) refuse(`${required} is required`);
}
if (v["--profile"] !== FAIL_CLOSED_PROFILE.version) {
  refuse(`unknown transformation profile ${v["--profile"]}`);
}

const guardError = checkE2OutputPath(v["--e2-root"], v["--out"], "dir");
if (guardError !== undefined) refuse(guardError);
const notEmpty = refuseIfNotEmpty(v["--out"]);
if (notEmpty !== undefined) refuse(notEmpty);

try {
  const a = readAFiles(v["--in"]);
  const b = transformA(a, FAIL_CLOSED_PROFILE);
  writeBFiles(v["--out"], b);
  process.stdout.write(
    `B transformed: ${b.manifest.candidateCount} candidates, ${b.manifest.excludedCount} excluded, ` +
      `${b.manifest.quarantinedCount} quarantined, written to ${v["--out"]}\n`,
  );
} catch (e) {
  refuse(`refused: ${(e as Error).message}`);
}
