import type { LedgerRepo } from "@/shared/contracts/ledger-repo";

/** Used when the backend has no SQL database: reproduces the old dbConfigured() early returns. */
export const nullLedgerRepo: LedgerRepo = {
  async append() {
    return null;
  },
  async pruneHeartbeats() {},
  async markReversed() {},
  async recent() {
    return [];
  },
  async byActions() {
    return [];
  },
  async page() {
    return { events: [], nextCursor: null };
  },
  async countsByAction() {
    return {};
  },
};
