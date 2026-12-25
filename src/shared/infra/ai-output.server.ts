import type { AiPurpose } from "@/shared/contracts/ai-usage-repo";

// These are generation ceilings including room for reasoning, independent of the
// historical P95 used to reserve quota before a send. Each sits above the largest raw
// output measured for its purpose (ai_attempts, December 2026: 2,590 for procurement,
// 11,138 for tier 2 extraction on GLM), so a ceiling stops a runaway reply without cutting
// an ordinary one. A reply cut at the ceiling, or a request a provider rejects because of
// it, is sent once more without it (ai-single-provider.server.ts): a low ceiling costs an attempt,
// never the answer. A system review (`resendsUncut`) and a first reading (`retryReasoning`) cut
// there are the exceptions.
function outputLimit(purpose: AiPurpose | undefined, promptChars: number) {
  switch (purpose) {
    case "requote":
    case "procurement":
    case "adjudication":
    case "evaluation_adjudication":
    case "contradiction":
    case "spec_key":
    case "relevance":
      return 8192;
    case "translate":
      // A translation is about as long as its source. Asking a small translation model for
      // a fixed 16384 tokens can exceed its context with the prompt, which vLLM rejects.
      return Math.min(16384, Math.max(2048, Math.ceil(promptChars / 2) + 1024));
    case "extraction_tier1":
    case "extraction_tier2":
    case "probe":
    case "dossier_brief":
    case "briefing":
      return 16384;
    default:
      return 8192;
  }
}

/**
 * Whether a reply cut at the ceiling is worth sending again without one. Not for a system review:
 * of the 50 sent again in the four days to 2026-12-23, 44 then ran into the timeout twice, and the
 * loop has its next reader to ask instead (system-review.server.ts).
 */
export const resendsUncut = (purpose: AiPurpose | undefined) => purpose !== "identity";

export function outputOptions(provider: string, purpose?: AiPurpose, promptChars = 0) {
  const override = process.env[provider.toUpperCase() + "_MAX_OUTPUT_TOKENS"]?.trim();
  if (override === "0") return {};
  const ceiling = outputLimit(purpose, promptChars);
  const limit =
    override && /^[1-9]\d*$/.test(override) ? Math.min(Number(override), ceiling) : ceiling;
  return provider === "groq" ? { max_completion_tokens: limit } : { max_tokens: limit };
}

/**
 * A structured reading (every JSON call: extraction, requote, the second reader, controls, probes)
 * is asked at temperature 0. At the provider's default the same post could be read two ways, and
 * that noise lands in the probes' before/after comparison and in the reader's verdicts. Prose
 * (briefings) keeps the default. Some reasoning models refuse the parameter: such a refusal is
 * sent once more without it (ai-proxy.server.ts), like the output limit; a provider whose refusal
 * does not name the parameter is switched off with `<PROVIDER>_JSON_TEMPERATURE=default`.
 */
export function samplingOptions(
  provider: string,
  json: boolean | undefined,
): { temperature?: number } {
  const setting = process.env[provider.toUpperCase() + "_JSON_TEMPERATURE"]?.trim().toLowerCase();
  return json && setting !== "default" ? { temperature: 0 } : {};
}

/**
 * How long a deep reading may think, for the providers whose default does not end in time. Left
 * to itself GLM 5.3 Flash on DeepRelay spent 90% of its output on reasoning on the long posts it
 * finished (December 2026), and on more than half of them it reasoned until the timeout or the
 * output ceiling without an answer; "high" is well under that default. A system review failed the
 * same way: of eight long ones asked both ways on 2026-12-23, all eight were answered at "high", in
 * 10 to 19 s, and four at the default, the rest cut at 8,192 tokens. The other purposes get no
 * level: the second reader earned its votes on controls asked without one, so a change there has to
 * be measured first.
 * Not a default for every provider: on Groq's gpt-oss, whose own default is "medium", the same word
 * asks for more thinking. `<PROVIDER>_TIER2_REASONING_EFFORT` sets another level; `default` sends
 * none.
 */
const DEEP_EFFORT: Readonly<Record<string, string>> = { deeprelay: "high" };
const DEEP_PURPOSES: ReadonlySet<AiPurpose | undefined> = new Set(["extraction_tier2", "identity"]);

export function reasoningOptions(
  provider: string,
  purpose: AiPurpose | undefined,
): { reasoning_effort?: string } {
  if (!DEEP_PURPOSES.has(purpose)) return {};
  const setting = process.env[provider.toUpperCase() + "_TIER2_REASONING_EFFORT"]
    ?.trim()
    .toLowerCase();
  const effort = setting || DEEP_EFFORT[provider];
  return effort && effort !== "default" ? { reasoning_effort: effort } : {};
}

/**
 * The effort to ask with once more when a first reading (tier 1) thought until the output ceiling
 * or the timeout. DeepSeek V4.1 Flash on DeepRelay did that on 27 of 61 long posts on 2026-12-25,
 * those with the most figures, and 7 of the 16 cut replies sent again without a ceiling timed out.
 * Asked not to think it answered eleven of eleven such posts in 7 to 30 s; at "high" none of three.
 * Only the retry: on 37 known-answer posts it found 39 of 49 figures without thinking, 43 with it.
 */
const RETRY_EFFORT: Readonly<Record<string, string>> = { deeprelay: "none" };

export function retryReasoning(
  provider: string,
  purpose: AiPurpose | undefined,
): { reasoning_effort?: string } {
  const effort = purpose === "extraction_tier1" ? RETRY_EFFORT[provider] : undefined;
  return effort ? { reasoning_effort: effort } : {};
}

/** The provider rejected the request because of the reasoning effort it was given. */
export function rejectsReasoning(status: number, said: string): boolean {
  return (status === 400 || status === 422) && /reasoning/i.test(said);
}

/** The provider rejected the request because of the temperature it was given. */
export function rejectsTemperature(status: number, said: string): boolean {
  return (status === 400 || status === 422) && /temperature/i.test(said);
}

/** The provider rejected the request because of the output limit, or limit plus prompt. */
export function rejectsOutputLimit(status: number, said: string): boolean {
  return (
    (status === 400 || status === 422) &&
    /max(?:imum)?[_\s-]*(?:completion[_\s-]*|output[_\s-]*|new[_\s-]*)?tokens|context[_\s-]*(?:length|window)|completion tokens/i.test(
      said,
    )
  );
}
