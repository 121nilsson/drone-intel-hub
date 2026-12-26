import type { PeopleFilterRepo } from "@/shared/contracts/people-filter-repo";

/** Without a database there is nothing to filter and nowhere to keep a version. */
export const nullPeopleFilterRepo: PeopleFilterRepo = {
  withoutVector: async () => [],
  waiting: async () => ({ open: 0, known: 0, oldestOpen: null }),
  saveVector: async () => {},
  noteVectorFailure: async () => {},
  known: async () => [],
  answers: async () => [],
  open: async () => [],
  setScreens: async () => 0,
  release: async () => 0,
  answeredFor: async () => [],
  broughtBack: async () => 0,
  versions: async () => [],
  version: async () => null,
  acting: async () => null,
  lastOut: async () => null,
  forget: async () => {},
  reinstate: async () => false,
  addVersion: async () => 0,
  retire: async () => false,
  saveRun: async () => {},
  runs: async () => [],
  setMark: async () => {},
  records: async () => [],
};
