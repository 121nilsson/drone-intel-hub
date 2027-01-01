import type { KindCheckRepo } from "@/shared/contracts/kind-check-repo";

/** Without a database there are no numbers to learn from and nowhere to keep a version. */
export const nullKindCheckRepo: KindCheckRepo = {
  versions: async () => [],
  version: async () => null,
  acting: async () => null,
  lastOut: async () => null,
  addVersion: async () => 0,
  forget: async () => {},
  reinstate: async () => false,
  retire: async () => false,
  vectors: async () => new Map(),
  setAnswers: async () => 0,
  release: async () => 0,
  setAside: async () => [],
};
