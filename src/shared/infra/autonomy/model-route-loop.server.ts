import { measuredPair, recheckLatency } from "./route-performance.server";
import { latencyComparison, type RouteAttempt } from "@/entities/ops/route-performance";
import { automaticCandidate } from "../ai-budget.server";
import {
  MIN_VERDICT_CLAIMS,
  windowStartMs,
  decideRoute,
  describeEvidence,
  countVerdicts,
  evidenceSummary,
  routeWithdrawal,
  tierYield,
  YIELD_WINDOW_DAYS,
  type ModelPair,
  type ModelRouteBasis,
  type TierYield,
  type YieldClaim,
} from "@/entities/drone/model-yield";
import type { Drone } from "@/entities/drone/types";
import type { AiUsageRow } from "@/shared/contracts/ai-usage-repo";
import type { ModelRoute, RouteTier } from "@/shared/contracts/model-route-repo";
import { ROUTE_TIERS } from "@/shared/contracts/model-route-repo";
import type { ModelRouteReport } from "@/shared/contracts/model-route-report";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { getAvailableProviders } from "@/shared/infra/ai-providers";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { aiPrices } from "@/shared/infra/config.server";
import { configuredPairs, EXPLORATION_SHARE, routeInChain } from "@/shared/infra/model-route-order";
import { admitProposal, mayAutoApply } from "@/shared/infra/proposals/admit";
import {
  applyModelRoute,
  PROBE_FINDER_ACTOR,
  withdrawModelRoute,
} from "@/shared/infra/proposals/model-route-apply.server";
import { describeShift } from "@/shared/infra/evaluation/probe-standing";
import { shiftSince } from "@/shared/infra/evaluation/probe-standing.server";
import { appliedHints } from "@/shared/infra/ingest/extraction-hints.server";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The loop that picks which configured provider and model extraction tries first, from what each
 * one's claims verified at and what it cost per verified claim (entities/drone/model-yield.ts).
 *
 * Why it may run without an analyst: the measure is the deterministic verdict, never a person's
 * sample and never the audit seed set; it can only reorder the chain the operator configured; the
 * change goes through a `model_route` Proposal whose applier assigns the risk and re-validates
 * against the live chain; every route and withdrawal is a ledger event; deleting the row is the
 * way back, and the same daily run takes a route back when its pair leaves the chain or its rate
 * drops more than 3 points under the pair it replaced. 5 % of extraction calls try the next
 * candidate first (model-route-order.ts), which is what lets a fallback earn evidence at all.
 *
 * The known-answer probes are a second, independent brake (switch `probe_brake`): a route is
 * taken back when the posts probed both before and after it was applied read worse
 * (evaluation/probe-standing.ts), and the pair is not chosen again under the same pipeline
 * version, so the loop cannot apply, lose and re-apply one route for ever.
 */

/**
 * The pairs of a tier the probes withdrew under this pipeline version, as "provider\nmodel". Read
 * from the withdrawal events themselves, so the bar needs no state of its own.
 */
export function probeBarred(
  events: readonly AutonomyEvent[],
  tier: RouteTier,
  pipeline: string,
): Set<string> {
  const out = new Set<string>();
  for (const ev of events) {
    if (ev.action !== "model_route_unapplied" || ev.targetId !== tier) continue;
    if (!ev.actor.startsWith(PROBE_FINDER_ACTOR)) continue;
    const before = ev.before as { provider?: unknown; model?: unknown } | undefined;
    const after = ev.after as { pipeline?: unknown } | undefined;
    if (after?.pipeline !== pipeline) continue;
    if (typeof before?.provider === "string" && typeof before.model === "string")
      out.add(before.provider + "\n" + before.model);
  }
  return out;
}

/**
 * What the probes say about a route in force, or null when they say nothing against it. A failed
 * read is no finding: the brake never withdraws on what it could not read.
 */
