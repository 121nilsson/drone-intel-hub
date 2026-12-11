import { createServerFn } from "@tanstack/react-start";
import type { MissRate } from "@/entities/dispatch/relevance-sample";

export interface RelevanceGateView {
  missRate: MissRate;
  /** Learned hint terms with how their admitted posts have done. */
  hints: { term: string; analysed: number; withSystem: number; withdraw: boolean }[];
  /** Whether the loop is on; off means nothing is sampled, recovered or learned. */
  enabled: boolean;
}

/** The gate's measured miss rate (30 days), its controls and its learned terms. Read-only. */
export const fetchRelevanceGate = createServerFn({ method: "GET" }).handler(
  async (): Promise<RelevanceGateView> => {
    const { autonomySwitchEnabled } = await import("@/shared/infra/autonomy/switches.server");
    const { readLearnedHints, readMissRate } =
      await import("@/shared/infra/ingest/relevance-recovery.server");
    const [missRate, hints] = await Promise.all([readMissRate(30), readLearnedHints()]);
    return { missRate, hints, enabled: autonomySwitchEnabled("relevance_recovery") };
  },
);

/** An analyst removes a learned term. It is never learned again. */
export const removeRelevanceHint = createServerFn({ method: "POST" })
  .validator((d: { term: string }) => {
    if (!d || typeof d.term !== "string" || !/^\p{L}{4,40}$/u.test(d.term.trim()))
      throw new Error("Invalid term");
    return { term: d.term.trim().toLowerCase() };
  })
  .handler(async ({ data }) => {
    const { removeLearnedHint } = await import("@/shared/infra/ingest/relevance-recovery.server");
    return { removed: await removeLearnedHint(data.term, "analyst") };
  });
