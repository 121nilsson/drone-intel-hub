import type { ChatTransport } from "../ai-proxy.server";
import { chatCompletionOnce } from "../ai-proxy.server";
import { HeuristicExtractor } from "../heuristic-ai";
import { OpenAICompatibleExtractor } from "../openai-compatible-ai";
import { openAIProcurementExtractor } from "../procurement-extractor";
import { readProviderEnvConfig } from "../provider-env.server";
import { DEFAULT_SETTINGS } from "../settings-defaults";
import { extractionHintProvider } from "./extraction-hints.server";
import type { PipelineDeps } from "./pipeline-types";

/** The extraction half of the pipeline's dependencies: everything but the repositories. */
export type ServerExtraction = Omit<
  PipelineDeps,
  "drones" | "candidates" | "procurements" | "taxonomies" | "taxonomyCandidates"
>;

export type ServerModelConfig = Awaited<ReturnType<typeof serverModelConfig>>;

/** Whether a provider key is set, and the settings the server's model calls are made with. */
export async function serverModelConfig() {
  const env = await readProviderEnvConfig();
  return {
    useRemote: env.hasKey,
    cfg: {
      ...DEFAULT_SETTINGS,
      baseUrl: env.baseUrl ?? DEFAULT_SETTINGS.baseUrl,
      tier1Model: env.tier1Model ?? DEFAULT_SETTINGS.tier1Model,
      tier2Model: env.tier2Model ?? DEFAULT_SETTINGS.tier2Model,
      apiKey: "",
    },
  };
}

/**
 * The extractors, gates and thresholds the scheduled sync runs the pipeline with. One place, so
 * the known-answer probes (evaluation:probes) measure the chain the sync actually runs: the same
 * provider resolution, models, prompts and thresholds. `chat` is the only thing a caller may
 * change, and only to label and count its own calls; `probe` is how the probes say who they are,
 * so they get the applied extraction hints on every post and never one on trial.
 *
 * Any provider with a key enables AI, and the models are the ones the chain sends first - the
 * same resolution the Settings page and the browser use (see readProviderEnvConfig). The
 * transport is called directly: a cron tick has no Start request context, so routing through the
 * chatCompletion server function would throw.
 */
export async function serverExtraction(
  chat: ChatTransport = chatCompletionOnce,
  config?: ServerModelConfig,
  opts: { probe?: boolean } = {},
): Promise<ServerExtraction> {
  const { useRemote, cfg } = config ?? (await serverModelConfig());
  const hints = useRemote ? await extractionHintProvider(opts) : undefined;
  // Refresh dynamic heuristic rules (never throws; falls back to static lexicons).
  const { getOrRefreshRuleSnapshot } =
    await import("@/shared/infra/heuristics/rule-registry.server");
  await getOrRefreshRuleSnapshot();
  return {
    ...(useRemote
      ? {
          procurementExtractor: openAIProcurementExtractor(
            { baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.tier2Model },
            chat,
          ),
        }
      : {}),
    tier1: useRemote
      ? new OpenAICompatibleExtractor(1, cfg, chat, hints)
      : new HeuristicExtractor(1),
    tier2: useRemote
      ? new OpenAICompatibleExtractor(2, cfg, chat, hints)
      : new HeuristicExtractor(2),
    heuristic: new HeuristicExtractor(1),
    fallback: new HeuristicExtractor(1),
    ...(hints ? { hintStamp: (raw: string) => hints(raw)?.stamp } : {}),
    heuristicFirst: DEFAULT_SETTINGS.heuristicFirst,
    // A provider outage leaves the post pending for the next tick instead of recording a
    // heuristic-only result as final.
    deferOnOutage: true,
    escalationThreshold: DEFAULT_SETTINGS.escalationThreshold,
    autoMergeThreshold: DEFAULT_SETTINGS.autoMergeThreshold,
    autoPromoteThreshold: DEFAULT_SETTINGS.autoPromoteThreshold,
    autoDiscardThreshold: DEFAULT_SETTINGS.autoDiscardThreshold,
  };
}
