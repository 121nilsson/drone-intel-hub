import { createServerFn } from "@tanstack/react-start";
import type { ChallengerStatus } from "@/shared/contracts/challenger-report";

/** The challenger's record, for the Autonomy page. Read-only. */
export const fetchChallengerStatus = createServerFn({ method: "GET" }).handler(
  async (): Promise<ChallengerStatus> => {
    const { challengerStatus } = await import("./challenger.server");
    return await challengerStatus();
  },
);
