import type { RadarRepo } from "@/shared/contracts/radar";

/** Without a database there is nowhere to keep the radar's recording, so the job never runs. */
export const nullRadarRepo: RadarRepo = {
  available: false,
  recordingBegan: async () => null,
  unrecorded: async () => [],
  record: async () => ({ posts: 0, mentions: 0, backfilled: 0 }),
  tiedSince: async () => [],
  addMentions: async () => 0,
  waiting: async () => ({ pending: 0, failed: 0 }),
  recorded: async () => ({ posts: [], mentions: [] }),
  facts: async () => new Map(),
  queuedNames: async () => [],
  operatorReadings: async () => [],
  shownFigures: async () => [],
  saveNight: async () => {},
  nights: async () => [],
};
