import type { ProbeRepo } from "@/shared/contracts/probe-repo";

/** Used when the backend has no SQL database: no probe runs, so there is nothing to keep. */
export const nullProbeRepo: ProbeRepo = {
  async record() {},
  async since() {
    return [];
  },
  async graded() {
    return [];
  },
  async lastProbed() {
    return new Map();
  },
  async prune() {
    return 0;
  },
};
