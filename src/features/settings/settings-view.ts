import type { ProviderEnvConfig } from "@/shared/contracts/ai";
import type { RouteCandidateRow, RouteTierRow } from "@/shared/contracts/model-route-report";

/**
 * What the Settings page derives from the server's configuration and the route report, kept apart
 * from the components so each reading can be tested on its own.
 */

/** A model id like `nvidia/nemotron-3-super-120b-a12b` is namespaced to one provider's catalogue
 * and does not exist on the others. Bare ids (`gpt-4o`) are ambiguous, so only a namespace counts. */
export function isNamespaced(model: string): boolean {
  return /^[a-z0-9_-]+\//i.test(model.trim());
}

/** `deeprelay/glm-5.3-flash` on deeprelay reads as `glm-5.3-flash`: the provider is shown beside it. */
export function modelOn(provider: string, model: string): string {
  return model.startsWith(`${provider}/`) ? model.slice(provider.length + 1) : model;
}

export interface ChainStep {
  provider: string;
  model: string;
}

export type ExtractionTier = "tier1" | "tier2";

/**
 * The providers a tier's call goes to, in the order they are tried. Only providers with a key are
 * tried. The first is handed the configured model verbatim; every one after it is handed its own
 * model for the tier, so a fallback is a real second attempt and not a replay of an id it lacks.
 */
export function chainFor(env: ProviderEnvConfig, tier: ExtractionTier): ChainStep[] {
  const r = env.routing;
  const requested = tier === "tier1" ? env.tier1Model : env.tier2Model;
  // With no key on the server, extraction runs on the built-in engine whatever model is named.
  if (!r) return requested && env.hasKey ? [{ provider: "", model: requested }] : [];
  const tried = r.providers.filter((p) => r.available.includes(p.name));
  return tried.map((p, i) => ({
    provider: p.name,
    model: i === 0 && requested ? requested : p[`${tier}Model`],
  }));
}

/**
 * The chain with the system's own first choice in front, when the model choice loop has moved one:
 * the routed chain puts the stored pair first and keeps the rest in their configured order.
 */
export function withChosenFirst(chain: readonly ChainStep[], chosen?: ChainStep): ChainStep[] {
  if (!chosen) return [...chain];
  const same = (s: ChainStep) => s.provider === chosen.provider && s.model === chosen.model;
  const rest = chain.filter((s) => !same(s) && s.provider !== chosen.provider);
  return [chosen, ...rest];
}

/**
 * The tier models only their first provider can serve. While that provider is up they are what
 * runs; when it goes down the tier runs on a different model, which changes extraction quality
 * without anything looking broken, so the page says so.
 */
export function singleProviderModels(env: ProviderEnvConfig): string[] {
  return (["tier1", "tier2"] as const)
    .filter((t) => chainFor(env, t).length > 1)
    .map((t) => (t === "tier1" ? env.tier1Model : env.tier2Model))
    .filter((m): m is string => !!m && isNamespaced(m))
    .filter((m, i, all) => all.indexOf(m) === i);
}

/** Under this many verdicts a verified rate is shown with its range and called too few to tell. */
export const TOO_FEW = 20;

/** The upper end of the verified-rate axis: the widest range rounded up to a tenth, at least 50%. */
export function rateAxisMax(tiers: readonly RouteTierRow[]): number {
  const top = Math.max(
    0.5,
    ...tiers.flatMap((t) => t.candidates.filter((c) => c.rate !== null).map((c) => c.upper)),
  );
  // Rounded first, so 0.7 stays 0.7 rather than 0.7000000000000001 rounding up to 0.8.
  return Math.min(1, Math.ceil(Math.round(top * 1000) / 100) / 10);
}

/** Cost per verified claim as a figure and what it is measured in. */
export function costText(c: RouteCandidateRow["cost"]): { value: string; unit: string } | null {
  if (c === null) return null;
  if (c.unit === "quota") return { value: `${(c.value * 100).toPrecision(3)}%`, unit: "of a week" };
  if (c.unit === "usd") return { value: `$${c.value.toFixed(4)}`, unit: "per claim" };
  return { value: Math.round(c.value).toLocaleString("en"), unit: "tokens" };
}

/** "configured" reads as how the first choice was made; a stored choice keeps its own words. */
export function whyText(why: string): string {
  return why === "configured" ? "First choice as configured" : `First choice, ${why}`;
}
