import { HINT_LANGUAGES, hintTemplate, type HintLanguage } from "@/entities/drone/extraction-hints";
import type { ProposalApplier } from "@/shared/contracts/proposals";

/** What a `prompt` proposal's payload may hold: exactly these two keys. */
export interface PromptHintPayload {
  template: string;
  language: HintLanguage;
}

/**
 * Reads a payload as an extraction hint, or says why not. A `prompt` proposal can only name a
 * sentence of the closed set in entities/drone/extraction-hints.ts and one of the languages it is
 * measured in. It never carries text: a payload with any other key, an unknown template or free
 * prompt text is refused, so nothing a model or a post wrote can reach the prompt this way.
 */
export function readPromptHintPayload(
  payload: Record<string, unknown>,
): { ok: true; hint: PromptHintPayload } | { ok: false; reason: string } {
  if (Object.keys(payload).sort().join(",") !== "language,template")
    return { ok: false, reason: "a prompt proposal is exactly a hint template and a language" };
  const { template, language } = payload;
  if (typeof template !== "string" || !hintTemplate(template))
    return { ok: false, reason: "unknown hint template: a prompt proposal carries no text" };
  if (typeof language !== "string" || !(HINT_LANGUAGES as readonly string[]).includes(language))
    return { ok: false, reason: "unknown language" };
  return { ok: true, hint: { template, language: language as HintLanguage } };
}

/**
 * A hint is one sentence of a closed set beside the versioned prompt, switched on for nine tenths
 * of one language's posts, with the other tenth held out to judge it and one ledger event to take
 * it back. It rewrites nothing stored: low, whatever the proposer says.
 */
export const promptHintApplier: ProposalApplier = {
  kind: "prompt",
  check(draft) {
    const read = readPromptHintPayload(draft.payload);
    if (!read.ok) return read;
    if (draft.target !== `${read.hint.template}:${read.hint.language}`)
      return { ok: false, reason: "the target of a prompt proposal is its template and language" };
    return { ok: true, risk: "low" };
  },
};
