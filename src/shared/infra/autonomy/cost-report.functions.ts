import { createServerFn } from "@tanstack/react-start";
import type { CostReport } from "@/shared/contracts/cost-report";

/** The Autonomy page's "Cost and yield" panel. Read-only. */
export const fetchCostReport = createServerFn({ method: "GET" }).handler(
  async (): Promise<CostReport> => {
    const { costReport } = await import("./cost-report.server");
    return await costReport();
  },
);
