import { fetchSwitches } from "@/shared/infra/autonomy/switches.functions";
import { fetchCostReport } from "@/shared/infra/autonomy/cost-report.functions";
import { fetchOpsStatus } from "@/shared/infra/ops/ops.functions";
import { fetchNotifyStatus } from "@/shared/infra/notify/feed.functions";
import { useServices } from "@/shared/infra/use-services";
import { useCallback } from "react";
import { useShared } from "./use-shared-load";

/**
 * The readings the Operations page shows twice, once among the page figures and once in their
 * panel, and the Engine health page once more, so all show the same answer from one request.
 */
export const useSwitches = () => useShared("ops:switches", fetchSwitches);
export const useCostReport = () => useShared("ops:cost", fetchCostReport);
export const useOpsStatus = () => useShared("ops:status", fetchOpsStatus);
export const useNotifyStatus = () => useShared("ops:notify", fetchNotifyStatus);

/** The last seven days of budgets and traffic, as the AI performance page opens with. */
export function useWeekPerformance() {
  const { aiPerformance } = useServices();
  const fetch = useCallback(() => aiPerformance(7), [aiPerformance]);
  return useShared("ops:performance", fetch);
}
