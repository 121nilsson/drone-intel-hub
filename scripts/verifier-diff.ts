/**
 * What a change to the verifier does to the stored catalogue, before it is merged or backfilled.
 *
 * Reads stored drones and source post texts from PostgreSQL (`DATABASE_URL`) or an offline JSON
 * dump (`--file dump.json`), verifies every claim again with the current code in memory, and sets
 * the stored verdict beside the new one. Writes nothing to the database, only the CSV samples. It
 * is the measurement against real claims; the gate that runs in CI is the known-answer test
 * (src/test/verifier-known-answers.test.ts), which says nothing about how often a change matters.
 *
 * What the gate does not cover: its constructed errors are about identity (a figure about another
 * subject filed under this system). The wrong post-path verdicts found in real data so far were
 * statement errors (an advance payment, a production timeline, a delivery year, a target), which no
 * identity mutation builds. The sample this script draws from the changed cells is what finds that
 * kind.
 *
 * It prints the stored-to-new transition matrix (verified, uncertain, rejected), overall and per
 * identity rule of the new verdict (the branch of the identity check that made it: the four pass
 * paths, and also each way it ends uncertain or failed), per deciding rule (`decidedBy`), language
 * and attribute family, and warns when the stored verdicts are of mixed verifier versions. It
 * exports a stratified sample (by language) of the claims in every changed cell, and, for each
 * `--path`, a sample of every claim that verifies through that identity path (or ends in that
 * identity rule, or is decided by that rule) whatever its stored verdict: the claims the path
 * vouches for now, not only the ones it newly unlocks. Samples take at most one claim per source post, so one
 * post's figures do not fill them and agree with each other, and are frozen by `--seed`.
 *
 *   npx tsx --env-file=.env.local scripts/verifier-diff.ts
 *   npx tsx scripts/verifier-diff.ts --file dump.json
 *   npx tsx scripts/verifier-diff.ts --file drones.json --posts dispatches.json --sample 30
 *   npx tsx scripts/verifier-diff.ts --file dump.json --path post,antecedent --seed 7
 *   npx tsx scripts/verifier-diff.ts --file dump.json --path identity.subject_shift,bounds.outside
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attributeFamily } from "@/entities/drone/audit";
import { ANALYST_SOURCE, claimGrade } from "@/entities/drone/claim-review";
import { catalogueView } from "@/entities/drone/identity-group";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type {
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationCheck,
} from "@/entities/drone/types";
import { VERIFIER_VERSION, verifyClaim } from "@/entities/drone/verification";
import { diagnoseIdentity, type IdentityDiagnosis } from "@/entities/drone/verification-identity";
import { VERIFIER_RULES, type VerifierRule } from "@/entities/drone/verification-rules";
import type { DetectedLanguage } from "@/entities/normalization/language";
import { detectLanguagePreD0 } from "@/entities/normalization/language-legacy";
import { fnv1a } from "@/shared/contracts/proposals";

type VerdictState = ClaimVerification["state"];
type Path = NonNullable<IdentityDiagnosis["resolutionPath"]>;

const STATES: readonly VerdictState[] = ["verified", "uncertain", "rejected"];
const PATHS: readonly Path[] = ["direct", "context_anchor", "antecedent", "post"];

/** The rule the identity check of each pass path carries (verification-rules.ts). */
const PATH_RULE: Record<Path, VerifierRule> = {
  direct: "identity.direct",
  context_anchor: "identity.anchor",
  antecedent: "identity.antecedent",
  post: "identity.post",
};
const PASS_RULES: readonly VerifierRule[] = Object.values(PATH_RULE);

/** What `--path` accepts: a pass path, or any rule by its name. */
const isSampleToken = (t: string) =>
  PATHS.includes(t as Path) || (VERIFIER_RULES as readonly string[]).includes(t);
const ruleOfToken = (t: string): VerifierRule =>
  PATHS.includes(t as Path) ? PATH_RULE[t as Path] : (t as VerifierRule);

interface CliOptions {
  file?: string;
  posts?: string;
  out: string;
  /** Claims sampled from each changed cell, and from each path's passes. */
  sample: number;
  seed: string;
  /** Pass paths or rules, as typed. */
  paths: string[];
}

interface LoadedData {
  sourceLabel: string;
  drones: Drone[];
  textById: Map<string, string>;
  requestedIds: number;
}

