import type { ControlStratum } from "@/entities/drone/verifier-controls";

/** The challenger's record (entities/drone/challenger.ts), as the Autonomy page shows it. */
export interface ChallengerStatus {
  /** Who may challenge, as "provider:model". */
  options: string[];
  /** Per model family that has answered controls: its strata, read for the objection only. */
  families: { family: string; strata: ControlStratum[] }[];
  /** Claims carrying a challenge of the reading as it stands. */
  challenged: number;
  /** Of those, the challenger contradicted. */
  contradicted: number;
  /** Claims whose objection the challenger's record carries: shown, not counted. */
  backed: number;
  /** Claims waiting for a challenge. */
  waiting: number;
}