async function probeFinding(route: ModelRoute) {
  if (!autonomySwitchEnabled("probe_brake")) return null;
  try {
    // A hint applied since the route is a second change: its language's posts are left out.
    const shift = await shiftSince(route, PIPELINE_VERSION, await appliedHints());
    return shift.verdict === "regressed" ? shift : null;
  } catch (e) {
    console.error("[evaluation:routes] could not read the probes", e);
    return null;
  }
}

const DAY_MS = 86_400_000;
/** A tier changes at most once a day ... */
export const ROUTE_CHANGE_INTERVAL_MS = DAY_MS;
/** ... and rests this long after a route was withdrawn. */
export const ROUTE_REST_MS = 7 * DAY_MS;

export interface ModelRouteRunReport {
  ran: boolean;
  reason: string;
  applied: string[];
  withdrawn: string[];
  /** A tier that had a challenger the loop did not act on, and why. */
  held: string[];
}

const skipped = (reason: string): ModelRouteRunReport => ({
  ran: false,
  reason,
  applied: [],
  withdrawn: [],
  held: [],
});

interface Evidence {
  attempts: RouteAttempt[] | undefined;
  claims: YieldClaim[];
  usage: AiUsageRow[];
  routes: Map<RouteTier, ModelRoute>;
}

async function gather(now: Date): Promise<Evidence> {
  const services = serverServices();
  const drones = ((await (await services.backend.documents()).load("drones")) ?? []).map(
    (r) => r.doc as Drone,
  );
  const attempts = await services.aiUsage.routeAttempts?.(
    new Date(windowStartMs(now, YIELD_WINDOW_DAYS)),
    now,
  );
  // A legacy model name cannot identify a producer observed in more than one tier or provider.
  const owner = new Map<string, string>();
  for (const a of attempts ?? []) {
    const key = a.provider + "/" + a.tier;
    owner.set(a.model, owner.has(a.model) && owner.get(a.model) !== key ? "ambiguous" : key);
  }
  const claims: YieldClaim[] = [];
  for (const d of drones)
    for (const spec of d.specs)
      for (const c of spec.claims)
        claims.push({
          producer:
            c.producer === undefined && c.model && owner.get(c.model) === "ambiguous"
              ? null
              : c.producer,
          model: c.model,
          models: c.models,
          verification: c.verification,
        });
  return {
    claims,
    attempts,
    usage: services.aiUsage.routeAttempts ? [] : await services.aiUsage.since(YIELD_WINDOW_DAYS),
    routes: new Map((await services.modelRoutes.all()).map((r) => [r.tier, r])),
  };
}

function evidenceFor(tier: RouteTier, e: Evidence, candidates: ModelPair[], now: Date): TierYield {
  const prices = aiPrices();
  const result = tierYield({ tier, claims: e.claims, candidates, usage: e.usage, prices, now });
  const rows = e.attempts;
  if (rows) result.pairs = result.pairs.map((pair) => measuredPair(pair, rows, prices));
  return result;
}

/** The newest ledger event of a tier's route, applied or withdrawn. */
const lastRouteEvent = (events: readonly AutonomyEvent[], tier: RouteTier) =>
  events.find((ev) => ev.targetId === tier);

