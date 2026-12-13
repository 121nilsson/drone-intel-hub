import type { OpsRepo } from "@/shared/contracts/ops-repo";

/** Used when the backend has no SQL database: nothing to ping, and no backup service writes runs. */
export const nullOpsRepo: OpsRepo = {
  async ping() {},
  async backupRuns() {
    return [];
  },
};
