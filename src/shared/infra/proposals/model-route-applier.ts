import type { ProposalApplier } from "@/shared/contracts/proposals";
import { isRouteTier, SAFE_MODEL, type RouteTier } from "@/shared/contracts/model-route-repo";
import { BUILTIN_PROVIDERS } from "@/shared/infra/ai-providers";

/** What a `model_route` proposal's payload may hold: exactly these three keys. */
export interface ModelRoutePayload {
  tier: RouteTier;
  provider: string;
  model: string;
}

/**
 * Reads a payload as a route, or says why not. Exact: an unknown tier, a provider the build does
 * not know or has disabled, a model with characters a model id does not have, a missing key or an
 * extra one is refused. Whether the pair is in the operator's chain NOW is the apply side's
 * question (it needs the environment); this only keeps a payload from carrying anything else.
 */
export function readModelRoutePayload(
  payload: Record<string, unknown>,
): { ok: true; route: ModelRoutePayload } | { ok: false; reason: string } {
  const keys = Object.keys(payload).sort();
  if (keys.join(",") !== "model,provider,tier")
    return { ok: false, reason: "a model route is exactly a tier, a provider and a model" };
  const { tier, provider, model } = payload;
  if (!isRouteTier(tier)) return { ok: false, reason: "unknown tier" };
  if (
    typeof provider !== "string" ||
    !BUILTIN_PROVIDERS.some((p) => p.enabled && p.name === provider)
  )
    return { ok: false, reason: "unknown or disabled provider" };
  if (typeof model !== "string" || !SAFE_MODEL.test(model))
    return { ok: false, reason: "the model id has characters a model id does not have" };
  return { ok: true, route: { tier, provider, model } };
}

/**
 * A route reorders pairs the operator configured, is one row to delete, is bounded by the 5 %
 * exploration and the daily recheck, and changes no catalogue data: low, whatever the proposer
 * says. The target must be the payload's tier.
 */
export const modelRouteApplier: ProposalApplier = {
  kind: "model_route",
  check(draft) {
    const read = readModelRoutePayload(draft.payload);
    if (!read.ok) return read;
    if (draft.target !== read.route.tier)
      return { ok: false, reason: "the target of a model route is its tier" };
    return { ok: true, risk: "low" };
  },
};