/** One claim the old and the new verdict could be set beside. */
interface Row {
  drone: Drone;
  spec: SpecAttribute;
  claim: SpecClaim;
  quote: string;
  text: string | undefined;
  stored: VerdictState;
  storedVersion: string;
  next: ClaimVerification;
  diag: IdentityDiagnosis;
  /** The rule of the identity check of the new verdict; "none" for a verdict without one. */
  identityRule: VerifierRule | "none";
  language: DetectedLanguage;
  family: string;
}

const DEFAULT_OUT = "scripts/output/verifier-diff-sample.csv";
const DEFAULT_SAMPLE = 30;
const DEFAULT_SEED = "verifier-diff-v1";

const USAGE = `Usage: tsx scripts/verifier-diff.ts [--file dump.json] [--posts posts.json]
  [--sample N] [--seed S] [--path post,identity.subject_shift] [--out file.csv]

Read-only: verifies every stored claim again with the current code and compares the verdicts.
  --file     JSON or JSON-lines dump of the drones (default: DATABASE_URL)
  --posts    JSON or JSON-lines dump of the posts ({ id, text }) for a dump without them
  --sample   claims per changed cell, and per path (default ${DEFAULT_SAMPLE})
  --seed     freezes which claims are sampled (default ${DEFAULT_SEED})
  --path     what to sample besides the changed cells (default post): a pass path
             (${PATHS.join(", ")}), whose verified claims are sampled, or a rule by its name
             (identity.subject_shift, bounds.outside, ...), whose claims are sampled whatever
             their state: those whose identity check ends in it, or, for another kind, those it
             decided (decidedBy)
  --out      the changed-cell sample (default ${DEFAULT_OUT}); a path's goes beside it`;

