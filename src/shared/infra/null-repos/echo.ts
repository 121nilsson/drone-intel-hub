import type { EchoRepo } from "@/shared/contracts/echo-repo";

/** Used when the backend has no SQL database: there is no archive, so there are no networks. */
export const nullEchoRepo: EchoRepo = {
  async outletCollection() {
    return [];
  },
  async echoPosts() {
    return [];
  },
  async collectedPosts() {
    return [];
  },
};
