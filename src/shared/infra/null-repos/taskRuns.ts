import type { TaskRunRepo } from "@/shared/contracts/task-run-repo";

/** Used when the backend has no SQL database: reproduces the old dbConfigured() early returns. */
export const nullTaskRunRepo: TaskRunRepo = {
  async maintain() {},
  async heartbeat() {},
  async begin() {
    return undefined;
  },
  async finish() {},
  async recent() {
    return [];
  },
  async productive() {
    return [];
  },
};