function parseArgs(argv: readonly string[]): CliOptions {
  if (argv.includes("--apply")) {
    throw new Error("This script is strictly read-only; --apply is not supported.");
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
  const paths = (readFlag("--path") ?? "post").split(",").map((p) => p.trim());
  const unknown = paths.filter((p) => !isSampleToken(p));
  if (unknown.length)
    throw new Error(`--path: unknown identity path or rule ${unknown.join(", ")}`);
  const file = readFlag("--file");
  const posts = readFlag("--posts");
  return {
    ...(file ? { file } : {}),
    ...(posts ? { posts } : {}),
    out: readFlag("--out") ?? DEFAULT_OUT,
    sample,
    seed: readFlag("--seed") ?? DEFAULT_SEED,
    paths,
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
function onePerPost(rows: readonly Row[], seed: string): Row[] {
  const seen = new Set<string>();
  return shuffleWithSeed(rows, `${seed}:posts`).filter((r) => {
    const post = r.claim.sourceId;
    if (!post) return true;
    if (seen.has(post)) return false;
    seen.add(post);
    return true;
  });
}

/** `count` rows spread over the languages: one from each first, the rest in proportion. */
function stratifiedSample(rows: readonly Row[], count: number, seed: string): Row[] {
  if (count <= 0 || rows.length === 0) return [];
  if (rows.length <= count) return shuffleWithSeed(rows, seed);

  const strataOrder: DetectedLanguage[] = ["en", "uk", "ru", "unknown"];
  const groups = new Map<DetectedLanguage, Row[]>();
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

  const out: Row[] = [];
  for (const g of nonEmpty) {
    out.push(...g.items.slice(0, quotas.get(g.lang) ?? 0));
  }
  return out;
}

function csvCell(value: string): string {
  const s = value.replace(/\r?\n/g, " ");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const ruleOf = (r: Row): string => r.identityRule;
const decidedOf = (r: Row): string => r.next.decidedBy ?? "none";
const cellOf = (r: Row): string => `${r.stored} -> ${r.next.state}`;
const identityDetail = (r: Row): string => r.diag.check.detail ?? "";

function toCsv(rows: readonly Row[]): string {
  const header = [
    "transition",
    "stored_version",
    "identity_rule",
    "decided_by",
    "drone_name",
    "spec_key",
    "spec_value",
    "quote",
    "identity_detail",
    "resolved_system",
    "preceding_context",
    "language",
    "family",
    "source_id",
  ].join(",");
  const lines = rows.map((r) =>
    [
      cellOf(r),
      r.storedVersion,
      ruleOf(r),
      decidedOf(r),
      r.drone.name,
      r.spec.key,
      r.claim.raw ?? String(r.claim.value),
      r.quote,
      identityDetail(r),
      r.diag.resolvedSystem ?? r.drone.name,
      (r.diag.precedingContext ?? []).join(" | "),
      r.language,
      r.family,
      r.claim.sourceId ?? "",
    ]
      .map(csvCell)
      .join(","),
  );
  return `${[header, ...lines].join("\n")}\n`;
}

function inc<K extends string>(map: Map<K, number>, key: K, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

/** Transitions per group: `group -> "stored -> new" -> claims`. */
function transitionMatrix(
  rows: readonly Row[],
  groupOf: (r: Row) => string,
): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const g = groupOf(r);
    if (!out.has(g)) out.set(g, new Map());
    inc(out.get(g)!, cellOf(r));
  }
  return out;
}

function printMatrix(title: string, matrix: ReadonlyMap<string, ReadonlyMap<string, number>>) {
  console.log(`\n${title}`);
  for (const [group, cells] of [...matrix.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const total = [...cells.values()].reduce((a, b) => a + b, 0);
    const changed = [...cells.entries()].filter(([k]) => {
      const [from, to] = k.split(" -> ");
      return from !== to;
    });
    const line = STATES.flatMap((from) =>
      STATES.map((to) => {
        const n = cells.get(`${from} -> ${to}`) ?? 0;
        return n ? `${from === to ? "" : "*"}${from}>${to} ${n}` : undefined;
      }),
    )
      .filter(Boolean)
      .join(", ");
    console.log(
      `  ${group.padEnd(28)} ${String(total).padStart(6)} claims, ${changed.reduce((a, [, n]) => a + n, 0)} changed: ${line}`,
    );
  }
}

/** A stored verdict reached with the post in hand: its quote was looked up in it (backfill.ts). */
const checkedAgainstPost = (claim: SpecClaim) =>
  claim.verification?.checks.some((c) => c.kind === "evidence_span" && c.verdict !== "uncertain");
const readFromImage = (claim: SpecClaim) =>
  claim.verification?.checks.some((c: VerificationCheck) => c.kind === "image_text");

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const data = await loadData(opts);
  const catalog = catalogueView(data.drones);
  const at = new Date().toISOString();

  let totalClaims = 0;
  let analystClaims = 0;
  let keptWithoutPost = 0;
  let readFromImages = 0;
  let baselineFromGrade = 0;
  const versions = new Map<string, number>();
  const rows: Row[] = [];

  for (const drone of data.drones) {
    for (const spec of drone.specs) {
      for (const claim of spec.claims) {
        totalClaims++;
        if (claim.source === ANALYST_SOURCE || claim.extractionEngine === "analyst") {
          analystClaims++;
          continue;
        }
        const text = claim.sourceId ? data.textById.get(claim.sourceId) : undefined;
        // The backfill keeps such a verdict as it was; replaying it without the post would only
        // read as a drop the code did not cause. An image's text is not replayed here either.
        if (!text && checkedAgainstPost(claim)) {
          keptWithoutPost++;
          continue;
        }
        if (readFromImage(claim)) {
          readFromImages++;
          continue;
        }

        const stored: VerdictState = claim.verification
          ? claim.verification.state
          : claimGrade(claim) === "confirmed"
            ? "verified"
            : "uncertain";
        if (!claim.verification) baselineFromGrade++;
        const storedVersion = claim.verification?.verifierVersion ?? "none";
        inc(versions, storedVersion);

        const next = verifyClaim({ drone, spec, claim, text, catalog, at });
        if (!next) continue;
        const diag = diagnoseIdentity(drone, claim, text, catalog, at, attributeSemantic(spec));
        const identityRule = next.checks.find((c) => c.kind === "identity")?.rule ?? "none";
        const quote = claim.evidence?.trim() || claim.raw?.trim() || "";
        rows.push({
          drone,
          spec,
          claim,
          quote,
          text,
          stored,
          storedVersion,
          next,
          diag,
          identityRule,
          language: detectLanguagePreD0(text || quote),
          family: attributeFamily(attributeSemantic(spec)),
        });
      }
    }
  }

  // The seed freezes a sample only if the rows come in a fixed order, and a database returns them
  // in whatever order it likes.
  const key = (r: Row) =>
    `${r.claim.id ?? ""}|${r.drone.id}|${r.spec.key}|${r.claim.sourceId ?? ""}|${r.quote}`;
  rows.sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
  const changedRows = rows.filter((r) => r.stored !== r.next.state);
  const byCell = new Map<string, Row[]>();
  for (const r of changedRows) byCell.set(cellOf(r), [...(byCell.get(cellOf(r)) ?? []), r]);
  const outPath = resolve(opts.out);
  mkdirSync(dirname(outPath), { recursive: true });
  const sampled = [...byCell.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .flatMap(([cell, cellRows]) =>
      stratifiedSample(
        onePerPost(cellRows, `${opts.seed}:${cell}`),
        opts.sample,
        `${opts.seed}:${cell}`,
      ),
    );
  writeFileSync(outPath, toCsv(sampled), "utf8");
  const pathSamples = opts.paths.map((p) => {
    const rule = ruleOfToken(p);
    // A pass path vouches only where the claim verified; any other rule is sampled in every state.
    const through = rows.filter((r) =>
      rule.startsWith("identity.")
        ? r.identityRule === rule && (!PASS_RULES.includes(rule) || r.next.state === "verified")
        : r.next.decidedBy === rule,
    );
    const posts = onePerPost(through, `${opts.seed}:${p}`);
    const file = opts.out.replace(/(\.csv)?$/, `-${p.replace(/\./g, "_")}-path.csv`);
    const sample = stratifiedSample(posts, opts.sample, `${opts.seed}:${p}`);
    writeFileSync(resolve(file), toCsv(sample), "utf8");
    return { p, through: through.length, posts: posts.length, sample: sample.length, file };
  });

  console.log("=== Verifier diff: stored verdicts against the current code ===");
  console.log(`Source:           ${data.sourceLabel}`);
  console.log(`Verifier version: ${VERIFIER_VERSION}`);
  console.log(
    `Drones loaded:    ${data.drones.length} (${catalog.length} in canonical catalogView)`,
  );
  console.log(`Source post texts:${data.textById.size} / ${data.requestedIds} unique sourceId(s)`);
  console.log("Mode:             READ-ONLY (no database writes)\n");

  console.log("--- 1. Population ---");
  console.log(`Total claims scanned:           ${totalClaims}`);
  console.log(`  Analyst claims (skipped):     ${analystClaims}`);
  console.log(
    `  Post gone, verdict kept:      ${keptWithoutPost} (the backfill keeps them; skipped)`,
  );
  console.log(
    `  Read from an image:           ${readFromImages} (skipped: the image text is not replayed)`,
  );
  console.log(`  Compared:                     ${rows.length}`);
  if (baselineFromGrade)
    console.log(`  (${baselineFromGrade} had no stored verdict and fell back to claimGrade)`);
  console.log(
    `Stored verifier versions:       ${[...versions.entries()].map(([v, n]) => `${v}=${n}`).join(", ") || "none"}`,
  );
  const mixed = [...versions.keys()].filter((v) => v !== VERIFIER_VERSION);
  if (versions.size > 1 || mixed.length)
    console.log(
      `WARNING: the stored verdicts are of ${versions.size} verifier version(s) and the code is ${VERIFIER_VERSION}. A changed cell mixes what this change did with what the versions in between did; compare against a backfill of ${VERIFIER_VERSION} to see only this change.`,
    );

  console.log("\n--- 2. Transitions (stored -> new; * marks a change) ---");
  printMatrix(
    "All claims",
    transitionMatrix(rows, () => "all"),
  );
  printMatrix("By identity rule of the new verdict", transitionMatrix(rows, ruleOf));
  printMatrix("By the rule that decided the new verdict", transitionMatrix(rows, decidedOf));
  printMatrix(
    "By language",
    transitionMatrix(rows, (r) => r.language),
  );
  printMatrix(
    "By attribute family",
    transitionMatrix(rows, (r) => r.family),
  );

  console.log("\n--- 3. Samples ---");
  console.log(
    `Wrote ${sampled.length} claim(s) from ${byCell.size} changed cell(s) (${changedRows.length} claims changed) to: ${opts.out}`,
  );
  for (const [cell, cellRows] of [...byCell.entries()].sort((a, b) => a[0].localeCompare(b[0])))
    console.log(`  ${cell}: ${cellRows.length} claim(s)`);
  for (const s of pathSamples)
    console.log(
      `Wrote ${s.sample} claim(s) of ${s.p} (${s.through} claims, from ${s.posts} post(s)) to: ${s.file}`,
    );
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(USAGE);
  } else {
    main()
      .catch((e) => {
        console.error(e);
        process.exitCode = 1;
      })
      .finally(() => process.exit());
  }
}
