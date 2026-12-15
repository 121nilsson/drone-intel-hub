import { attemptBand } from "@/entities/ops/ai-metering";
import type { AiAttempt, AttemptOutcome } from "@/shared/contracts/ai-attempts";
import { tariffFor } from "./ai-tariffs.server";
import { AI_PURPOSES, UNLABELLED } from "@/shared/contracts/ai-usage-repo";

/**
 * The one accounting point for AI spend: the proxy calls this once for each physical send.
 *
 * Best effort by design. A call is already paid for when this runs, so a storage failure is logged
 * once and dropped, and the caller does not wait for the write. The store is loaded on demand so
 * the proxy, which browser-facing server functions import, does not pull the database in at load.
 */

let warned = false;

/** A purpose the closed list knows, else `unlabelled` (a browser can send any string). */
export function purposeLabel(purpose: unknown): string {
  return typeof purpose === "string" && (AI_PURPOSES as readonly string[]).includes(purpose)
    ? purpose
    : UNLABELLED;
}

// Only accept identifier-shaped model fields from callers and external replies.
function safeId(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9._:/@+-]{1,200}$/.test(value) ? value : null;
}

export function startAttempt(
  d: { purpose?: unknown; model: string; tier?: string; system: string; prompt: string },
  provider: string,
  kind: AiAttempt["kind"],
  callerFunded: boolean,
) {
  const id = crypto.randomUUID();
  const sentAt = new Date().toISOString();
  const model = safeId(d.model) ?? "unknown";
  const { input: inputFactor, output: outputFactor, ...tariff } = tariffFor(provider, model);
  const start = performance.now();
  let elapsed: number | undefined;
  const stop = () => {
    elapsed ??= Math.max(0, performance.now() - start);
  };
  const finish = (
    outcome: AttemptOutcome,
    reported?: unknown,
    input?: unknown,
    output?: unknown,
  ) => {
    stop();
    const count = (n: unknown) =>
      typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
    void recordAiCall({
      id,
      sentAt,
      kind,
      callerFunded,
      provider,
      model,
      reportedModel: safeId(reported),
      tier: d.tier === "tier1" || d.tier === "tier2" ? d.tier : null,
      purpose: purposeLabel(d.purpose),
      band: attemptBand((d.system?.length ?? 0) + (d.prompt?.length ?? 0)),
      durationMs: elapsed!,
      outcome,
      input: count(input),
      output: count(output),
      inputFactor,
      outputFactor,
      ...tariff,
    });
  };
  return { stop, finish };
}

async function recordAiCall(call: AiAttempt): Promise<void> {
  try {
    const { serverServices } = await import("@/shared/infra/server-services.server");
    const { aiUsage } = serverServices();
    if (aiUsage.recordAttempt) await aiUsage.recordAttempt(call);
    else if (call.outcome === "success" || call.outcome === "unusable") {
      const { purpose, provider, model, input, output } = call;
      await aiUsage.record({ purpose, provider, model, input, output });
    }
  } catch {
    if (!warned) console.warn("[ai-usage] could not record a call (logged once)");
    warned = true;
  }
}

/** For tests: forget that the failure was logged. */
export function resetAiUsageWarning() {
  warned = false;
}
