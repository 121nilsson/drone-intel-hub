import { useMemo } from "react";
import type { ConsensusOptions, StepChange } from "@/entities/drone/consensus";
import type { Drone } from "@/entities/drone/types";
import { claimInterest } from "@/entities/source/source-interest";
import { useDispatches } from "@/shared/infra/use-services";
import { monthYear, grouped } from "@/shared/ui/format";
import { useSourceProfiles } from "./source-profiles";

/**
 * Publication dates by post, so a figure is dated by when it was reported and not by when it was
 * read (a backfill reads old posts today). With the system the figures are about, it also says whose
 * word each source is (own side, third party), so a figure shows what it rests on.
 */
export function useConsensusOptions(drone?: Drone): ConsensusOptions {
  const dispatches = useDispatches();
  const profiles = useSourceProfiles();
  return useMemo(
    () => ({
      publishedAt: new Map(
        dispatches.flatMap((d) => (d.publishedAt ? [[d.id, d.publishedAt]] : [])),
      ),
      ...(drone ? { interestOf: (claim) => claimInterest(claim, profiles, drone) } : {}),
    }),
    [dispatches, profiles, drone],
  );
}

const count = (n: number) => `${n} source${n === 1 ? "" : "s"}`;

/** "as of Mar 2026" with the earlier figure and how many sources stand behind each. */
export function asOf(step: StepChange): string {
  return `as of ${monthYear(step.since)}`;
}

export function previously(step: StepChange): string {
  return `previously ${grouped(step.previous.display)} (until ${monthYear(step.previousUntil)})`;
}

export function stepSources(step: StepChange): string {
  return `${count(step.sources.current)} now, ${count(step.sources.previous)} before`;
}
