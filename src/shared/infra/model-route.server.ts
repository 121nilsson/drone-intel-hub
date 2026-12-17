import { automaticCandidate } from "./ai-budget.server";
import type { ModelRoute, RouteTier } from "@/shared/contracts/model-route-repo";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import type { AIProvider } from "./ai-providers";
import { exploresThis, orderChain, routeTierOf } from "./model-route-order";

/**
 * What the proxy reads to decide which configured provider goes first. A snapshot with a TTL that
 * never throws: on any failure (a database outage, a slow query, a missing table) the last good
 * snapshot stands, and with none the configured order does, so reading routes can never stop a
 * call. Same shape as heuristics/rule-registry.server.ts.
 */

const TTL_MS = 30_000;
/** A call must not wait on the database for its order: past this the snapshot is kept as it is. */
const LOAD_TIMEOUT_MS = 1_500;

let snapshot: ReadonlyMap<RouteTier, ModelRoute> = new Map();
let lastChecked = 0;
let inflight: Promise<void> | null = null;

export type RouteLoader = () => Promise<ModelRoute[] | null>;

const serviceLoader: RouteLoader = async () => {
  // Imported on first use, as the rule registry does: a call that never refreshes loads no adapter.
  const { serverServices } = await import("@/shared/infra/server-services.server");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return null;
  return services.modelRoutes.all();
};

async function refresh(loader: RouteLoader): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const rows = await Promise.race([
      loader(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), LOAD_TIMEOUT_MS);
      }),
    ]);
    snapshot = new Map((rows ?? []).map((r) => [r.tier, r]));
  } catch (err) {
    console.warn("[model-route] refresh failed, keeping the last snapshot:", err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The stored routes, refreshed at most every TTL. Never throws. */
export async function storedRoutes(
  opts: { force?: boolean; loader?: RouteLoader } = {},
): Promise<ReadonlyMap<RouteTier, ModelRoute>> {
  try {
    const now = Date.now();
    if (!opts.force && now - lastChecked < TTL_MS) return snapshot;
    lastChecked = now;
    inflight ??= refresh(opts.loader ?? serviceLoader).finally(() => {
      inflight = null;
    });
    await inflight;
  } catch (err) {
    console.warn("[model-route] could not read routes:", err);
  }
  return snapshot;
}

/**
 * The chain an extraction call tries, and the model for its first provider when that is no longer
 * the configured first. Anything but an extraction call, a switch that is off, or a failure to
 * read routes gives back the configured chain untouched. A call that names another purpose to be
 * ordered by (`routeAs`, the known-answer probes) follows the stored route and never explores:
 * it measures the chain in use, and an exploration call is counted as extraction evidence.
 */
export async function routedChain(
  d: { purpose?: unknown; routeAs?: unknown; system?: string; prompt?: string },
  providers: AIProvider[],
  loader?: RouteLoader,
): Promise<{ providers: AIProvider[]; model?: string }> {
  try {
    const tier = routeTierOf(d.routeAs ?? d.purpose);
    if (!tier || providers.length < 2 || !autonomySwitchEnabled("model_route"))
      return { providers };
    const route = (await storedRoutes(loader ? { loader } : {})).get(tier);
    const { providers: order, model } = orderChain({
      tier,
      providers,
      route,
      eligible: automaticCandidate,
      explore: d.routeAs === undefined && exploresThis(d),
    });
    return model === undefined ? { providers } : { providers: order, model };
  } catch (err) {
    console.warn("[model-route] using the configured order:", err);
    return { providers };
  }
}

/** Test hook: forget the snapshot so the next call reloads. */
export function resetModelRoutes() {
  snapshot = new Map();
  lastChecked = 0;
  inflight = null;
}
