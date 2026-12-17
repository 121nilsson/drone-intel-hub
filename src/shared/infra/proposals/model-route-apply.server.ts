import { automaticCandidate } from "../ai-budget.server";
import type { ModelRouteBasis, RoutedPair } from "@/entities/drone/model-yield";
import type { ModelRoute } from "@/shared/contracts/model-route-repo";
import type { ProposalApply } from "@/shared/contracts/proposals";
import { getAvailableProviders } from "@/shared/infra/ai-providers";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { routeInChain } from "@/shared/infra/model-route-order";
import { resetModelRoutes } from "@/shared/infra/model-route.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { mayAutoApply } from "./admit";
import { modelRouteApplier, readModelRoutePayload } from "./model-route-applier";

export const MODEL_ROUTE_ACTOR = "evaluation:routes";
/**
 * The actor of a withdrawal the known-answer probes found. The routes job writes it, but the
 * finding is the probes': "Who found the errors" (autonomy/finders.ts) reads the actor.
 */
export const PROBE_FINDER_ACTOR = "evaluation:probes";
export const MODEL_ROUTE_CATEGORY = "model_route";

export interface ModelRouteApplyCtx {
  /** The numbers the choice rested on, kept on the row for the recheck. */
  basis: ModelRouteBasis;
  /** The pair the route replaces, with the verified rate recorded for it. */
  previous: RoutedPair | null;
  now?: Date;
}

/**
 * The model route's writer. It trusts nothing the proposal says: the payload is checked again by
 * the applier, the tier's risk must be one the policy has opened, and the pair must be one of the
 * providers and models the environment configures right now. Then it writes the route and the
 * ledger event; deleting the row (or `withdrawModelRoute`) is the way back.
 */
export const applyModelRoute: ProposalApply<ModelRouteApplyCtx> = async (proposal, ctx) => {
  if (!autonomySwitchEnabled("model_route")) return { ok: false, reason: "switched off" };
  if (proposal.kind !== "model_route") return { ok: false, reason: "not a model route" };
  const checked = modelRouteApplier.check(proposal);
  if (!checked.ok) return checked;
  if (!mayAutoApply({ risk: checked.risk }))
    return { ok: false, reason: `risk "${checked.risk}" is not open to automatic changes` };
  const read = readModelRoutePayload(proposal.payload);
  if (!read.ok) return read;
  const { tier, provider, model } = read.route;
  if (!routeInChain({ provider, model }, tier, getAvailableProviders()))
    return { ok: false, reason: "the pair is not in the configured chain" };

  if (!automaticCandidate({ provider, model }))
    return { ok: false, reason: "the pair is not eligible for automatic selection" };
  const route: ModelRoute = {
    tier,
    provider,
    model,
    appliedAt: (ctx.now ?? new Date()).toISOString(),
    basis: ctx.basis,
    previous: ctx.previous,
  };
  await serverServices().modelRoutes.put(route);
  resetModelRoutes();
  const eventId = await recordAutonomyEvent({
    action: "model_route_applied",
    actor: MODEL_ROUTE_ACTOR,
    actorKind: "system",
    targetCollection: "model_routes",
    targetId: tier,
    category: MODEL_ROUTE_CATEGORY,
    verdict: ctx.basis.rule,
    before: { provider: ctx.previous?.provider ?? null, model: ctx.previous?.model ?? null },
    after: { provider, model },
    reason: proposal.rationale,
    checks: { proposal: proposal.id, basis: ctx.basis as unknown as Record<string, never> },
    reversible: true,
  });
  return { ok: true, eventId };
};

/**
 * Take a route back: the row goes, the configured order applies again, the ledger says why.
 * `found` is set when someone other than the loop's own recheck found the fault: the event then
 * carries that actor and what the finding rested on.
 */
export async function withdrawModelRoute(
  route: ModelRoute,
  reason: string,
  found?: { actor: string; evidence: Record<string, string | number> },
): Promise<string | null> {
  await serverServices().modelRoutes.remove(route.tier);
  resetModelRoutes();
  return recordAutonomyEvent({
    action: "model_route_unapplied",
    actor: found?.actor ?? MODEL_ROUTE_ACTOR,
    actorKind: "system",
    targetCollection: "model_routes",
    targetId: route.tier,
    category: MODEL_ROUTE_CATEGORY,
    before: { provider: route.provider, model: route.model },
    after: { order: "configured", ...(found?.evidence ?? {}) },
    reason,
    reversible: true,
  });
}