export async function runModelRouting(opts: { now?: Date } = {}): Promise<ModelRouteRunReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("model_route")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const report: ModelRouteRunReport = { ...skipped("ok"), ran: true };

  const evidence = await gather(now);
  const providers = getAvailableProviders();
  // Without its history the loop does not change a tier: "once a day" cannot be kept blind.
  let events: AutonomyEvent[] | null = null;
  try {
    events = await services.ledger.byActions(["model_route_applied", "model_route_unapplied"], 200);
  } catch (e) {
    console.error("[evaluation:routes] could not read the ledger", e);
  }

  for (const tier of ROUTE_TIERS) {
    const candidates = configuredPairs(tier, providers);
    const route = evidence.routes.get(tier);

    // 1. Recheck what is in force first, so a withdrawal is never starved by a new route.
    if (route) {
      const own = countVerdicts(tier, evidence.claims, candidates, Date.parse(route.appliedAt));
      const k = own.counts.get(route.provider + "\n" + route.model) ?? {
        verified: 0,
        uncertain: 0,
        rejected: 0,
      };
      const n = k.verified + k.uncertain + k.rejected;
      const reason = !automaticCandidate(route)
        ? "the pair is no longer eligible for automatic selection"
        : (routeWithdrawal({
            inChain: routeInChain(route, tier, providers),
            recordedRate: route.basis?.incumbent?.rate ?? null,
            sinceStart: { n, rate: n ? k.verified / n : null },
          }) ??
          (route.basis?.rule === "faster" && route.previous && evidence.attempts
            ? recheckLatency(evidence.attempts, tier, route.previous, route, route.appliedAt)
            : null));
      if (reason) {
        await withdrawModelRoute(route, reason);
        report.withdrawn.push(`${tier}: ${reason}`);
        continue;
      }
      const shift = await probeFinding(route);
      if (shift) {
        const found = `known-answer probes read worse since it was applied: ${describeShift(shift)}`;
        await withdrawModelRoute(route, found, {
          actor: PROBE_FINDER_ACTOR,
          evidence: {
            pipeline: PIPELINE_VERSION,
            paired: shift.paired,
            worse: shift.worse,
            better: shift.better,
            p: shift.p,
          },
        });
        report.withdrawn.push(`${tier}: ${found}`);
        continue;
      }
    }

    if (candidates.length < 2) continue;
    const { pairs } = evidenceFor(tier, evidence, candidates, now);
    const firstPair = route ? { provider: route.provider, model: route.model } : candidates[0]!;
    const incumbent = pairs.find(
      (p) => p.provider === firstPair.provider && p.model === firstPair.model,
    );
    if (!incumbent) continue;
    // A pair the probes withdrew is not a challenger again until the pipeline version changes.
    const barred = probeBarred(events ?? [], tier, PIPELINE_VERSION);
    const decision = decideRoute(
      incumbent,
      pairs.filter(
        (p) => p !== incumbent && automaticCandidate(p) && !barred.has(p.provider + "\n" + p.model),
      ),
    );
    if (!decision) continue;

    const last = events ? lastRouteEvent(events, tier) : undefined;
    const lastAt = last ? Date.parse(last.at) : NaN;
    if (!events) {
      report.held.push(`${tier}: ledger unreadable`);
      continue;
    }
    if (last && Number.isFinite(lastAt)) {
      if (last.action === "model_route_unapplied" && now.getTime() - lastAt < ROUTE_REST_MS) {
        report.held.push(`${tier}: resting after a withdrawal`);
        continue;
      }
      if (now.getTime() - lastAt < ROUTE_CHANGE_INTERVAL_MS) {
        report.held.push(`${tier}: changed within a day`);
        continue;
      }
    }

    const c = decision.challenger;
    const basis: ModelRouteBasis = {
      windowDays: YIELD_WINDOW_DAYS,
      rule: decision.rule,
      priorOrder: [
        firstPair,
        ...candidates.filter(
          (p) => p.model !== firstPair.model || p.provider !== firstPair.provider,
        ),
      ],
      ...(decision.comparison ? { comparison: decision.comparison } : {}),
      challenger: evidenceSummary(c),
      incumbent: evidenceSummary(incumbent),
    };
    const admitted = admitProposal(
      {
        kind: "model_route",
        target: tier,
        payload: { tier, provider: c.provider, model: c.model },
        rationale: `${decision.rule === "cheaper" ? "Cheaper" : decision.rule === "faster" ? "Faster at comparable cost" : "Clearly better at the same cost"}: ${describeEvidence(basis.challenger)}; replaces ${describeEvidence(basis.incumbent)}.`,
        evidence: [
          {
            candidateId: `${tier}:${c.provider}/${c.model}`,
            source: "claims.verification.state",
            span: `${describeEvidence(basis.challenger)} | ${describeEvidence(basis.incumbent)}`.slice(
              0,
              1000,
            ),
          },
        ],
        proposedBy: "heuristic",
      },
      now,
    );
    if (!admitted.ok) {
      report.held.push(`${tier}: proposal refused (${admitted.reason})`);
      continue;
    }
    if (!mayAutoApply(admitted.proposal)) {
      report.held.push(`${tier}: risk ${admitted.proposal.risk} is not open to automatic changes`);
      continue;
    }
    const applied = await applyModelRoute(admitted.proposal, {
      basis,
      previous: {
        provider: incumbent.provider,
        model: incumbent.model,
        rate: incumbent.rate,
        n: incumbent.n,
      },
      now,
    });
    if (applied.ok) {
      report.applied.push(`${tier}: ${c.provider}/${c.model}`);
      // Later tiers read the ledger as it is now.
      events = [
        {
          id: applied.eventId ?? "",
          at: now.toISOString(),
          action: "model_route_applied",
          actor: "evaluation:routes",
          actorKind: "system",
          targetCollection: "model_routes",
          targetId: tier,
          reversible: true,
        },
        ...events,
      ];
    } else report.held.push(`${tier}: ${applied.reason}`);
  }
  return report;
}

