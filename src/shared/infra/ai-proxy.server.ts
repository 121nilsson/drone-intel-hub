/**
 * OpenAI-compatible chat transport.
 *
 * This is a plain function, not a server function, so it can be called from the Nitro task
 * runner as well as from a request. Server functions need a Start request context
 * (AsyncLocalStorage), which does not exist on a cron tick - calling one from a scheduled
 * task fails with "No Start context found in AsyncLocalStorage".
 *
 * Supports multi-provider fallback: if one provider fails or times out, automatically
 * tries the next available provider.
 */

import {
  getProvider,
  getProviderVisionModel,
  getVisionProviders,
  getTranslationModel,
  getTranslationProviders,
  getAvailableProviders,
  isMultiProviderEnabled,
  type AIProvider,
} from "./ai-providers";
import { routedChain } from "./model-route.server";
import type { AiPurpose } from "@/shared/contracts/ai-usage-repo";
import { detectLanguageWithEvidence } from "@/entities/normalization/language";
import { detectLanguagePreD0 } from "@/entities/normalization/language-legacy";
import type { ChatImage, ChatInput, ChatResult } from "./ai-chat-types";
import { callSingleProvider } from "./ai-single-provider.server";
import { callWithProviders } from "./ai-fallback.server";

export type { ChatImage, ChatInput, ChatResult, ChatTransport } from "./ai-chat-types";
export { providerPauses, providerRpm, resetProviderState } from "./ai-provider-state.server";

/** Talks to any OpenAI-compatible endpoint. Credentials fall back to the environment so a
 *  key in .env.local never has to reach the browser.
 *
 *  Rate-limit and transient server responses are retried internally with backoff rather than
 *  surfacing as a failed extraction: a 429 on one post should cost a second, not abandon the
 *  rest of the source. The body is built once and reused - a string body is safe to replay.
 *
 *  When more than one provider has a key, a failure falls through to the next one (see
 *  callWithProviders). A provider cooling down after a quota, credit, auth or outage failure is
 *  skipped until its cooldown ends.
 */
export async function chatCompletionOnce(d: ChatInput): Promise<ChatResult> {
  const specificProvider = d.provider ? getProvider(d.provider) : undefined;

  // A pinned provider is used alone: the caller asked for that one.
  if (specificProvider)
    return callSingleProvider(d, specificProvider, { fallThrough: d.moveOn === true });

  if (isMultiProviderEnabled()) {
    // The one place a tier's chain is built. A stored route or an exploration call may move
    // another configured provider to the front, only ever for extraction (model-route.server.ts).
    const chain = await routedChain(d, getAvailableProviders());
    return callWithProviders(
      chain.model === undefined ? d : { ...d, model: chain.model },
      chain.providers,
    );
  }

  // Single provider mode (backward compatible)
  return callSingleProvider(d);
}

/**
 * Translate on the server's own route (TRANSLATE_PROVIDER, TRANSLATE_MODEL), not on the tier route.
 * The browser's model setting is never consulted: before the server's configuration reaches the
 * browser it holds the Groq default, which the first provider rejects.
 */
export async function translateCompletion(d: {
  system: string;
  prompt: string;
}): Promise<ChatResult> {
  const providers = getTranslationProviders();
  const first = providers[0];
  const input: ChatInput = {
    ...d,
    json: false,
    tier: "tier1",
    purpose: "translate",
    model: first ? getTranslationModel(first, providers) : "nvidia/riva-translate-4b-instruct-v2",
  };
  // Nothing configured: let the usual path fail with the message that names the variable to set.
  if (!first) return chatCompletionOnce(input);
  // Riva-Translate reads its system message as the language pair ("ru-en"), not as an instruction.
  // Given an instruction and English text it has no target and answers in a language of its own
  // choosing (Norwegian, in a dossier), so a known source gets its pair; anything else keeps the
  // instruction, which it follows for non-English text.
  const pair = riva.pairFor(d.prompt);
  const adapt = (call: ChatInput, p: AIProvider): ChatInput =>
    pair && riva.is(getTranslationModel(p, providers)) ? { ...call, system: pair } : call;
  return providers.length > 1
    ? callWithProviders(input, providers, adapt)
    : callSingleProvider(adapt(input, first), first);
}

/**
 * Ask a vision model about one or more images. The route is its own, like translation: only
 * providers with `${NAME}_VISION_MODEL` set take part, each with that model, in priority order.
 * `only` narrows it to the named providers (a second reader must be another one than the first).
 * With no vision model configured nothing is called and the answer says which variable to set.
 */
export async function visionCompletion(d: {
  system: string;
  prompt: string;
  images: ChatImage[];
  json: boolean;
  purpose: AiPurpose;
  only?: readonly string[];
}): Promise<ChatResult> {
  const { only, ...rest } = d;
  const providers = getVisionProviders().filter((p) => !only || only.includes(p.name));
  const first = providers[0];
  if (!first)
    return {
      ok: false,
      error: only
        ? `No vision model configured for ${only.join(", ")}`
        : "No vision model configured: set <PROVIDER>_VISION_MODEL for a provider that has a key",
      outage: false,
    };
  if (!d.images.length) return { ok: false, error: "No image to read", outage: false };
  const input: ChatInput = { ...rest, model: getProviderVisionModel(first)! };
  if (providers.length > 1) return callWithProviders(input, providers);
  const result = await callSingleProvider(input, first);
  return { ...result, provider: first.name };
}

/** The vision models configured, as "provider:model", for a task run's note and the reader's identity. */
export function visionReaders(): { provider: string; model: string }[] {
  return getVisionProviders().map((p) => ({ provider: p.name, model: getProviderVisionModel(p)! }));
}

/** Reasons of a non-decisive Cyrillic result: the language is a routing guess, so it is logged. */
const CYRILLIC_GUESS_REASONS: ReadonlySet<string> = new Set([
  "cyrillic_undetermined",
  "cyrillic_mixed",
  "conflicting_evidence",
]);

/** What is specific to NVIDIA's Riva-Translate models. */
const riva = {
  is: (model: string) => /riva-translate/i.test(model),
  /** The system message that names the pair, for the sources this catalogue reads. */
  pairFor(text: string): string | null {
    // Routing uses the rule from before D0, always: detector 3.1.0 is not approved for production
    // use of decisive decisions (2026-11-27), so its answer never chooses the pair.
    const routed = detectLanguagePreD0(text);
    // Diagnostics only: when the D0 detector cannot place Cyrillic text, log its reason and
    // counts (never the text). The log does not affect the pair.
    const { decisive, reason, evidence } = detectLanguageWithEvidence(text);
    if (!decisive && CYRILLIC_GUESS_REASONS.has(reason)) {
      const e = evidence;
      console.warn(
        `[ai-proxy] translation language undetermined — ${reason} — cyrillic=${e.cyrillic} latin=${e.latin} uk_only=${e.ukrainianOnly} ru_only=${e.russianOnly} uk_in_names=${e.ukrainianOnlyInNames} ru_in_names=${e.russianOnlyInNames} uk_evidence=${e.ukrainianEvidenceDistinct} uk_channels=${e.ukrainianChannels.join("+") || "-"} ru_evidence=${e.russianEvidenceDistinct} ru_channels=${e.russianChannels.join("+") || "-"}; routing as ${routed}-en`,
      );
    }
    return routed === "ru" || routed === "uk" ? `${routed}-en` : null;
  },
};
