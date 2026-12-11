import type { RecallRepo } from "@/shared/contracts/recall-repo";

/** Used when the backend has no SQL database: nothing is stored and the archive cannot answer. */
export const nullRecallRepo: RecallRepo = {
  async save() {},
  async latest() {
    return null;
  },
  async missing() {
    return [];
  },
  async history() {
    return [];
  },
  async namedInArchive() {
    return null;
  },
};
