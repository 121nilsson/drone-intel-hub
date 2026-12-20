import { createHash } from "node:crypto";
import { PIPELINE_VERSION } from "../ingest/pipeline-version";
import fs from "node:fs";
import path from "node:path";
import { textLanguage } from "@/entities/drone/audit";
import type { Candidate, Drone } from "@/entities/drone/types";
import {
  SEEDED_TERMS,
  storedTerm,
  type StoredTaxonomyTerm,
} from "@/entities/normalization/taxonomy";
import { ProviderOutageError } from "@/shared/contracts/ai";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import { chatCompletionOnce, type ChatTransport } from "@/shared/infra/ai-proxy.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { appliedHintMoments } from "@/shared/infra/ingest/extraction-hints.server";
import { runTwoTier, type PipelineDeps } from "@/shared/infra/ingest/pipeline";
import {
  serverExtraction,
  type ServerExtraction,
} from "@/shared/infra/ingest/server-extraction.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { CHARS_PER_TOKEN, OUTPUT_RESERVE } from "@/shared/infra/verification/entailment.server";
import type { EvalFixture } from "./evaluation-types";
import { mutateFixtures, type ProbeVariant } from "./probe-mutations";
import { gradeProbe, probeRoute } from "./probe-grade";
import { PROBE_RETENTION_DAYS } from "./probe-standing";
import { awaitingPair } from "./probe-standing.server";
import { holdBaseline } from "./reread-hold.server";
import { snapshotCandidates, snapshotDrones } from "./probe-snapshot";

/**
 * Known-answer probes (evaluation:probes): posts whose answer is known before the pipeline reads
 * them, run once a day through the production chain - the same extractors, the stored model route
 * (the transport orders each call as the extraction call it stands in for), prompt, normalization
 * with the stored taxonomy, evidence brake and matching against the catalogue - and graded
 * (probe-grade.ts). This is the measurement of the whole chain that does not grade itself:
 * the answer comes from the git corpus or from Wikidata, never from the system's own output.
 *
 * Read-only by construction. The pipeline runs against a snapshot of the catalogue with a
 * per-probe overlay that is thrown away (probe-snapshot.ts); no taxonomy-candidate or procurement
 * repository is handed to it. Only `probe_results` and the token count are written.
 *
 * The probes are the git corpus (src/test/fixtures/eval-corpus.json, positive, and
 * eval-mismatches.json, figures that must not be produced) and the external answers: figures
 * Wikidata states, on posts that quote them (external-answers.ts, switch `external_answers`).
 * Harvested fixtures are left out: two readers agreeing is not an independent answer.
 *
 * Two loops read the graded results, through probe-standing.server.ts and never the seed rows: a
 * model route is withdrawn, and the archive re-read after a new pipeline version held, when the
 * same posts read worse than before (switch `probe_brake`). The probes themselves change nothing.
 */

export const PROBE_PURPOSE = "probe";
/** A run stops starting new probes after this long; a reasoning model can take a minute a post. */
export const PROBE_RUN_MS = 20 * 60_000;
/** The catalogue shortlist and system prompt sent with every post, roughly, in tokens. */
const PROMPT_OVERHEAD_TOKENS = 2_000;
const PROMPT_CHARS = 30_000;

function positiveFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw.replace(/_/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** Posts probed per run, read at call time. */
export const probesPerRun = () => positiveFromEnv("PROBES_PER_RUN", 30);

/**
 * The probes' own daily ceiling, apart from the second reader's: probes late in the day are not
 * starved by the readers, and they cannot starve them. About 30 posts at ~3k tokens in fit the
 * input; the output is set for a reasoning model's thinking.
 */
export const probeCeiling = () => ({
  input: positiveFromEnv("PROBE_DAILY_INPUT_TOKENS", 150_000),
  output: positiveFromEnv("PROBE_DAILY_OUTPUT_TOKENS", 80_000),
});

export const probeUsageToday = () => serverServices().verification.usedToday([PROBE_PURPOSE]);

/** Whether one more reading of `text` fits under the probes' daily ceiling. */
export async function probeFits(
  text: string,
  ceiling = probeCeiling(),
  readings = 1,
): Promise<boolean> {
  const used = await probeUsageToday();
  const estimate =
    readings *
    (Math.ceil(Math.min(text.length, PROMPT_CHARS) / CHARS_PER_TOKEN) + PROMPT_OVERHEAD_TOKENS);
  return (
    used.input + estimate <= ceiling.input &&
    used.output + readings * OUTPUT_RESERVE <= ceiling.output
  );
}

export interface ProbeFixture extends ProbeVariant {
  kind: "positive" | "negative" | "mutation" | "seed" | "external";
}

/**
 * The audit seed set's answered claims, read through the seed measurement, the one module that
 * may read the seed rows (seed-audit-isolation.test.ts). The seed probes are a measurement for
 * the page only: no loop reads their rows (`ProbeRepo.graded` leaves them out). A failed read
 * leaves the seed probes out of this run.
 */
async function seedProbes(): Promise<ProbeFixture[]> {
  try {
    const { seedProbeFixtures } = await import("./seed-agreement.server");
    return (await seedProbeFixtures())
      .filter((fx) => fx.expect.length || fx.forbid?.length)
      .map((fx) => ({ ...fx, kind: "seed" as const }));
  } catch (e) {
    console.error("[evaluation:probes] could not read the seed set; probing without it", e);
    return [];
  }
}

/**
 * The external answers in force (external-answers.server.ts): figures Wikidata states, on posts
 * that quote them. Left out with the switch `external_answers` off. A failed read leaves them out
 * of this run.
 */
async function externalProbes(): Promise<ProbeFixture[]> {
  try {
    const { externalProbeFixtures } = await import("./external-answers.server");
    return (await externalProbeFixtures()).map((fx) => ({ ...fx, kind: "external" as const }));
  } catch (e) {
    console.error(
      "[evaluation:probes] could not read the external answers; probing without them",
      e,
    );
    return [];
  }
}

const MULTI_FILE = "src/test/fixtures/eval-multi.json";
const CORPUS_FILES = [
  { file: "src/test/fixtures/eval-corpus.json", kind: "positive" as const },
  // Real posts that name several systems, each figure answered with its own system: written by
  // two agents apart and kept where both agreed (scripts/probe-answers-merge.ts).
  { file: MULTI_FILE, kind: "positive" as const },
  { file: "src/test/fixtures/eval-mismatches.json", kind: "negative" as const },
];

/**
 * The git corpus and the deterministic variants of its positive posts (probe-mutations.ts). A
 * missing or unreadable file contributes nothing.
 */
export function loadProbeFixtures(root = process.cwd()): ProbeFixture[] {
  const multiIds = new Set<string>();
  const read: ProbeFixture[] = CORPUS_FILES.flatMap(({ file, kind }) => {
    const full = path.resolve(root, file);
    if (!fs.existsSync(full)) return [];
    try {
      const arr = JSON.parse(fs.readFileSync(full, "utf8")) as EvalFixture[];
      if (file === MULTI_FILE) for (const fx of arr) multiIds.add(fx.id);
      return arr.filter((fx) => fx.text?.trim()).map((fx) => ({ ...fx, kind }));
    } catch (e) {
      console.error(`[evaluation:probes] could not read ${file}`, e);
      return [];
    }
  });
  // Distractor names come from eval-corpus.json alone, as before eval-multi.json was added, so
  // the existing distractor variants keep their text and pair with their earlier readings.
  const pool = read.filter((f) => f.kind === "positive" && !multiIds.has(f.id));
  const variants = mutateFixtures(
    read.filter((f) => f.kind === "positive"),
    pool,
  ).map((v) => ({
    ...v,
    kind: "mutation" as const,
  }));
  return [...read, ...variants].filter(
    (fx) =>
      fx.expect.length || fx.forbid?.length || fx.expectNames?.length || fx.forbidOnTarget?.length,
  );
}

/**
 * The posts a comparison is waiting for first (`first`), then never-probed ones, then the ones
 * probed longest ago; ties by id so a run is reproducible. Among the waited-for, a post as
 * written goes before any variant: a comparison counts a post and its variants once, so a run
 * of 30 should bring 30 posts and not 13 posts with their variants.
 */
export function pickProbes(
  fixtures: readonly ProbeFixture[],
  lastProbed: ReadonlyMap<string, string>,
  n: number,
  first: ReadonlySet<string> = new Set(),
): ProbeFixture[] {
  return [...fixtures]
    .sort((a, b) => {
      const la = lastProbed.get(a.id) ?? "";
      const lb = lastProbed.get(b.id) ?? "";
      const waited = Number(first.has(b.id)) - Number(first.has(a.id));
      const variants = first.has(a.id)
        ? Number(a.id.includes("~")) - Number(b.id.includes("~"))
        : 0;
      return waited || variants || la.localeCompare(lb) || a.id.localeCompare(b.id);
    })
    .slice(0, n);
}

/**
 * The fixtures the probe brake waits for: read under the version an archive re-read is held
 * against and not yet under this one, or read before a model route in force was applied and not
 * since. Probing the posts probed longest ago would reach them last, a full round of the corpus
 * later. Empty with the brake off; a failed read only means the usual order.
 */
async function waitedFor(): Promise<Set<string>> {
  if (!autonomySwitchEnabled("probe_brake")) return new Set();
  try {
    const routes = autonomySwitchEnabled("model_route")
      ? await serverServices().modelRoutes.all()
      : [];
    // The hints' ledger failing must not cost the routes and the re-read their place in the order.
    const hints = await appliedHintMoments().catch((e) => {
      console.error("[evaluation:probes] could not read the applied hints", e);
      return [] as string[];
    });
    return await awaitingPair({
      baseline: await holdBaseline(),
      since: [...routes.map((r) => r.appliedAt), ...hints],
    });
  } catch (e) {
    console.error("[evaluation:probes] could not read what the brake waits for", e);
    return new Set();
  }
}

/** The stored taxonomy as normalization reads it, without attaching a repository (which may seed). */
export function readOnlyTerms(stored: readonly StoredTaxonomyTerm[] | null) {
  const byId = new Map(SEEDED_TERMS.map((t) => storedTerm(t)).map((t) => [t.id, t] as const));
  for (const t of stored ?? []) byId.set(t.id, t);
  const all = [...byId.values()];
  return {
    terms: (taxonomy?: string) => (taxonomy ? all.filter((t) => t.taxonomy === taxonomy) : all),
  };
}

export interface ProbeRunReport {
  ran: boolean;
  reason: string;
  probed: number;
  checks: number;
  wrong: number;
  missed: number;
  /** Probes the pipeline threw on (other than an outage); their checks are not recorded. */
  failed: number;
  routes: string[];
}

/**
 * Labels and counts the probes' own model calls: they go out as "probe" in the spend report and
 * against the probes' ceiling, never as extraction. The call is still ordered as the purpose it
 * stands in for (`routeAs`), so a probe is read by the model route extraction is on.
 */
export function probeTransport(): ChatTransport {
  return async (input) => {
    const r = await chatCompletionOnce({
      ...input,
      purpose: PROBE_PURPOSE,
      ...(input.purpose ? { routeAs: input.purpose } : {}),
    });
    const estimate = {
      input: Math.ceil(((input.system?.length ?? 0) + input.prompt.length) / CHARS_PER_TOKEN),
      output: r.ok ? Math.ceil(r.content.length / CHARS_PER_TOKEN) : 0,
    };
    try {
      await serverServices().verification.recordUsage(
        PROBE_PURPOSE,
        r.ok && r.usage ? r.usage : estimate,
      );
    } catch (e) {
      console.error("[evaluation:probes] could not count tokens", e);
    }
    return r;
  };
}

let underWay = false;

/**
 * One run at a time in a process: the nightly job and a run the archive re-read hold started
 * would otherwise pick the same posts and pay for them twice.
 */
export async function runProbes(opts: ProbeRunOptions = {}): Promise<ProbeRunReport> {
  if (underWay)
    return {
      ran: false,
      reason: "a probe run is already under way",
      probed: 0,
      checks: 0,
      wrong: 0,
      missed: 0,
      failed: 0,
      routes: [],
    };
  underWay = true;
  try {
    return await probeRun(opts);
  } finally {
    underWay = false;
  }
}

interface ProbeRunOptions {
  limit?: number;
  /** Tests inject extractors; production builds the sync's own. */
  extraction?: ServerExtraction;
  fixtures?: ProbeFixture[];
  clock?: () => number;
}

async function probeRun(opts: ProbeRunOptions): Promise<ProbeRunReport> {
  const services = serverServices();
  const report: ProbeRunReport = {
    ran: false,
    reason: "",
    probed: 0,
    checks: 0,
    wrong: 0,
    missed: 0,
    failed: 0,
    routes: [],
  };
  if (!services.backend.capabilities.sql) return { ...report, reason: "no database configured" };
  const clock = opts.clock ?? Date.now;
  const startedAt = clock();
  const fixtures = opts.fixtures ?? [
    ...loadProbeFixtures(),
    ...(await seedProbes()),
    ...(await externalProbes()),
  ];
  if (!fixtures.length) return { ...report, reason: "no fixtures in the git corpus" };

  const chosen = pickProbes(
    fixtures,
    await services.probes.lastProbed(),
    opts.limit ?? probesPerRun(),
    await waitedFor(),
  );
  const store = await services.backend.documents();
  const [droneDocs, candidateDocs, termDocs] = await Promise.all([
    store.load("drones"),
    store.load("candidates"),
    store.load("taxonomies"),
  ]);
  const baseDrones: Drone[] = (droneDocs ?? []).map((r) => r.doc);
  const baseCandidates: Candidate[] = (candidateDocs ?? []).map((r) => r.doc);
  const taxonomies = readOnlyTerms((termDocs ?? []).map((r) => r.doc));
  const extraction =
    opts.extraction ?? (await serverExtraction(probeTransport(), undefined, { probe: true }));
  const ceiling = probeCeiling();
  const runId = crypto.randomUUID();
  const rows: ProbeRow[] = [];
  const routes = new Set<string>();
  report.ran = true;
  report.reason = `probed ${chosen.length}`;

  for (const fx of chosen) {
    if (clock() - startedAt >= PROBE_RUN_MS) {
      report.reason = `stopped after ${Math.round(PROBE_RUN_MS / 60_000)} minutes`;
      break;
    }
    if (!(await probeFits(fx.text, ceiling))) {
      report.reason = "daily token ceiling reached";
      break;
    }
    const drones = snapshotDrones(baseDrones);
    const candidates = snapshotCandidates(baseCandidates);
    // No taxonomyCandidates, procurements or procurementExtractor: a probe records nothing.
    const { procurementExtractor: _unused, ...extractors } = extraction;
    void _unused;
    const deps: PipelineDeps = { ...extractors, drones, candidates, taxonomies };
    let result: Awaited<ReturnType<typeof runTwoTier>>;
    try {
      result = await runTwoTier(fx.text, fx.source, deps);
    } catch (e) {
      if (e instanceof ProviderOutageError) {
        report.reason = `provider outage: ${e.message}`;
        break;
      }
      report.failed++;
      console.error(`[evaluation:probes] probe ${fx.id} failed`, e);
      // Recorded as probed, so a post the chain cannot read does not take a slot first every
      // night; the tally leaves such a row out (probe-strata.ts).
      rows.push({
        kind: "error",
        family: "error",
        expected: "the chain reads the post",
        result: "error",
        detail: String((e as Error)?.message ?? e).slice(0, 300),
        // Stamped like a graded check, so the loops' reader sees that this version threw on it.
        ...(fx.kind !== "seed" ? { pipeline: PIPELINE_VERSION } : {}),
        runId,
        probedAt: new Date(clock()).toISOString(),
        fixtureId: fx.id,
        fixtureKind: fx.kind,
        language: textLanguage(fx.text),
        route: "none",
        outcome: "failed",
      });
      continue;
    }
    const cands = [result.candidate, ...(result.relatedCandidates ?? [])];
    const checks = gradeProbe(fx, {
      candidates: cands,
      entryNames: (id) => {
        const e = drones.get(id);
        return e ? [e.name, ...e.aliases, ...(e.cyrillic ? [e.cyrillic] : [])] : [];
      },
    });
    const route = probeRoute(result.candidate.extraction);
    routes.add(route);
    const probedAt = new Date(clock()).toISOString();
    for (const c of checks) {
      rows.push({
        ...c,
        ...(fx.kind !== "seed"
          ? {
              pipeline: PIPELINE_VERSION,
              checkDigest: createHash("sha256")
                .update(JSON.stringify([fx, c.kind, c.family, c.semantic, c.expected]))
                .digest("hex"),
              ...(c.kind === "identity" &&
              cands.length === 1 &&
              checks.filter((x) => x.kind === "identity").length === 1 &&
              Number.isFinite(result.candidate.extraction.confidence)
                ? { prediction: result.candidate.extraction.confidence }
                : {}),
            }
          : {}),
        runId,
        probedAt,
        fixtureId: fx.id,
        fixtureKind: fx.kind,
        language: textLanguage(fx.text),
        route,
        outcome: result.kind,
      });
    }
    report.probed++;
  }

  if (rows.length) await services.probes.record(rows);
  await services.probes.prune(PROBE_RETENTION_DAYS);
  report.checks = rows.filter((r) => r.kind !== "error").length;
  report.wrong = rows.filter((r) => r.result === "wrong").length;
  report.missed = rows.filter((r) => r.result === "missed").length;
  report.routes = [...routes];
  return report;
}
