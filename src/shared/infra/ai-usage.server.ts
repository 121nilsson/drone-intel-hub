import { AI_PURPOSES, UNLABELLED } from "@/shared/contracts/ai-usage-repo";

/**
 * The one accounting point for AI spend: the proxy calls this for every completed provider reply.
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

export function recordAiCall(call: {
  purpose: unknown;
  provider: string;
  model: string;
  /** The provider's own count; undefined when its reply carried none. */
  usage?: { input: number; output: number } | undefined;
}): Promise<void> {
  return (async () => {
    try {
      const { serverServices } = await import("@/shared/infra/server-services.server");
      await serverServices().aiUsage.record({
        purpose: purposeLabel(call.purpose),
        provider: call.provider,
        model: call.model,
        input: call.usage ? call.usage.input : null,
        output: call.usage ? call.usage.output : null,
      });
    } catch (e) {
      if (!warned) console.warn("[ai-usage] could not record a call (logged once)", e);
      warned = true;
    }
  })();
}

/** For tests: forget that the failure was logged. */
export function resetAiUsageWarning() {
  warned = false;
}
