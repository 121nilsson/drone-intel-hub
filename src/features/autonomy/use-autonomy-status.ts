import { useCallback } from "react";
import { fetchChallengerStatus } from "@/shared/infra/verification/challenger.functions";
import { fetchProbeReport } from "@/shared/infra/evaluation/probes.functions";
import { fetchVerifierPaths } from "@/shared/infra/verification/verifier-paths.functions";
import { useServices } from "@/shared/infra/use-services";
import { useShared } from "./use-shared-load";

/**
 * The measurements the Autonomy page shows twice, once in its overview and once in their own
 * panel. Each hook asks once while a request is in flight (use-shared-load.ts).
 */
export function useControls() {
  const { autonomyInsights } = useServices();
  const fetch = useCallback(() => autonomyInsights.controls(), [autonomyInsights]);
  return useShared("autonomy:controls", fetch);
}

const challenger = () => fetchChallengerStatus();
export const useChallenger = () => useShared("autonomy:challenger", challenger);

const probes = () => fetchProbeReport();
export const useProbeReport = () => useShared("autonomy:probes", probes);

const paths = () => fetchVerifierPaths();
export const useVerifierPaths = () => useShared("autonomy:paths", paths);
