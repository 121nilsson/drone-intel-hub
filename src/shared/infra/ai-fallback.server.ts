/** The fallback chain: providers in order until one answers. */

import {
  getProviderApiKey,
  getProviderBaseUrl,
  getProviderModel,
  getProviderTranslateModel,
  getProviderVisionModel,
  type AIProvider,
} from "./ai-providers";
import type { ChatInput, ChatResult } from "./ai-chat-types";
import { cooling } from "./ai-provider-state.server";
import { attemptLabel } from "./ai-provider-errors.server";
import { callSingleProvider } from "./ai-single-provider.server";

/**
 * Try providers in order until one succeeds.
 *
 * Model selection is per provider, and the highest-priority one is deliberately special: it gets
 * `d.model`, the model the operator actually configured for this tier. Every other provider is
 * asked for its own model - because a model id belongs to one provider's catalogue, and replaying
 * `nvidia/nemotron-3-super-120b-a12b` against Groq is a request guaranteed to fail, which would
 * turn one provider outage into three more doomed ones.
 *
 * So a fallback is a real second attempt, resolved by `getProviderModel(provider, d.tier)`:
 * the provider's tier-specific model if it declares one, else its `defaultModel`.
 *
 * Providers cooling down are skipped without a request. The result is an outage only when every
 * provider failed for availability reasons; one that rejected the request or returned an unusable
 * reply makes it a document-level failure, so a queue does not stall behind a post no provider
 * can handle.
 */
export async function callWithProviders(
  d: ChatInput,
  providers: AIProvider[],
  /** Reshape the request for one provider (translation models want their own prompt format). */
  adapt: (input: ChatInput, provider: AIProvider) => ChatInput = (input) => input,
): Promise<ChatResult> {
  if (providers.length === 0) return { ok: false, error: "No AI providers configured" };

  const trace = { key: crypto.randomUUID(), ordinal: 0 };
  const used: string[] = [];
  const skipped: string[] = [];
  let lastError = "All providers failed";
  let allOutage = true;
  let oversized = false;
  let loopSpent = false;
  let budgetRetryAt: string | undefined;

  // The configured model belongs to the highest-priority provider; every other provider is asked
  // for its own model for this tier. Resolved once, so the cooldown check and the call agree.
  const ownModel = (p: AIProvider) =>
    d.images?.length
      ? (getProviderVisionModel(p) ?? getProviderModel(p, d.tier))
      : d.purpose === "translate"
        ? getProviderTranslateModel(p)
        : getProviderModel(p, d.tier);
  const modelFor = (p: AIProvider) => (p === providers[0] ? d.model || ownModel(p) : ownModel(p));
  const ready = providers.filter((p) => {
    const parked = cooling(p.name, modelFor(p));
    if (parked)
      skipped.push(`${p.name}:${modelFor(p)} (${parked.reason}, ${Math.ceil(parked.ms / 1000)}s)`);
    return !parked;
  });
  const coolingNote = skipped.length ? ` Cooling down: ${skipped.join(", ")}.` : "";
  if (!ready.length) {
    return {
      ok: false,
      error: `All providers unavailable.${coolingNote}`,
      provider: providers.map((p) => p.name).join(", "),
      outage: true,
    };
  }

  for (const [index, provider] of ready.entries()) {
    const apiKey = getProviderApiKey(provider);
    const providerInput: ChatInput = adapt(
      {
        ...d,
        baseUrl: getProviderBaseUrl(provider),
        ...(apiKey ? { apiKey } : {}),
        model: modelFor(provider),
      },
      provider,
    );
    used.push(`${provider.name}:${providerInput.model}`);
    const hasNext = index < ready.length - 1;

    try {
      const result = await callSingleProvider(providerInput, provider, {
        fallThrough: hasNext,
        fallback: index > 0,
        trace,
        serverKey: !!apiKey,
      });
      if (result.ok) return { ...result, provider: provider.name };
      if (result.oversized) oversized = true;
      if (result.loopSpent) loopSpent = true;
      if (result.budgetRetryAt && (!budgetRetryAt || result.budgetRetryAt < budgetRetryAt))
        budgetRetryAt = result.budgetRetryAt;
      lastError = result.error;
      if (!result.outage) allOutage = false;
    } catch (e) {
      const errorMsg = e instanceof Error ? e.message : "Unknown error";
      lastError = errorMsg;
      allOutage = false;
      // callSingleProvider logs its own give-up line; this only covers a throw it could not.
      console.warn(
        `[ai-proxy] threw — ${attemptLabel(provider.name, getProviderBaseUrl(provider), providerInput.model, d.tier)} — ${errorMsg}`,
      );
    }
    // The chain moving on is the interesting moment: which provider, which model, and that the
    // previous one failed. Without this, a log shows isolated failures with no indication that a
    // different model was tried next.
    if (hasNext) {
      const next = ready[index + 1]!;
      console.warn(
        `[ai-proxy] falling through — ${provider.name} failed (${lastError}) — next: ${next.name} with its own ${d.purpose ?? d.tier ?? "tier"} model (${modelFor(next)})`,
      );
    }
  }

  return {
    ok: false,
    // The models are named because "Groq: nvidia/nemotron..." is the diagnostic that tells an
    // operator the chain is wired wrong; without it a total outage is indistinguishable from a
    // misconfigured model on every provider.
    error: `All providers ${allOutage ? "unavailable" : "failed"}. Last error: ${lastError}. Tried: ${used.join(", ")}.${coolingNote}`,
    provider: ready.map((p) => p.name).join(", "),
    outage: allOutage,
    ...(oversized && allOutage ? { oversized: true } : {}),
    ...(loopSpent && allOutage ? { loopSpent: true } : {}),
    ...(budgetRetryAt && allOutage ? { budgetRetryAt } : {}),
  };
}
