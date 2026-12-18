/**
 * Dry-run shadow validator for deterministic-21 anaphora & context-window identity resolution.
 *
 * Reads stored drones and source post texts from PostgreSQL (`DATABASE_URL`) or an offline JSON
 * dump (`--file dump.json`), runs `verifyClaim()` and `diagnoseIdentity()` in memory without
 * writing to the database, prints an impact & safety report, and exports a stratified 50-claim
 * audit sample of `uncertain -> verified` transitions to `scripts/output/anaphora-dryrun-sample.csv`.
 * It also exports a sample of every claim that verifies through the one-system-post identity path
 * (`deterministic-24` onward), whatever its stored verdict, to `...-post-path.csv`: the claims that
 * path vouches for now, not only the ones it newly unlocks. Both samples take at most one claim per
 * source post, so one post's figures do not fill the sample and agree with each other, and both
 * are frozen by `--seed`.
 *
 *   npx tsx --env-file=.env.local scripts/verify-anaphora-dryrun.ts
 *   npx tsx scripts/verify-anaphora-dryrun.ts --file dump.json
 *   npx tsx scripts/verify-anaphora-dryrun.ts --file drones.json --posts dispatches.json --sample 50
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ANALYST_SOURCE, claimGrade } from "@/entities/drone/claim-review";
import { catalogueView } from "@/entities/drone/identity-group";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type {
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationKind,
} from "@/entities/drone/types";
import { VERIFIER_VERSION, verifyClaim } from "@/entities/drone/verification";
import {
  diagnoseIdentity,
  type AntecedentBlockReason,
  type IdentityDiagnosis,
} from "@/entities/drone/verification-identity";
import type { DetectedLanguage } from "@/entities/normalization/language";
import { detectLanguagePreD0 } from "@/entities/normalization/language-legacy";
import { fnv1a } from "@/shared/contracts/proposals";

type VerdictState = ClaimVerification["state"];

interface CliOptions {
  file?: string;
  posts?: string;
  out: string;
  sample: number;
  seed: string;
}

interface LoadedData {
  sourceLabel: string;
  drones: Drone[];
  textById: Map<string, string>;
  requestedIds: number;
}

interface UnlockedRow {
  drone: Drone;
  spec: SpecAttribute;
  claim: SpecClaim;
  quote: string;
  text: string | undefined;
  diag: IdentityDiagnosis;
  language: DetectedLanguage;
}

const DEFAULT_OUT = "scripts/output/anaphora-dryrun-sample.csv";
const DEFAULT_SAMPLE = 50;
const DEFAULT_SEED = "anaphora-dryrun-v1";

function parseArgs(argv: readonly string[]): CliOptions {
  if (argv.includes("--apply")) {
    throw new Error("This script is strictly a read-only dry run; --apply is not supported.");
  }
  const readFlag = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag);
    if (idx < 0) return undefined;
    const val = argv[idx + 1];
    if (!val || val.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    return val;
  };
  const sampleRaw = readFlag("--sample");
  const sample = sampleRaw === undefined ? DEFAULT_SAMPLE : Number(sampleRaw);
  if (!Number.isSafeInteger(sample) || sample < 0) {
    throw new Error("--sample must be a non-negative integer");
  }
  const file = readFlag("--file");
  const posts = readFlag("--posts");
  return {
    ...(file ? { file } : {}),
    ...(posts ? { posts } : {}),
    out: readFlag("--out") ?? DEFAULT_OUT,
    sample,
    seed: readFlag("--seed") ?? DEFAULT_SEED,
  };
}

function parseJsonOrJsonl(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  }
}

function unwrapDrones(raw: unknown): Drone[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      return (rec["doc"] ?? rec["data"] ?? rec) as Drone;
    }
    return item as Drone;
  });
}

function addPostEntries(raw: unknown, textById: Map<string, string>): void {
  if (!raw) return;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const row = (rec["doc"] ?? rec["data"] ?? rec) as Record<string, unknown>;
      const id = typeof row["id"] === "string" ? row["id"] : undefined;
      const text = typeof row["text"] === "string" ? row["text"].trim() : "";
      if (id && text) textById.set(id, text);
    }
    return;
  }
  if (typeof raw === "object") {
    for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) textById.set(id, value);
    }
  }
}

function collectSourceIds(drones: readonly Drone[]): string[] {
  const ids = new Set<string>();
  for (const d of drones) {
    for (const s of d.specs) {
      for (const c of s.claims) {
        if (c.sourceId) ids.add(c.sourceId);
      }
    }
  }
  return [...ids];
}

async function loadData(opts: CliOptions): Promise<LoadedData> {
  const textById = new Map<string, string>();
  if (opts.file) {
    const filePath = resolve(opts.file);
    const parsed = parseJsonOrJsonl(readFileSync(filePath, "utf8"));
    let drones: Drone[];
    if (Array.isArray(parsed)) {
      drones = unwrapDrones(parsed);
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      drones = unwrapDrones(obj["drones"]);
      addPostEntries(obj["postTexts"], textById);
      addPostEntries(obj["texts"], textById);
      addPostEntries(obj["dispatches"], textById);
    } else {
      throw new Error(`Unsupported dump format in ${filePath}`);
    }
    if (opts.posts) {
      const postsParsed = parseJsonOrJsonl(readFileSync(resolve(opts.posts), "utf8"));
      addPostEntries(postsParsed, textById);
    }
    const ids = collectSourceIds(drones);
    return { sourceLabel: `file (${opts.file})`, drones, textById, requestedIds: ids.length };
  }

  // Dynamic import as required by FSD architecture.
  const { serverServices } = await import("@/shared/infra/server-services.server");
  const { backend, verification } = serverServices();
  if (!backend.capabilities.sql) {
    throw new Error("DATABASE_URL not set (or pass --file dump.json)");
  }
  const store = await backend.documents();
  const loaded = (await store.load("drones")) ?? [];
  const drones = loaded.map((r) => r.doc as Drone);
  const ids = collectSourceIds(drones);
  if (ids.length) {
    const rows = await verification.postTexts(ids);
    for (const r of rows) {
      if (r.text?.trim()) textById.set(r.id, r.text);
    }
  }
  return { sourceLabel: "PostgreSQL (serverServices)", drones, textById, requestedIds: ids.length };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithSeed<T>(items: readonly T[], seed: string): T[] {
  const arr = [...items];
  const rand = mulberry32(Number.parseInt(fnv1a(seed), 36) || 1);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

/** At most one row per source post, picked by the seed; a row without a post stands alone. */
function onePerPost(rows: readonly UnlockedRow[], seed: string): UnlockedRow[] {
  const seen = new Set<string>();
  return shuffleWithSeed(rows, `${seed}:posts`).filter((r) => {
    const post = r.claim.sourceId;
    if (!post) return true;
    if (seen.has(post)) return false;
    seen.add(post);
    return true;
  });
}

