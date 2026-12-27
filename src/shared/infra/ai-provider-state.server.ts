/**
 * What this process remembers about each provider and model: request pacing, cooldowns, refused
 * request options and timeout streaks. One instance, shared by every caller.
 */

export const env = (k: string) => {
  const v = process.env[k]?.trim();
  return v ? v : undefined;
};

/**
 * Request pacing.
 *
 * A provider caps requests per minute per key, and the counter is per key rather than per
 * caller - a cron tick, a manual sync and a browser tab all draw on the same budget. So the
 * spacing lives here, in the one function every caller shares: each call reserves its start
 * slot at least `60s / rpm` after the previous reservation *for the same provider*, which caps
 * the aggregate rate per key no matter how many callers are in flight. Providers do not share a
 * budget, so one being throttled never slows another. `${NAME}_RPM` overrides PROVIDER_RPM for one
 * provider; 0 disables pacing (a self-hosted vLLM has no such cap).
 */
const rpm = Number(env("PROVIDER_RPM") ?? 35);
const MIN_SPACING_MS = Number.isFinite(rpm) && rpm > 0 ? Math.ceil(60_000 / rpm) : 0;

/** Requests per minute the pacer allows per provider, or 0 when pacing is disabled. */
export const providerRpm = () => (MIN_SPACING_MS ? rpm : 0);

function spacingFor(provider: string): number {
  const own = env(`${provider.toUpperCase()}_RPM`);
  if (own === undefined) return MIN_SPACING_MS;
  const n = Number(own);
  return Number.isFinite(n) && n > 0 ? Math.ceil(60_000 / n) : 0;
}

interface ProviderState {
  /** The earliest time the next call may start. Monotonic via Date.now() under fake timers. */
  nextSlot: number;
  /**
   * Set by a 429. The limit is per key, so once one caller is told to back off every other
   * caller sharing the key would be refused too - they all wait, not just the one that got the
   * 429. Applies even with pacing off, since a Retry-After is the provider's own word.
   */
  pausedUntil: number;
}

const providerState = new Map<string, ProviderState>();

export function stateFor(provider: string): ProviderState {
  let s = providerState.get(provider);
  if (!s) {
    s = { nextSlot: 0, pausedUntil: 0 };
    providerState.set(provider, s);
  }
  return s;
}

/**
 * Set when a provider gives up for availability reasons. A fallback chain skips it until then
 * instead of paying for the same refusal on every document.
 *
 * Keyed by provider for failures of the account (rejected key, no credits, provider down) and by
 * provider + model for failures of one model (a 429, repeated timeouts). Groq's limits are per
 * model, and a slow tier-2 model says nothing about the tier-1 model on the same key - parking
 * the whole provider would throw away budget that is still there.
 */
const cooldowns = new Map<string, { until: number; reason: string }>();
export const modelKey = (provider: string, model: string) => `${provider}:${model}`;

/**
 * Provider + model pairs that refused the output limit (a request over the model's own maximum,
 * or over its context together with the prompt). They are sent without one for the rest of the
 * process, as before limits existed, instead of paying a refusal on every call.
 */
export const limitRejected = new Set<string>();

/** Provider + model pairs that refused `temperature: 0`; sent without it from then on. */
export const temperatureRejected = new Set<string>();

/**
 * Provider + model + level, for each reasoning effort a model refused; not sent to it again. By
 * level, since a model that refuses "low" or "none" may take the "high" tier 2 asks with.
 */
export const reasoningRejected = new Set<string>();

/** Consecutive timeouts per provider + model; any HTTP response resets the count. */
export const consecutiveTimeouts = new Map<string, number>();
/** Two timeouts in a row means the model is overloaded, not that one post was too long. */
export const TIMEOUTS_BEFORE_COOLDOWN = 2;
export const TIMEOUT_COOLDOWN_MS = 5 * 60_000;

