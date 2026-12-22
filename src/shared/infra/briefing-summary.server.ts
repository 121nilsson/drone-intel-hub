import { createHash } from "node:crypto";
import {
  isBriefingSummaryFresh,
  parseBriefingSummaryStored,
  type BriefingSummaryStored,
} from "@/shared/contracts/briefing-summary";
import { DEFAULT_SETTINGS } from "@/shared/infra/settings-defaults";
import { BRIEFING_SUMMARY_SYSTEM } from "@/shared/contracts/ai";
import { untrusted } from "@/shared/infra/untrusted-text";
import { chatCompletionOnce } from "@/shared/infra/ai-proxy.server";
import { readProviderEnvConfig } from "@/shared/infra/provider-env.server";
import { BRIEFING_SUMMARY_SLOT } from "@/shared/contracts/briefing-repo";
import { serverServices } from "@/shared/infra/server-services.server";

export { BRIEFING_SUMMARY_SLOT };

export function briefingContextFingerprint(context: string): string {
  return createHash("sha256").update(context, "utf8").digest("hex");
}

async function readStored(): Promise<BriefingSummaryStored | null> {
  // An absent row and an unparseable one are both "nothing stored".
  return parseBriefingSummaryStored(await serverServices().briefing.readSummary());
}

async function writeStored(entry: BriefingSummaryStored) {
  await serverServices().briefing.writeSummary(entry);
}

export async function getSharedBriefingSummary(
  context: string,
  now = Date.now(),
): Promise<BriefingSummaryStored | null> {
  // Freshness alone decides. The context is built from the week's posts and changes on every
  // sync; keying reuse on its fingerprint would regenerate the summary (a tier-2 call) on nearly
  // every page view. The summary may lag the live panels by up to the TTL. `context` is kept in
  // the signature for callers and for the fingerprint stored alongside a new summary.
  void context;
  const stored = await readStored();
  if (!stored) return null;
  if (!isBriefingSummaryFresh(stored.generatedAt, now)) return null;
  return stored;
}

export async function putSharedBriefingSummary(
  context: string,
  summary: string,
  generatedAt: number,
): Promise<void> {
  const trimmed = summary.trim();
  if (trimmed.length < 20 || trimmed.length > 20_000) return;
  await writeStored({
    summary: trimmed,
    generatedAt,
    contextFingerprint: briefingContextFingerprint(context),
  });
}

async function summarizeOnServer(context: string): Promise<string> {
  // Async: reading the provider table is a dynamic import, so it is awaited rather than
  // inspected synchronously.
  const env = await readProviderEnvConfig();
  if (!env.hasKey) {
    return `Automated digest (local engine — set a provider key such as GROQ_API_KEY or NVIDIA_API_KEY on the server for narrative analysis).\n\n${context}`;
  }
  // No key or URL here: the transport resolves both per provider, so the summary falls through
  // the same chain as extraction instead of being pinned to one provider's credentials.
  const r = await chatCompletionOnce({
    model: env.tier2Model ?? DEFAULT_SETTINGS.tier2Model,
    json: false,
    system: BRIEFING_SUMMARY_SYSTEM,
    prompt: untrusted(context, "week"),
    tier: "tier2",
    purpose: "briefing",
  });
  if (!r.ok) throw new Error(r.error);
  return r.content;
}

let resolving: Promise<BriefingSummaryStored | null> | undefined;

/**
 * Read cache, or generate once on the server when a provider key is configured. There is one shared
 * summary, so whoever asks while it is looked up or written waits for that one, also with a context
 * that has changed since: once it is stored they would get it anyway.
 */
export function resolveSharedBriefingSummary(
  context: string,
  now = Date.now(),
): Promise<BriefingSummaryStored | null> {
  resolving ??= resolveOnce(context, now).finally(() => {
    resolving = undefined;
  });
  return resolving;
}

async function resolveOnce(context: string, now: number): Promise<BriefingSummaryStored | null> {
  const hit = await getSharedBriefingSummary(context, now);
  if (hit) return hit;
  // Without a database there is nowhere to share a summary, so do not spend a tier-2 call on one.
  if (!serverServices().backend.capabilities.sql) return null;

  const env = await readProviderEnvConfig();
  if (!env.hasKey) return null;

  const summary = await summarizeOnServer(context);
  const generatedAt = Date.now();
  const entry: BriefingSummaryStored = {
    summary,
    generatedAt,
    contextFingerprint: briefingContextFingerprint(context),
  };
  await writeStored(entry);
  return entry;
}
