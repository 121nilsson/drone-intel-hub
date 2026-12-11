import type { AiUsageRepo } from "@/shared/contracts/ai-usage-repo";

/** Used when the backend has no SQL database: nothing is kept, so nothing is reported. */
export const nullAiUsageRepo: AiUsageRepo = {
  async record() {},
  async since() {
    return [];
  },
};
