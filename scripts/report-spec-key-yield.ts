/**
 * Dry run: what the spec-key loops would do to a catalogue, without a model and without writing.
 *
 * Reads the drones from PostgreSQL (DATABASE_URL) or from a JSON file, and prints:
 *  - how many keys no rule maps, and how many the spelling loop would map (plain and scoped);
 *  - how many keys a model would be asked about, and an upper bound on what it could map: for each
 *    such key, the measurements whose data gate (modelMappingFit) passes at all. A key no
 *    measurement passes cannot be mapped whatever a model says; a key with exactly one is the
 *    easy case; several means the model's choice matters;
 *  - how many calls that is, and the size of the key hint the extraction prompt would carry.
 *
 *   npx tsx --env-file=.env.local scripts/report-spec-key-yield.ts
 *   npx tsx scripts/report-spec-key-yield.ts --file dump.json
 *
 * The file is a JSON array of drones, or of rows with the drone under `doc` or `data`.
 */
import { readFileSync } from "node:fs";
import type { Drone } from "@/entities/drone/types";
import {
  keyMappingCandidates,
  measurementVocabulary,
  modelMappingFit,
  preferredKeys,
  unmappedKeyRows,
} from "@/entities/drone/spec-key-healing";
import {
  KEYS_PER_REVIEW,
  choosableMeasurements,
  nextReviewKeys,
} from "@/entities/drone/spec-key-review";

async function load(): Promise<Drone[]> {
  const at = process.argv.indexOf("--file");
  if (at >= 0) {
    const rows = JSON.parse(readFileSync(process.argv[at + 1]!, "utf8")) as Record<
      string,
      unknown
    >[];
    return rows.map((r) => (r["doc"] ?? r["data"] ?? r) as Drone);
  }
  // Imported here, not at the top: a *.server.ts module may only be loaded by a server entry.
  const { serverServices } = await import("@/shared/infra/server-services.server");
  const { backend } = serverServices();
  if (!backend.capabilities.sql) throw new Error("DATABASE_URL not set (or pass --file dump.json)");
  const store = await backend.documents();
  return ((await store.load("drones")) ?? []).map((d) => d.doc as Drone);
}

const sample = (xs: string[], n = 8) => xs.slice(0, n).join(", ") + (xs.length > n ? ", ..." : "");

async function main() {
  const drones = await load();
  const { byKey } = unmappedKeyRows(drones);
  const claimsOf = (k: string) => byKey.get(k)!.flatMap((r) => r.claims);
  const withClaims = [...byKey.keys()].filter((k) => claimsOf(k).length >= 2);
  console.log(`entries: ${drones.length}`);
  console.log(
    `keys no rule or mapping places: ${byKey.size} (${withClaims.length} with 2+ claims)`,
  );

  const spelling = keyMappingCandidates(drones);
  const passing = spelling.filter((c) => c.pass);
  const scoped = passing.filter((c) => c.scope);
  console.log(
    `\nspelling loop: ${spelling.length} candidate(s), ${passing.length} pass (${scoped.length} with a scope)`,
  );
  for (const c of passing.slice(0, 15))
    console.log(
      `  ${c.key} -> ${c.semantic}${c.scope ? ` [${c.scope}]` : ""}  (${c.support.claims} claims)`,
    );
  const failing = spelling.filter((c) => !c.pass);
  if (failing.length)
    console.log(
      `  failing: ${sample(
        failing.map((c) => `${c.key} (${c.reasons.join("; ")})`),
        5,
      )}`,
    );

  const askable = nextReviewKeys(drones, new Map(), Number.MAX_SAFE_INTEGER);
  const vocabulary = measurementVocabulary(drones);
  const measurements = choosableMeasurements(drones);
  let none = 0;
  let one = 0;
  let several = 0;
  const easy: string[] = [];
  const ambiguous: string[] = [];
  for (const k of askable) {
    const fits = measurements.filter(
      (m) => modelMappingFit(k.key, m.semantic, claimsOf(k.key), vocabulary).fits,
    );
    if (!fits.length) none++;
    else if (fits.length === 1) {
      one++;
      easy.push(`${k.key} -> ${fits[0]!.semantic}`);
    } else {
      several++;
      ambiguous.push(`${k.key} -> ${fits.map((f) => f.semantic).join(" | ")}`);
    }
  }
  console.log(
    `\nmodel review: ${askable.length} key(s) would be asked about, in ${Math.ceil(askable.length / KEYS_PER_REVIEW)} call(s) of ${KEYS_PER_REVIEW}`,
  );
  console.log(
    `  upper bound on what the data gate lets through: ${one + several} of ${askable.length}`,
  );
  console.log(`    no measurement passes (cannot map): ${none}`);
  console.log(`    exactly one measurement passes:      ${one}  e.g. ${sample(easy, 6)}`);
  console.log(`    several pass (the model's choice):   ${several}  e.g. ${sample(ambiguous, 4)}`);

  const hint = preferredKeys(drones);
  console.log(`\nextraction key hint: ${hint.length} key(s), ${hint.join(", ").length} characters`);
  console.log(sample(hint, 20));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