/** Process-local scheduling state. Only emit configured model IDs, never caller input. */
export function providerPauses(provider: string, models: readonly string[]) {
  const now = Date.now();
  const pauses: { model: string; until: string; reason: string }[] = [];
  for (const model of ["", ...new Set(models)]) {
    const c = cooldowns.get(model ? modelKey(provider, model) : provider);
    if (c && c.until > now)
      pauses.push({ model, until: new Date(c.until).toISOString(), reason: c.reason });
  }
  const until = providerState.get(provider)?.pausedUntil ?? 0;
  return { pauses, ...(until > now ? { throttledUntil: new Date(until).toISOString() } : {}) };
}

/** Forget pacing and cooldowns. For tests; a process restart does the same. */
export function resetProviderState() {
  providerState.clear();
  cooldowns.clear();
  consecutiveTimeouts.clear();
  limitRejected.clear();
  temperatureRejected.clear();
  reasoningRejected.clear();
}

/** Reserve this caller's start slot on `provider` and wait for it. */
export function pace(provider: string): Promise<void> {
  const s = stateFor(provider);
  const spacing = spacingFor(provider);
  const now = Date.now();
  let turn = Math.max(now, s.pausedUntil);
  if (spacing) {
    // Anchoring on `turn` keeps a burst from walking `nextSlot` arbitrarily far ahead.
    turn = Math.max(turn, s.nextSlot);
    s.nextSlot = turn + spacing;
  }
  const delay = turn - now;
  return delay > 0 ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve();
}

/** The cooldown still running for this provider or this model on it, whichever ends later. */
export function cooling(
  provider: string,
  model: string,
): { ms: number; reason: string } | undefined {
  let found: { ms: number; reason: string } | undefined;
  for (const key of [provider, modelKey(provider, model)]) {
    const c = cooldowns.get(key);
    const ms = c ? c.until - Date.now() : 0;
    if (c && ms > 0 && (!found || ms > found.ms)) found = { ms, reason: c.reason };
  }
  return found;
}

/**
 * How long, and at what scope, a provider sits out after giving up with `status`. Undefined: not
 * an availability failure.
 */
const MAX_COOLDOWN_MS = 60 * 60_000;
/**
 * A model id the provider does not have will not exist for the next document either, and without
 * this the chain re-pays that doomed request on every post (seen live: both tiers re-asking
 * NVIDIA for a retired id). The window only has to bridge the gap until the configuration is
 * fixed - which is what a restart re-reads anyway.
 */
const CONFIG_COOLDOWN_MS = 30 * 60_000;

/**
 * Whether a 400's own explanation says the model is what is missing: "does not exist",
 * "not found", "no such model". Deliberately narrow - "unsupported", "too large" and the json-mode
 * wording are about this request, and a post the provider choked on must not condemn a model
 * every other document can use.
 */
function namesMissingModel(said: string): boolean {
  return (
    /\bmodel\b/i.test(said) &&
    /(does\s+not\s+exist|not\s+found|no\s+such\b|unknown\s+model)/i.test(said)
  );
}

export function cooldownFor(
  status: number,
  retryAfter?: number,
  said = "",
): { ms: number; scope: "model" | "provider" } | undefined {
  // Uncapped by MAX_BACKOFF_MS on purpose: a daily-quota 429 can say "come back in hours", and
  // honouring it is what stops the chain from re-asking on every document.
  if (status === 429)
    return { ms: Math.min(MAX_COOLDOWN_MS, Math.max(60_000, retryAfter ?? 0)), scope: "model" };
  if (status === 401 || status === 402 || status === 403)
    return { ms: 15 * 60_000, scope: "provider" };
  if (status === 425 || status === 500 || status === 502 || status === 503 || status === 504)
    return { ms: 30_000, scope: "provider" };
  // A config error, not an availability one: parked per model so the provider's other models
  // keep serving. 404 is unambiguous (model id or endpoint path wrong for this provider).
  if (status === 404) return { ms: CONFIG_COOLDOWN_MS, scope: "model" };
  // 400 only when the provider itself names the missing model - otherwise it stays document-level.
  if (status === 400 && namesMissingModel(said)) return { ms: CONFIG_COOLDOWN_MS, scope: "model" };
  return undefined;
}

export function coolDown(key: string, ms: number, reason: string) {
  const until = Date.now() + ms;
  const prev = cooldowns.get(key);
  if (!prev || prev.until < until) cooldowns.set(key, { until, reason });
}
