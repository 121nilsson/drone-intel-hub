import type { Adjudicator } from "@/shared/contracts/ai";
import { modelFamily } from "@/entities/drone/identity-jury";
import { chatCompletionOnce, type ChatTransport } from "@/shared/infra/ai-proxy.server";
import { juryReaders } from "@/shared/infra/identity/jury.server";
import { openAICompatibleAdjudicator } from "@/shared/infra/openai-compatible-ai";

type Config = Parameters<typeof openAICompatibleAdjudicator>[0];

/**
 * The adjudicator that asks a match the deep model could not settle a second time, with a model
 * of a different family, chosen the way the identity jury picks its readers (`juryReaders`:
 * JURY_READERS, else deeprelay's two tiers). Two readers of one family are one reader, so when
 * every configured reader is the deep model's own family there is no second asking, and the
 * caller says so in the triage report instead of guessing a model.
 */
export function secondAdjudicator(
  cfg: Config,
): { adjudicate: Adjudicator } | { unavailable: string } {
  const readers = juryReaders();
  if (!readers) return { unavailable: "no second model family configured (see JURY_READERS)" };
  const first = modelFamily(cfg.tier2Model);
  const reader = readers.find((r) => modelFamily(r.model) !== first);
  if (!reader)
    return { unavailable: `every configured reader is the deep model's family (${first})` };
  // The adjudicator names the deep model in its request; pinned here to the other reader.
  const transport: ChatTransport = (input) =>
    chatCompletionOnce({ ...input, provider: reader.provider, model: reader.model });
  return { adjudicate: openAICompatibleAdjudicator(cfg, transport) };
}
