/** What a chat call takes and returns: the types every part of the AI transport shares. */

import type { AiPurpose } from "@/shared/contracts/ai-usage-repo";

export interface ChatInput {
  baseUrl?: string;
  apiKey?: string;
  model: string;
  system: string;
  prompt: string;
  json: boolean;
  /** Optional: specific provider to use (otherwise uses multi-provider fallback) */
  provider?: string;
  /**
   * Which tier this call belongs to, used to pick each provider's model along a fallback chain.
   *
   * It selects a MODEL, not a ROUTE. Provider order is always priority order, deliberately: the
   * tier routes in ai-providers.ts were written when tier 1 was expected to be served by Groq,
   * and honouring them would silently move tier-1 extraction off the model an operator has
   * configured in NVIDIA_TIER1_MODEL. The routes stay readable configuration; nothing consults
   * them for ordering yet.
   */
  tier?: "tier1" | "tier2";
  /**
   * Why the call is made, for the spend report (ai-usage.server.ts); a call with none is recorded
   * as `unlabelled`. "translate" also makes every provider after the first be asked for its own
   * TRANSLATION model (getProviderTranslateModel) rather than its tier model.
   */
  purpose?: AiPurpose;
  /**
   * The purpose to order the provider chain by, when it is not the one the call is recorded under.
   * Only the known-answer probes set it: a probe is recorded and metered as `probe`, and must
   * still be read by the model route extraction is on, or it would grade a chain nothing uses. A
   * call that sets it never explores. Server callers only; the browser's proxy drops it.
   */
  routeAs?: AiPurpose;
  /**
   * Give up on a pinned provider after one timeout, transport failure or rate limit, as a chain
   * does when another provider follows (a first reading on DeepRelay gets one more try, see
   * `retryReasoning`). For a caller with its own next provider or next question.
   */
  moveOn?: boolean;
  /**
   * Images sent with the prompt, for a vision model. Only `visionCompletion` sets it: the model
   * is then each provider's own vision model, never a tier model. The bytes are third-party
   * content; the caller has already checked their format and size.
   */
  images?: ChatImage[];
}

export interface ChatImage {
  mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  base64: string;
}

export type ChatResult =
  | {
      ok: true;
      content: string;
      provider?: string;
      /**
       * The model that actually produced this reply. After a fall-through that is the serving
       * provider's own model, not the configured one - so provenance recorded from it names what
       * answered, not what was asked for. Absent only for transports that do not report it.
       */
      model?: string;
      /**
       * Tokens the provider reports this call used. Absent when it reports none; a caller that
       * budgets tokens then estimates from the text.
       */
      usage?: { input: number; output: number };
    }
  | {
      ok: false;
      error: string;
      provider?: string;
      /**
       * True when every provider failed for availability reasons (rate limit, credits, auth,
       * provider down, or cooling down after one of those) - retrying later can succeed, and the
       * document is not at fault. False for a timeout, a rejected request or an unusable reply.
       */
      outage?: boolean;
      budgetRetryAt?: string;
      oversized?: boolean;
      /**
       * The calling loop has used its share of the account's day (entities/ops/loop-shares.ts) and
       * no other provider answered. It says nothing about the other loops.
       */
      loopSpent?: boolean;
      /**
       * One provider took the call and gave no usable answer: a timeout, or a reply cut or without
       * content. Kept when a later attempt was refused, unlike `outage`, which is the last one's.
       */
      unanswered?: boolean;
    };

/** Injectable transport so callers choose the RPC bridge (browser) or direct (server task). */
export type ChatTransport = (input: ChatInput) => Promise<ChatResult>;
