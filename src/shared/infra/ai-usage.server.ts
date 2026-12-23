import { budgetPolicy } from "./ai-budget.server";
import { reserveOutput, type BudgetPolicy } from "@/entities/ops/ai-budget";
import { attemptBand } from "@/entities/ops/ai-metering";
import type { AiAttempt, AttemptOutcome } from "@/shared/contracts/ai-attempts";
import { tariffFor } from "./ai-tariffs.server";
import { AI_PURPOSES, UNLABELLED } from "@/shared/contracts/ai-usage-repo";

/**
 * The one accounting point for AI spend: the proxy calls this once for each physical send.
 *
 * Capped calls require a durable debit before dispatch and await settlement. If settlement
 * fails, the debit remains. Uncapped observation stays best effort. The store is loaded on demand so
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

export async function startAttempt(
  d: {
    purpose?: unknown;
    model: string;
    tier?: string;
    system: string;
    prompt: string;
    images?: readonly unknown[];
  },
  provider: string,
  kind: AiAttempt["kind"],
  callerFunded: boolean,
  trace?: { key: string; ordinal: number },
) {
  const id = crypto.randomUUID();
  let sentAt = new Date().toISOString();
  const model = safeId(d.model) ?? "unknown";
  const { input: inputFactor, output: outputFactor, ...tariff } = tariffFor(provider, model);
  const characters = (d.system?.length ?? 0) + (d.prompt?.length ?? 0);
  // Match the reader's conservative estimate for Cyrillic reports.
  const charsPerToken = /\p{Script=Cyrillic}/u.test(d.prompt) ? 3 : 4;
  const input = Math.ceil(characters / charsPerToken) + 16 + (d.images?.length ?? 0) * 1500;
  const proposed = {
    ...(trace ? { requestKey: trace.key, sendOrder: trace.ordinal } : {}),
    reservedInput: input,
    reservedOutput: reserveOutput(0, null),
    id,
    sentAt,
    kind,
    callerFunded,
    provider,
    model,
    tier: d.tier === "tier1" || d.tier === "tier2" ? d.tier : null,
    purpose: purposeLabel(d.purpose),
    band: attemptBand(characters),
    inputFactor,
    outputFactor,
    ...tariff,
  } satisfies import("@/shared/contracts/ai-budget").ProposedAttempt;
  let policy: BudgetPolicy | null = null;
  if (!callerFunded) {
    try {
      policy = budgetPolicy(provider);
    } catch {
      return { blocked: true as const, reason: "Invalid budget configuration for " + provider };
    }
    if (policy) {
      try {
        const { serverServices } = await import("./server-services.server");
        const budget = serverServices().aiUsage.budget;
        if (!budget) throw new Error("Missing budget store");
        const decision = await budget.admit(policy, proposed, input);
        if (!decision.allowed)
          return {
            blocked: true as const,
            oversized: decision.oversized,
            loopSpent: decision.scope === "loop",
            retryAt: decision.retryAt,
            reason: `AI budget deferred: ${decision.scope} ${decision.direction}, retry at ${decision.retryAt}`,
          };
        sentAt = decision.sentAt;
      } catch {
        return { blocked: true as const, reason: "AI budget storage unavailable for " + provider };
      }
    }
  }
  const start = performance.now();
  let elapsed: number | undefined;
  const stop = () => {
    elapsed ??= Math.max(0, performance.now() - start);
  };
  if (trace) trace.ordinal++;
  const finish = (
    outcome: AttemptOutcome,
    reported?: unknown,
    input?: unknown,
    output?: unknown,
  ) => {
    stop();
    const count = (n: unknown) =>
      typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
    const write = recordAiCall(
      {
        ...proposed,
        sentAt,
        reportedModel: safeId(reported),
        durationMs: elapsed!,
        outcome,
        input: count(input),
        output: count(output),
      },
      policy,
    );
    return policy ? write : undefined;
  };
  return { blocked: false as const, stop, finish };
}

async function recordAiCall(call: AiAttempt, policy: BudgetPolicy | null): Promise<void> {
  try {
    const { serverServices } = await import("@/shared/infra/server-services.server");
    const { aiUsage } = serverServices();
    if (aiUsage.recordAttempt) {
      await aiUsage.recordAttempt(call);
      if (policy) await aiUsage.budget?.status(policy);
    } else if (call.outcome === "success" || call.outcome === "unusable") {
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
