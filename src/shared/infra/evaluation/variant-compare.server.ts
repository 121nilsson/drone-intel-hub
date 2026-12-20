import { textLanguage } from "@/entities/drone/audit";
import type { Candidate, Drone } from "@/entities/drone/types";
import type { IntelExtractor } from "@/shared/contracts/ai";
import type { ProbeCheck } from "@/shared/contracts/probe-repo";
import { ProviderOutageError } from "@/shared/contracts/ai";
import { runTwoTier, type PipelineDeps } from "@/shared/infra/ingest/pipeline";
import { serverExtraction } from "@/shared/infra/ingest/server-extraction.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { gradeProbe } from "./probe-grade";
import { postOf } from "./probe-standing";
import { snapshotCandidates, snapshotDrones } from "./probe-snapshot";
import {
  loadProbeFixtures,
  probeFits,
  probeTransport,
  probeUsageToday,
  readOnlyTerms,
  type ProbeFixture,
} from "./probes.server";

/**
 * The offline comparison of the two-step extraction plan (docs/plans/two-step-extraction.md,
 * "Variants compared offline"): the git corpus read through the probes' own pieces under today's
 * chain and under variant A (region filing), graded by `gradeProbe`. Writes nothing: no probe
 * rows, so no loop and no hold reads it. Its model calls go through the probes' transport and are
 * counted against the probes' daily ceiling, which it checks before each post as the nightly run
 * does; run it on as many days as it takes.
 *
 * A is today's call plus a step after it, so one reading serves both: each post is read once,
 * the model's answers are recorded, and the second run replays them with region filing on. The
 * pair differs only by the region test.
 */

export type Variant = "single" | "regions";

export interface VariantTally {
  posts: number;
  checks: number;
  ok: number;
  wrong: number;
  missed: number;
  byKind: Record<string, { ok: number; wrong: number; missed: number }>;
  /** Figure checks on positive posts: produced right out of expected. */
  recall: { ok: number; of: number };
  regions: { moved: number; dropped: number; unplaced: number; filed: number };
}

export interface PairedCount {
  /** Posts on which the variant had fewer wrong checks than the single call. */
  better: number;
  /** Posts on which it had more. */
  worse: number;
  /** Two-sided sign test on the posts that differ. */
  p: number;
}

export interface VariantComparison {
  reason: string;
  read: number;
  failed: number;
  /** Multi-system posts read (a post with per-system answers, its variants not counted). */
  multi: number;
  tallies: Record<Variant, VariantTally>;
  all: PairedCount;
  /** Figure, distractor and per-system checks of multi-system posts and the distractor variants. */
  attribution: PairedCount;
  /** Probe tokens counted today while it ran: a nightly run at the same time is in it too. */
  tokens: { input: number; output: number };
}

const emptyTally = (): VariantTally => ({
  posts: 0,
  checks: 0,
  ok: 0,
  wrong: 0,
  missed: 0,
  byKind: {},
  recall: { ok: 0, of: 0 },
  regions: { moved: 0, dropped: 0, unplaced: 0, filed: 0 },
});

/** A real multi-system post: per-system answers, and not a variant of one. */
const isMulti = (fx: ProbeFixture) => !fx.mutation && fx.expect.some((e) => e.system);
const isAttribution = (fx: ProbeFixture) =>
  fx.expect.some((e) => e.system) ||
  fx.mutation?.kind === "distractor" ||
  fx.mutation?.kind === "invented";

/** Exact two-sided sign test: the chance of a split at least this uneven among `n` posts. */
export function signTest(better: number, worse: number): number {
  const n = better + worse;
  if (n === 0) return 1;
  const k = Math.min(better, worse);
  let tail = 0;
  let c = 1; // C(n, 0)
  for (let i = 0; i <= k; i++) {
    tail += c;
    c = (c * (n - i)) / (i + 1);
  }
  return Math.min(1, (2 * tail) / 2 ** n);
}

/**
 * Records every model answer of the first run and hands back the same answers, in the same order,
 * to the second. Each answer is cloned both ways: the pipeline edits its extraction in place.
 */
function recorded(x: IntelExtractor): { live: IntelExtractor; replay: () => IntelExtractor } {
  const answers: { extract: unknown[]; requote: unknown[] } = { extract: [], requote: [] };
  const live: IntelExtractor = {
    ...x,
    extract: async (...args: Parameters<IntelExtractor["extract"]>) => {
      const r = await x.extract(...args);
      answers.extract.push(structuredClone(r));
      return r;
    },
    ...(x.requote
      ? {
          requote: async (...args: Parameters<NonNullable<IntelExtractor["requote"]>>) => {
            const r = await x.requote!(...args);
            answers.requote.push(structuredClone(r));
            return r;
          },
        }
      : {}),
  };
  const replay = () => {
    const at = { extract: 0, requote: 0 };
    const next = (k: "extract" | "requote") => {
      if (at[k] >= answers[k].length) throw new Error(`variant replay: no recorded ${k} answer`);
      return structuredClone(answers[k][at[k]++]);
    };
    return {
      ...x,
      extract: async () => next("extract") as Awaited<ReturnType<IntelExtractor["extract"]>>,
      ...(x.requote
        ? {
            requote: async () =>
              next("requote") as Awaited<ReturnType<NonNullable<IntelExtractor["requote"]>>>,
          }
        : {}),
    } as IntelExtractor;
  };
  return { live, replay };
}

