import type { CatalogActionRepo } from "@/shared/contracts/catalog-action-repo";

/** Used when the backend has no SQL database: nothing can be journaled, so nothing may be applied. */
export const nullCatalogActionRepo: CatalogActionRepo = {
  async begin() {
    throw new Error("The catalogue action journal needs a database.");
  },
  async markApplied() {
    return false;
  },
  async markFailed() {
    return false;
  },
  async markReverted() {
    return false;
  },
  async linkLedgerEvent() {},
  async get() {
    return null;
  },
  async openIntents() {
    return [];
  },
};
