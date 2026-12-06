/**
 * Dry run: which stored `verified` claims the statement check (statement-check.ts) would turn
 * uncertain. Reads a JSON-lines dump of the drones table (one document per line) and writes
 * nothing. The passage is the claim's own quote, a little narrower than the sentence the verifier
 * reads, so this undercounts rather than overcounts.
 *
 *   npx tsx scripts/report-statement-check.ts drones.jsonl
 */
import { readFileSync } from "node:fs";
import type { Drone } from "@/entities/drone/types";
import { statementVerdict } from "@/entities/drone/statement-check";

const file = process.argv[2];
if (!file) throw new Error("usage: report-statement-check.ts <drones.jsonl>");
const drones = readFileSync(file, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l) as Drone);

let verified = 0;
const flipped: { drone: string; key: string; value: string; why: string }[] = [];
for (const d of drones)
  for (const spec of d.specs)
    for (const claim of spec.claims) {
      if (claim.verification?.state !== "verified") continue;
      verified++;
      const value = String(claim.raw ?? claim.value ?? "");
      const v = statementVerdict(spec, value, claim.evidence ?? value);
      if (v.applicable) flipped.push({ drone: d.name, key: spec.key, value, why: v.detail });
    }
const byKey = new Map<string, number>();
for (const f of flipped) byKey.set(f.key, (byKey.get(f.key) ?? 0) + 1);
console.log(`verified claims: ${verified}; would become uncertain: ${flipped.length}`);
console.log(
  [...byKey]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([k, n]) => `${k}: ${n}`)
    .join(", "),
);
for (const f of flipped.sort(() => Math.random() - 0.5).slice(0, 30))
  console.log(`- ${f.drone} | ${f.key} | ${f.value.slice(0, 70)} | ${f.why.slice(0, 90)}`);