function stratifiedSample(
  rows: readonly UnlockedRow[],
  count: number,
  seed: string,
): UnlockedRow[] {
  if (count <= 0 || rows.length === 0) return [];
  if (rows.length <= count) return shuffleWithSeed(rows, seed);

  const strataOrder: DetectedLanguage[] = ["en", "uk", "ru", "unknown"];
  const groups = new Map<DetectedLanguage, UnlockedRow[]>();
  for (const lang of strataOrder) groups.set(lang, []);
  for (const row of rows) {
    groups.get(row.language)!.push(row);
  }
  const nonEmpty = strataOrder
    .map((lang) => ({ lang, items: shuffleWithSeed(groups.get(lang)!, `${seed}:${lang}`) }))
    .filter((g) => g.items.length > 0);

  const quotas = new Map<DetectedLanguage, number>();
  if (count <= nonEmpty.length) {
    // Fewer samples requested than strata: take proportionally from largest strata first.
    const sorted = [...nonEmpty].sort((a, b) => b.items.length - a.items.length);
    return sorted.slice(0, count).map((g) => g.items[0]!);
  }

  // Reserve 1 per non-empty stratum, then allocate remainder proportionally via largest remainder.
  for (const g of nonEmpty) quotas.set(g.lang, 1);
  const remaining = count - nonEmpty.length;
  const totalOverBase = nonEmpty.reduce((sum, g) => sum + (g.items.length - 1), 0);
  const remainders: { lang: DetectedLanguage; rem: number; cap: number }[] = [];
  let assigned = 0;
  for (const g of nonEmpty) {
    const cap = g.items.length - 1;
    const exact = totalOverBase > 0 ? (remaining * cap) / totalOverBase : 0;
    const extra = Math.min(cap, Math.floor(exact));
    quotas.set(g.lang, 1 + extra);
    assigned += extra;
    remainders.push({ lang: g.lang, rem: exact - extra, cap: cap - extra });
  }
  remainders.sort((a, b) => b.rem - a.rem);
  while (assigned < remaining) {
    let progressed = false;
    for (const r of remainders) {
      if (assigned >= remaining) break;
      if (r.cap > 0) {
        quotas.set(r.lang, (quotas.get(r.lang) ?? 0) + 1);
        r.cap--;
        assigned++;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  const out: UnlockedRow[] = [];
  for (const g of nonEmpty) {
    out.push(...g.items.slice(0, quotas.get(g.lang) ?? 0));
  }
  return out;
}

function csvCell(value: string): string {
  const s = value.replace(/\r?\n/g, " ");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows: readonly UnlockedRow[]): string {
  const header = [
    "drone_name",
    "spec_key",
    "spec_value",
    "quote",
    "resolved_system",
    "preceding_context",
    "source_id",
    "language",
  ].join(",");
  const lines = rows.map((r) =>
    [
      r.drone.name,
      r.spec.key,
      r.claim.raw ?? String(r.claim.value),
      r.quote,
      r.diag.resolvedSystem ?? r.drone.name,
      (r.diag.precedingContext ?? []).join(" | "),
      r.claim.sourceId ?? "",
      r.language,
    ]
      .map(csvCell)
      .join(","),
  );
  return `${[header, ...lines].join("\n")}\n`;
}

function inc<K extends string>(map: Map<K, number>, key: K, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

function sortedEntries<K extends string>(map: ReadonlyMap<K, number>): [K, number][] {
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const data = await loadData(opts);
  const catalog = catalogueView(data.drones);
  const at = new Date().toISOString();

  let totalClaims = 0;
  let analystClaims = 0;
  let machineClaims = 0;
  let withPostText = 0;
  let withoutPostText = 0;
  let baselineFromGrade = 0;

  const baselineCounts = new Map<VerdictState, number>([
    ["verified", 0],
    ["uncertain", 0],
    ["rejected", 0],
  ]);
  const nextCounts = new Map<VerdictState, number>([
    ["verified", 0],
    ["uncertain", 0],
    ["rejected", 0],
  ]);
  const transitions = new Map<string, number>();

  // Uncertain -> verified metrics
  const unlockedRows: UnlockedRow[] = [];
  const postPathRows: UnlockedRow[] = [];
  let unlockedByIdentity = 0;
  const resolutionPaths = new Map<NonNullable<IdentityDiagnosis["resolutionPath"]>, number>();
  let pureAntecedentNoAnchor = 0;
  let pureAntecedentUnusedAnchor = 0;
  const stepHistogram = new Map<string, number>();

  // Remaining uncertain metrics
  let remainedUncertain = 0;
  const remainingUncertainChecks = new Map<VerificationKind, number>();
  let remainingIdentityOnly = 0;
  let remainingIdentityAndOther = 0;
  let remainingOtherChecksOnly = 0;

  // Blocked candidate anaphoric resolutions (across baseline-uncertain unresolved identity checks)
  const blockReasonCounts = new Map<AntecedentBlockReason, number>();
  const allUnresolvedBlockReasonCounts = new Map<AntecedentBlockReason, number>();
  let baselineUncertainIdentityBlockedClaims = 0;

  for (const drone of data.drones) {
    for (const spec of drone.specs) {
      for (const claim of spec.claims) {
        totalClaims++;
        if (claim.source === ANALYST_SOURCE || claim.extractionEngine === "analyst") {
          analystClaims++;
          continue;
        }
        machineClaims++;

        const text = claim.sourceId ? data.textById.get(claim.sourceId) : undefined;
        if (text) withPostText++;
        else withoutPostText++;

        const baseline: VerdictState = claim.verification
          ? claim.verification.state
          : claimGrade(claim) === "confirmed"
            ? "verified"
            : "uncertain";
        if (!claim.verification) baselineFromGrade++;
        inc(baselineCounts, baseline);

        const next = verifyClaim({ drone, spec, claim, text, catalog, at });
        if (!next) continue;
        inc(nextCounts, next.state);
        inc(transitions, `${baseline} -> ${next.state}`);

        const diag = diagnoseIdentity(drone, claim, text, catalog, at, attributeSemantic(spec));
        for (const reason of diag.blockReasons) {
          inc(allUnresolvedBlockReasonCounts, reason);
        }
        if (next.state === "verified" && diag.resolutionPath === "post") {
          const quote = claim.evidence?.trim() || claim.raw?.trim() || "";
          const language = detectLanguagePreD0(text || quote);
          postPathRows.push({ drone, spec, claim, quote, text, diag, language });
        }

        if (baseline === "uncertain" && next.state === "verified") {
          const quote = claim.evidence?.trim() || claim.raw?.trim() || "";
          const language = detectLanguagePreD0(text || quote);
          unlockedRows.push({ drone, spec, claim, quote, text, diag, language });
          if (diag.check.verdict === "pass") unlockedByIdentity++;
          if (diag.resolutionPath) {
            inc(resolutionPaths, diag.resolutionPath);
            if (diag.resolutionPath === "antecedent") {
              if (diag.hasContextAnchor) pureAntecedentUnusedAnchor++;
              else pureAntecedentNoAnchor++;
              const stepBucket =
                (diag.steps ?? 0) >= 5 ? "5+ steps (list/table)" : `${diag.steps} step(s)`;
              inc(stepHistogram, stepBucket);
            }
          }
        } else if (baseline === "uncertain" && next.state === "uncertain") {
          remainedUncertain++;
          const uncertainKinds = next.checks
            .filter((c) => c.applicable && c.verdict === "uncertain")
            .map((c) => c.kind);
          for (const kind of uncertainKinds) inc(remainingUncertainChecks, kind);

          const hasIdentity = uncertainKinds.includes("identity");
          if (hasIdentity && uncertainKinds.length === 1) remainingIdentityOnly++;
          else if (hasIdentity) remainingIdentityAndOther++;
          else remainingOtherChecksOnly++;

          if (diag.blockReasons.length > 0) {
            baselineUncertainIdentityBlockedClaims++;
            for (const reason of diag.blockReasons) inc(blockReasonCounts, reason);
          }
        }
      }
    }
  }

  const sample = stratifiedSample(onePerPost(unlockedRows, opts.seed), opts.sample, opts.seed);
  const outPath = resolve(opts.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, toCsv(sample), "utf8");
  const postPathPosts = onePerPost(postPathRows, opts.seed);
  const postSample = stratifiedSample(postPathPosts, opts.sample, opts.seed);
  const postOut = opts.out.replace(/(\.csv)?$/, "-post-path.csv");
  writeFileSync(resolve(postOut), toCsv(postSample), "utf8");

  const sampleLangs = new Map<DetectedLanguage, number>();
  for (const r of sample) inc(sampleLangs, r.language);

  console.log("=== Anaphora Identity Dry-Run Shadow Evaluation ===");
  console.log(`Source:           ${data.sourceLabel}`);
  console.log(`Verifier version: ${VERIFIER_VERSION}`);
  console.log(
    `Drones loaded:    ${data.drones.length} (${catalog.length} in canonical catalogView)`,
  );
  console.log(`Source post texts:${data.textById.size} / ${data.requestedIds} unique sourceId(s)`);
  console.log("Mode:             READ-ONLY DRY RUN (0 database writes)\n");

  console.log("--- 1. Total Population Breakdown ---");
  console.log(`Total claims scanned:        ${totalClaims}`);
  console.log(`  Analyst claims (skipped):  ${analystClaims}`);
  console.log(
    `  Machine-verifiable claims: ${machineClaims} (with text: ${withPostText}, missing text: ${withoutPostText})`,
  );
  console.log(
    `Baseline verdicts:           verified=${baselineCounts.get("verified")}, uncertain=${baselineCounts.get("uncertain")}, rejected=${baselineCounts.get("rejected")}` +
      (baselineFromGrade ? ` (${baselineFromGrade} fell back to claimGrade)` : ""),
  );
  console.log(
    `Re-computed (${VERIFIER_VERSION}): verified=${nextCounts.get("verified")}, uncertain=${nextCounts.get("uncertain")}, rejected=${nextCounts.get("rejected")}`,
  );
  console.log("State transitions:");
  for (const [k, n] of sortedEntries(transitions)) {
    console.log(`  ${k}: ${n}`);
  }

  console.log("\n--- 2. Impact on Uncertain Claims ---");
  console.log(`Historically uncertain claims:        ${baselineCounts.get("uncertain")}`);
  console.log(
    `  Moved uncertain -> verified:        ${unlockedRows.length} (identity check passed: ${unlockedByIdentity})`,
  );
  console.log(
    `  Moved uncertain -> rejected:        ${transitions.get("uncertain -> rejected") ?? 0}`,
  );
  console.log(`  Remained uncertain:                 ${remainedUncertain}`);
  console.log(`    Still uncertain (identity only):  ${remainingIdentityOnly}`);
  console.log(`    Still uncertain (identity + other): ${remainingIdentityAndOther}`);
  console.log(`    Uncertain on other checks only:   ${remainingOtherChecksOnly}`);
  console.log("  Remaining uncertain by check kind:");
  for (const [kind, n] of sortedEntries(remainingUncertainChecks)) {
    console.log(`    ${kind}: ${n}`);
  }

  console.log("\n--- 3. Blocked / Rejected Candidate Anaphoric Resolutions ---");
  console.log(
    `Baseline-uncertain unresolved identity claims inspected: ${baselineUncertainIdentityBlockedClaims}`,
  );
  console.log(
    `  Blocked by competitor drone (blockedBy / competitor): ${blockReasonCounts.get("competitor") ?? 0} (all claims: ${allUnresolvedBlockReasonCounts.get("competitor") ?? 0})`,
  );
  console.log(
    `  Blocked by distance/sentence limit (>4 sent / >8 lines): ${blockReasonCounts.get("distance_limit") ?? 0} (all claims: ${allUnresolvedBlockReasonCounts.get("distance_limit") ?? 0})`,
  );
  console.log(
    `  Blocked by discourse shift (DISQUALIFYING_SHIFT):     ${blockReasonCounts.get("disqualifying_shift") ?? 0} (all claims: ${allUnresolvedBlockReasonCounts.get("disqualifying_shift") ?? 0})`,
  );
  console.log(
    `  Stopped at non-walkable sentence:                     ${blockReasonCounts.get("non_walkable") ?? 0} (all claims: ${allUnresolvedBlockReasonCounts.get("non_walkable") ?? 0})`,
  );
  console.log(
    `  Reached start / no preceding context:                 ${blockReasonCounts.get("no_preceding") ?? 0} (all claims: ${allUnresolvedBlockReasonCounts.get("no_preceding") ?? 0})`,
  );
  console.log(
    `  Not a continuation sentence:                          ${blockReasonCounts.get("not_continuation") ?? 0} (all claims: ${allUnresolvedBlockReasonCounts.get("not_continuation") ?? 0})`,
  );

  console.log("\n--- 4. Purity of Resolution (uncertain -> verified) ---");
  console.log(
    `  Pure deterministic antecedent traversal (resolveAntecedent): ${resolutionPaths.get("antecedent") ?? 0} (no contextAnchor: ${pureAntecedentNoAnchor}, unused contextAnchor: ${pureAntecedentUnusedAnchor})`,
  );
  console.log(
    `  Resolved via contextAnchor:                                  ${resolutionPaths.get("context_anchor") ?? 0}`,
  );
  console.log(
    `  Resolved directly in evidence sentence:                      ${resolutionPaths.get("direct") ?? 0}`,
  );
  console.log(
    `  Resolved by a post naming this system and no other:          ${resolutionPaths.get("post") ?? 0}`,
  );
  if (stepHistogram.size > 0) {
    console.log("  Antecedent step-depth distribution:");
    for (const [bucket, n] of [...stepHistogram.entries()].sort((a, b) =>
      a[0].localeCompare(b[0]),
    )) {
      console.log(`    ${bucket}: ${n}`);
    }
  }

  console.log("\n--- 5. Audit Sample Export ---");
  console.log(
    `Wrote ${sample.length} sample row(s) (from ${unlockedRows.length} unlocked) to: ${opts.out}`,
  );
  console.log(
    `  By language: ${(["en", "uk", "ru", "unknown"] as const).map((l) => `${l}=${sampleLangs.get(l) ?? 0}`).join(", ")}`,
  );
  console.log(
    `Wrote ${postSample.length} sample row(s) of the one-system-post path (${postPathRows.length} claims verified through it, from ${postPathPosts.length} post(s)) to: ${postOut}`,
  );
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => process.exit());
}
