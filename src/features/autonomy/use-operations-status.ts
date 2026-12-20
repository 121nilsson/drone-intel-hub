import { fetchSwitches } from "@/shared/infra/autonomy/switches.functions";
import { fetchCostReport } from "@/shared/infra/autonomy/cost-report.functions";
import { fetchOpsStatus } from "@/shared/infra/ops/ops.functions";
import { useShared } from "./use-shared-load";

/**
 * The readings the Operations page shows twice, once among the page figures and once in their
 * panel, so both show the same answer from one request.
 */
export const useSwitches = () => useShared("ops:switches", fetchSwitches);
export const useCostReport = () => useShared("ops:cost", fetchCostReport);
export const useOpsStatus = () => useShared("ops:status", fetchOpsStatus);
