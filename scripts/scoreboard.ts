/**
 * One set of numbers to hold a change against: what the catalogue holds, and how well the local
 * heuristic reads the stored posts. Read-only, works on a frozen dump so two versions of the code
 * are scored on the same data.
 *
 *   npx tsx scripts/scoreboard.ts --dump <dir> [--out new.json] [--against old.json]
 *   npx tsx scripts/scoreboard.ts --dump <dir> --misses     mismatches on the dev half, as JSON
 *
 * <dir> holds JSON lines: drones.jsonl and candidates.jsonl (the stored documents).
 *
 * The posts are split in two by a hash of their text. `--misses` shows the dev half only: vocabulary
 * fitted to what it prints is judged on the holdout half, which it never saw. The reference is what
 * the stored readings say, less what the verifier rejected, so precision here is agreement with the
 * chain and not truth; compare versions with it, do not quote it as an error rate.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { claimGrade } from "@/entities/drone/claim-review";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Candidate, Drone } from "@/entities/drone/types";
import { detectLanguagePreD0 } from "@/entities/normalization/language-legacy";
import { fnv1a } from "@/shared/contracts/proposals";
import { evaluateHeuristic } from "@/shared/infra/evaluation/evaluate";
import type { EvalMismatch } from "@/shared/infra/evaluation/evaluation-types";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";

const HEADLINE = new Set([
  "range.max",
  "speed.max",
  "endurance.flight",
  "payload.capacity",
  "payload.warhead",
  "weight.launch",
  "weight.mtow",
  "dimension.wingspan",
  "dimension.length",
  "altitude.max",
  "altitude.service_ceiling",
  "range.engagement",
  "range.detection",
]);
const LANGUAGES = ["en", "uk", "ru"] as const;

const flag = (name: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const readLines = <T>(file: string): T[] =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);

/** What the catalogue holds for the systems it is about (unmanned, counter-drone, not yet classed). */
function catalogueNumbers(drones: readonly Drone[]): Record<string, number> {
  const inScope = drones.filter((d) => d.scope !== "other" && !d.mergedInto);
  const n: Record<string, number> = {
    systems: inScope.length,
    "systems with a claim": 0,
    "systems with a headline figure": 0,
    "systems with a confirmed headline figure": 0,
    "systems with 3+ headline figures": 0,
    attributes: 0,
    "attributes with 2+ posts": 0,
    "attribute meanings held under 2+ keys": 0,
    claims: 0,
    "claims verified": 0,
    "claims uncertain": 0,
    "claims rejected": 0,
    "claims confirmed": 0,
  };
  for (const d of inScope) {
    const headline = new Set<string>();
    const confirmed = new Set<string>();
    const keysOf = new Map<string, Set<string>>();
    let claims = 0;
    for (const s of d.specs) {
      const semantic = attributeSemantic(s);
      if (s.claims.length) keysOf.set(semantic, (keysOf.get(semantic) ?? new Set()).add(s.key));
      n["attributes"]!++;
      if (new Set(s.claims.map((c) => c.sourceId ?? c.source)).size > 1)
        n["attributes with 2+ posts"]!++;
      for (const c of s.claims) {
        claims++;
        n["claims"]!++;
        const state = c.verification?.state;
        if (state) n[`claims ${state}`]!++;
        const sure = claimGrade(c) === "confirmed";
        if (sure) n["claims confirmed"]!++;
        if (HEADLINE.has(semantic) && state !== "rejected") {
          headline.add(semantic);
          if (sure) confirmed.add(semantic);
        }
      }
    }
    if (claims) n["systems with a claim"]!++;
    if (headline.size) n["systems with a headline figure"]!++;
    if (headline.size >= 3) n["systems with 3+ headline figures"]!++;
    if (confirmed.size) n["systems with a confirmed headline figure"]!++;
    n["attribute meanings held under 2+ keys"]! += [...keysOf].filter(
      ([semantic, keys]) => semantic.includes(".") && keys.size > 1,
    ).length;
  }
  return n;
}

const half = (c: Candidate) =>
  Number.parseInt(fnv1a((c.raw ?? "").replace(/\s+/g, " ").trim().toLowerCase()), 36) % 2
    ? "holdout"
    : "dev";

async function heuristicNumbers(candidates: readonly Candidate[], drones: Drone[]) {
  const n: Record<string, number> = {};
  const misses: EvalMismatch[] = [];
  const language = new Map<string, string>();
  const langOf = (c: Candidate) => {
    const known = language.get(c.raw);
    if (known) return known;
    const l = detectLanguagePreD0(c.raw ?? "");
    language.set(c.raw, l);
    return l;
  };
  // Only a post with a digit can state a figure; the rest cost time and score nothing.
  const readable = candidates.filter((c) => c.status !== "discarded" && /\d/.test(c.raw ?? ""));
  for (const part of ["dev", "holdout"] as const)
    for (const lang of LANGUAGES) {
      const mine = readable.filter((c) => half(c) === part && langOf(c) === lang);
      const report = await evaluateHeuristic(mine, drones, new HeuristicExtractor(1), {
        sampleSize: Number.MAX_SAFE_INTEGER,
        maxMismatchesPerKey: 40,
      });
      const { tp, fp, fn } = report.summary;
      n[`${part} ${lang} posts`] = Object.values(report.stratification.outcome).reduce(
        (a, b) => a + b,
        0,
      );
      n[`${part} ${lang} right`] = tp;
      n[`${part} ${lang} not in reference`] = fp;
      n[`${part} ${lang} missed`] = fn;
      n[`${part} ${lang} systems right`] = report.identity.matchId.tp;
      n[`${part} ${lang} systems wrong`] = report.identity.matchId.fp;
      n[`${part} ${lang} systems missed`] = report.identity.matchId.fn;
      if (part === "dev") misses.push(...report.mismatches);
    }
  return { n, misses };
}

async function main() {
  const dir = flag("--dump");
  if (!dir) throw new Error("--dump <dir> is required");
  const drones = readLines<Drone>(join(resolve(dir), "drones.jsonl"));
  const candidates = readLines<Candidate>(join(resolve(dir), "candidates.jsonl"));
  const heuristic = await heuristicNumbers(candidates, drones);
  if (process.argv.includes("--misses")) {
    console.log(JSON.stringify(heuristic.misses, null, 1));
    return;
  }
  const numbers = { ...catalogueNumbers(drones), ...heuristic.n };
  const against = flag("--against");
  const old = against
    ? (JSON.parse(readFileSync(resolve(against), "utf8")) as Record<string, number>)
    : undefined;
  for (const [k, v] of Object.entries(numbers)) {
    const was = old?.[k];
    const diff = was === undefined || was === v ? "" : `  (${v > was ? "+" : ""}${v - was})`;
    console.log(`${k.padEnd(44)} ${String(v).padStart(6)}${diff}`);
  }
  const out = flag("--out");
  if (out) writeFileSync(resolve(out), `${JSON.stringify(numbers, null, 2)}\n`);
}

await main();