export async function compareRegionFiling(
  opts: { limit?: number; multiOnly?: boolean } = {},
): Promise<VariantComparison> {
  const services = serverServices();
  const out: VariantComparison = {
    reason: "",
    read: 0,
    failed: 0,
    multi: 0,
    tallies: { single: emptyTally(), regions: emptyTally() },
    all: { better: 0, worse: 0, p: 1 },
    attribution: { better: 0, worse: 0, p: 1 },
    tokens: { input: 0, output: 0 },
  };
  if (!services.backend.capabilities.sql) return { ...out, reason: "no database configured" };
  // The git corpus only (not the seed set), multi-system posts first, then the attribution
  // variants, then the rest.
  const rank = (fx: ProbeFixture) => (isMulti(fx) ? 0 : isAttribution(fx) ? 1 : 2);
  const fixtures = loadProbeFixtures()
    .filter((fx) => !opts.multiOnly || isMulti(fx))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, opts.limit ?? Infinity);

  const store = await services.backend.documents();
  const [droneDocs, candidateDocs, termDocs] = await Promise.all([
    store.load("drones"),
    store.load("candidates"),
    store.load("taxonomies"),
  ]);
  const baseDrones: Drone[] = (droneDocs ?? []).map((r) => r.doc);
  const baseCandidates: Candidate[] = (candidateDocs ?? []).map((r) => r.doc);
  const taxonomies = readOnlyTerms((termDocs ?? []).map((r) => r.doc));
  const { procurementExtractor: _unused, ...extractors } = await serverExtraction(
    probeTransport(),
    undefined,
    { probe: true },
  );
  void _unused;
  const before = await probeUsageToday();
  // Wrong checks per post, a post and its variants together: they are one post read in several
  // ways, not independent trials (probe-standing.ts pairs them the same way).
  const perPost = new Map<string, { all: [number, number]; attr: [number, number] }>();
  out.reason = `read ${fixtures.length}`;

  for (const fx of fixtures) {
    if (!(await probeFits(fx.text))) {
      out.reason = `daily token ceiling reached after ${out.read} posts`;
      break;
    }
    const t1 = recorded(extractors.tier1);
    const t2 = recorded(extractors.tier2);
    const run = async (variant: Variant) => {
      const drones = snapshotDrones(baseDrones);
      const candidates = snapshotCandidates(baseCandidates);
      const deps: PipelineDeps = {
        ...extractors,
        tier1: variant === "single" ? t1.live : t1.replay(),
        tier2: variant === "single" ? t2.live : t2.replay(),
        drones,
        candidates,
        taxonomies,
        ...(variant === "regions" ? { regionFiling: true } : {}),
      };
      const result = await runTwoTier(fx.text, fx.source, deps);
      const checks = gradeProbe(fx, {
        candidates: [result.candidate, ...(result.relatedCandidates ?? [])],
        entryNames: (id) => {
          const e = drones.get(id);
          return e ? [e.name, ...e.aliases, ...(e.cyrillic ? [e.cyrillic] : [])] : [];
        },
      });
      return { checks, regions: result.trace?.regions };
    };
    let single: Awaited<ReturnType<typeof run>>;
    let regions: Awaited<ReturnType<typeof run>>;
    try {
      single = await run("single");
      regions = await run("regions");
    } catch (e) {
      if (e instanceof ProviderOutageError) {
        out.reason = `provider outage: ${e.message}`;
        break;
      }
      out.failed++;
      console.error(`[variant-compare] ${fx.id} (${textLanguage(fx.text)}) failed`, e);
      continue;
    }
    out.read++;
    if (isMulti(fx)) out.multi++;
    tally(out.tallies.single, fx, single.checks);
    tally(out.tallies.regions, fx, regions.checks);
    if (regions.regions)
      for (const k of ["moved", "dropped", "unplaced", "filed"] as const)
        out.tallies.regions.regions[k] += regions.regions[k];
    const post = perPost.get(postOf(fx.id)) ?? { all: [0, 0], attr: [0, 0] };
    perPost.set(postOf(fx.id), post);
    post.all[0] += wrong(single.checks);
    post.all[1] += wrong(regions.checks);
    if (isAttribution(fx)) {
      const attr = (c: ProbeCheck) => c.kind === "figure" || c.kind === "distractor";
      post.attr[0] += wrong(single.checks.filter(attr));
      post.attr[1] += wrong(regions.checks.filter(attr));
    }
  }
  for (const { all, attr } of perPost.values()) {
    pair(out.all, all);
    pair(out.attribution, attr);
  }
  const after = await probeUsageToday();
  out.tokens = { input: after.input - before.input, output: after.output - before.output };
  out.all.p = signTest(out.all.better, out.all.worse);
  out.attribution.p = signTest(out.attribution.better, out.attribution.worse);
  return out;
}

function tally(t: VariantTally, fx: ProbeFixture, checks: readonly ProbeCheck[]) {
  t.posts++;
  for (const c of checks) {
    t.checks++;
    const k = (t.byKind[c.kind] ??= { ok: 0, wrong: 0, missed: 0 });
    if (c.result === "ok" || c.result === "wrong" || c.result === "missed") {
      t[c.result]++;
      k[c.result]++;
    }
    if (fx.kind === "positive" && c.kind === "figure") {
      t.recall.of++;
      if (c.result === "ok") t.recall.ok++;
    }
  }
}

const wrong = (cs: readonly ProbeCheck[]) => cs.filter((c) => c.result === "wrong").length;

/** One post's wrong checks under the single call and under the variant. */
function pair(p: PairedCount, [single, variant]: [number, number]) {
  if (single > variant) p.better++;
  else if (single < variant) p.worse++;
}
