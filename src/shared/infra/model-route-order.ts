import { fnv1a } from "@/shared/contracts/proposals";
import type { ModelRoute, RouteTier } from "@/shared/contracts/model-route-repo";
import type { ModelPair } from "@/entities/drone/model-yield";
import { getProviderModel, type AIProvider } from "./ai-providers";

/**
 * Pure rules for which configured provider the proxy tries first. A stored route can only reorder
 * the chain the environment supplies; nothing here can name a provider, model, URL or key that
 * the chain does not already hold.
 */

/**
 * The fixed share of extraction calls that try the next candidate first, so a candidate that
 * would never get traffic still earns evidence. Deterministic per input (a retry of the same post
 * goes the same way) and only for the extraction purposes.
 */
export const EXPLORATION_SHARE = 0.05;

/**
 * The only purposes a route or an exploration touches. The second reader, the jury, the controls,
 * the contradiction check and translation are deliberately absent: they must stay on models that
 * did not extract, and a reordered chain could put them on the extractor.
 */
export function routeTierOf(purpose: unknown): RouteTier | undefined {
  return purpose === "extraction_tier1"
    ? "tier1"
    : purpose === "extraction_tier2"
      ? "tier2"
      : undefined;
}

/** The (provider, model) pairs the proxy would try for a tier, in the configured order. */
export const configuredPairs = (tier: RouteTier, providers: readonly AIProvider[]): ModelPair[] =>
  providers.map((p) => ({ provider: p.name, model: getProviderModel(p, tier) }));

/** A route counts only while its pair is exactly one of the configured pairs. */
export function routeInChain(
  route: Pick<ModelRoute, "provider" | "model">,
  tier: RouteTier,
  providers: readonly AIProvider[],
): boolean {
  return configuredPairs(tier, providers).some(
    (c) => c.provider === route.provider && c.model === route.model,
  );
}

/** 0..9999 from the call's own text; the same input always lands in the same bucket. */
export function exploreBucket(input: { system?: string; prompt?: string }): number {
  return parseInt(fnv1a(`${input.system ?? ""}\n${input.prompt ?? ""}`), 36) % 10_000;
}

export const exploresThis = (input: { system?: string; prompt?: string }): boolean =>
  exploreBucket(input) < EXPLORATION_SHARE * 10_000;

/**
 * The chain to try, and the model for its first provider when that is no longer the configured
 * first (the caller's model belongs to the configured first provider only). An ignored route and
 * a chain of one change nothing.
 */
export function orderChain(args: {
  tier: RouteTier;
  providers: readonly AIProvider[];
  route?: Pick<ModelRoute, "provider" | "model"> | undefined;
  eligible?: (pair: ModelPair) => boolean;
  explore: boolean;
}): { providers: AIProvider[]; model?: string; via?: "route" | "explore" } {
  let order = [...args.providers];
  let via: "route" | "explore" | undefined;
  const { route } = args;
  if (route && routeInChain(route, args.tier, order) && (!args.eligible || args.eligible(route))) {
    const first = order.find((p) => p.name === route.provider)!;
    if (first !== order[0]) {
      order = [first, ...order.filter((p) => p !== first)];
      via = "route";
    }
  }
  if (args.explore && order.length > 1) {
    const next = order
      .slice(1)
      .find(
        (p) =>
          !args.eligible ||
          args.eligible({ provider: p.name, model: getProviderModel(p, args.tier) }),
      );
    if (next) {
      order = [next, ...order.filter((p) => p !== next)];
      via = "explore";
    }
  }
  if (order[0] === args.providers[0]) return { providers: order };
  return { providers: order, model: getProviderModel(order[0]!, args.tier), via: via! };
}
