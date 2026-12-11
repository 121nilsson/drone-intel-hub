import type { ModelRouteBasis, RoutedPair } from "@/entities/drone/model-yield";

/** The tiers a route can name; the same two the proxy resolves a provider's model for. */
export const ROUTE_TIERS = ["tier1", "tier2"] as const;
export type RouteTier = (typeof ROUTE_TIERS)[number];

export const isRouteTier = (v: unknown): v is RouteTier =>
  typeof v === "string" && (ROUTE_TIERS as readonly string[]).includes(v);

/** A model id as providers write them (`vendor/name-1.2`): no spaces, quotes, URLs or control characters. */
export const SAFE_MODEL = /^(?!.*(?:\.\.|:\/\/))[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

/** One stored route (migrations/035): the pair a tier tries first. */
export interface ModelRoute {
  tier: RouteTier;
  provider: string;
  model: string;
  appliedAt: string;
  /** What the choice rested on; the recheck compares the route's later yield with it. */
  basis: ModelRouteBasis;
  /** The pair it replaced, with the verified rate recorded for it. Null when none was recorded. */
  previous: RoutedPair | null;
}

/**
 * Port for the stored routes. The proxy reads them through a snapshot that never throws; only the
 * model-route loop writes them. Methods throw on a storage failure.
 */
export interface ModelRouteRepo {
  all(): Promise<ModelRoute[]>;
  /** Replace the tier's route. */
  put(route: ModelRoute): Promise<void>;
  /** Delete the tier's route; the configured order applies again. */
  remove(tier: RouteTier): Promise<void>;
}
