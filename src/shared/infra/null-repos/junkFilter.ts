import type { JunkFilterRepo } from "@/shared/contracts/junk-filter-repo";

/** Without a database there are no marks to learn from and nowhere to keep a version. */
export const nullJunkFilterRepo: JunkFilterRepo = {
  versions: async () => [],
  version: async () => null,
  acting: async () => null,
  lastOut: async () => null,
  addVersion: async () => 0,
  forget: async () => {},
  reinstate: async () => false,
  retire: async () => false,
  said: async () => [],
  answers: async () => ({ all: 0, unseen: 0, fresh: 0 }),
  open: async () => [],
  setAnswers: async () => 0,
  release: async () => 0,
  setAside: async () => [],
};
