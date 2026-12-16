import type { AiPurpose } from "@/shared/contracts/ai-usage-repo";

// These are generation ceilings including room for reasoning, independent of the
// historical P95 used to reserve quota before a send.
function outputLimit(purpose?: AiPurpose) {
  switch (purpose) {
    case "requote":
    case "procurement":
    case "adjudication":
    case "evaluation_adjudication":
    case "contradiction":
    case "spec_key":
    case "relevance":
      return 4096;
    case "extraction_tier1":
    case "extraction_tier2":
    case "probe":
    case "translate":
    case "dossier_brief":
    case "briefing":
      return 16384;
    default:
      return 8192;
  }
}

export function outputOptions(provider: string, purpose?: AiPurpose) {
  const override = process.env[provider.toUpperCase() + "_MAX_OUTPUT_TOKENS"]?.trim();
  if (override === "0") return {};
  const ceiling = outputLimit(purpose);
  const limit =
    override && /^[1-9]\d*$/.test(override) ? Math.min(Number(override), ceiling) : ceiling;
  return provider === "groq" ? { max_completion_tokens: limit } : { max_tokens: limit };
}
