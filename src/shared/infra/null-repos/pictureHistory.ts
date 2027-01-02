import type { PictureHistoryRepo } from "@/shared/contracts/picture-history-repo";

/** Without a database no run and no ledger is kept. */
export const nullPictureHistoryRepo: PictureHistoryRepo = {
  saveServiceRun: async () => {},
  serviceRuns: async () => [],
  setAsidePerDay: async () => [],
};
