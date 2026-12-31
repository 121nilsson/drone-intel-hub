import { useCallback } from "react";
import { fetchFigureKinds } from "@/shared/infra/verification/figure-kind.functions";
import { fetchReaderHold } from "@/shared/infra/verification/reader-hold.functions";
import { fetchChallengerStatus } from "@/shared/infra/verification/challenger.functions";
import { fetchAuditStatus } from "@/shared/infra/verification/verification.functions";
import { fetchProbeReport } from "@/shared/infra/evaluation/probes.functions";
import { fetchVerifierPaths } from "@/shared/infra/verification/verifier-paths.functions";
import { useServices } from "@/shared/infra/use-services";
import { useShared } from "./use-shared-load";

/**
 * The measurements the Autonomy page shows twice, once in its overview and once in their own
 * panel, and the Engine health page once more. Each hook asks once while a request is in flight (use-shared-load.ts).
 */
export function useControls() {
  const { autonomyInsights } = useServices();
  const fetch = useCallback(() => autonomyInsights.controls(), [autonomyInsights]);
  return useShared("autonomy:controls", fetch);
}

const challenger = () => fetchChallengerStatus();
export const useChallenger = () => useShared("autonomy:challenger", challenger);

const hold = () => fetchReaderHold();
export const useReaderHold = () => useShared("autonomy:reader-hold", hold);

const kinds = () => fetchFigureKinds();
export const useFigureKinds = () => useShared("autonomy:figure-kinds", kinds);

const probes = () => fetchProbeReport();
export const useProbeReport = () => useShared("autonomy:probes", probes);

/** The audit's figures without its count of claims never drawn, which scans the catalogue. */
const audit = () => fetchAuditStatus({ data: {} });
export const useAuditStatus = () => useShared("autonomy:audit", audit);

const paths = () => fetchVerifierPaths();
export const useVerifierPaths = () => useShared("autonomy:paths", paths);
