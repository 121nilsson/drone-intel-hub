import type { SystemNames } from "@/entities/drone/system-label";

/** For a test that replaces the store's hooks and is not about names: every system by its own. */
export const STORED_NAMES: SystemNames = {
  of: (d) => d.name,
  text: (d) => d.name,
  original: () => undefined,
};