/** The numbers the Settings panel shows, with or without a database. Reads only; changes nothing. */
export async function modelRouteReport(now = new Date()): Promise<ModelRouteReport> {
  const enabled = autonomySwitchEnabled("model_route");
  const base = {
    generatedAt: now.toISOString(),
    enabled,
    explorationShare: enabled ? EXPLORATION_SHARE : 0,
    windowDays: YIELD_WINDOW_DAYS,
  };
  const services = serverServices();
  if (!services.backend.capabilities.sql) return { ...base, tiers: [] };
  const evidence = await gather(now);
  const providers = getAvailableProviders();
  const tiers = ROUTE_TIERS.map((tier) => {
    const candidates = configuredPairs(tier, providers);
    const stored = evidence.routes.get(tier);
    const route =
      enabled && stored && automaticCandidate(stored) && routeInChain(stored, tier, providers)
        ? stored
        : undefined;
    const y = evidenceFor(tier, evidence, candidates, now);
    const first = route ? { provider: route.provider, model: route.model } : candidates[0];
    const incumbent = y.pairs.find(
      (p) => first?.provider === p.provider && first.model === p.model,
    );
    return {
      tier,
      candidates: y.pairs.map((p, index) => {
        const eligible = automaticCandidate(p);
        const timing = latencyComparison(incumbent?.timings ?? [], p.timings ?? []);
        const decision = incumbent && eligible ? decideRoute(incumbent, [p]) : null;
        return {
          configured: index === 0,
          verified: p.verified,
          ...(p.totals ? { totals: p.totals } : {}),
          ...(p.quota ? { quota: p.quota } : {}),
          timing: timing?.candidate ?? null,
          firstSamples: p.timings?.filter((t) => t.outcome === "success").length ?? 0,
          reason: !enabled
            ? "Routing off"
            : !eligible
              ? "Automatic selection disabled by tariff"
              : p === incumbent
                ? "Current first"
                : !p.cost
                  ? "Missing cost evidence"
                  : !incumbent || p.n < MIN_VERDICT_CLAIMS || incumbent.n < MIN_VERDICT_CLAIMS
                    ? "Waiting for verdicts"
                    : (decision?.rule ?? "Quality, cost or timing criteria not met"),
          provider: p.provider,
          model: p.model,
          n: p.n,
          rate: p.rate,
          lower: p.lower,
          upper: p.upper,
          cost: p.cost,
          first: !!first && first.provider === p.provider && first.model === p.model,
        };
      }),
      why: route
        ? `chosen ${route.appliedAt.slice(0, 10)}: ${describeEvidence(route.basis.challenger)}; replaced ${describeEvidence(route.basis.incumbent)}`
        : "configured",
      attribution: y.attribution,
    };
  });
  return { ...base, tiers };
}
