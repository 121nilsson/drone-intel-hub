import { createServerFn } from "@tanstack/react-start";
import type { MissingSystem, RecallReport } from "@/entities/drone/recall";
import type { RecallTrendPoint } from "@/shared/contracts/recall-repo";

export interface RecallView {
  latest: RecallReport | null;
  /** The newest runs, oldest first. */
  trend: RecallTrendPoint[];
  /** What the latest report found missing; the same list a gap-collection loop reads. */
  missing: MissingSystem[];
}

/** Latest recall report, its trend and the missing list. Read-only. */
export const fetchRecall = createServerFn({ method: "GET" }).handler(
  async (): Promise<RecallView> => {
    const { serverServices } = await import("@/shared/infra/server-services.server");
    const { recall } = serverServices();
    const [latest, trend] = await Promise.all([recall.latest(), recall.history(26)]);
    return { latest, trend, missing: latest?.missing ?? [] };
  },
);
