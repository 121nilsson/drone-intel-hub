import type { IncidentReadRepo } from "@/shared/contracts/incidents";

/** Without a database the incident reader has nowhere to keep an answer, so it never runs. */
export const nullIncidentReadRepo: IncidentReadRepo = {
  available: false,
  unread: async () => [],
  queued: async () => 0,
  inForce: async () => [],
  raidPosts: async () => [],
  coverage: async () => [],
  save: async () => [],
  noteUnreadable: async () => {},
  withdraw: async () => [],
  restore: async () => [],
  controlAnswers: async () => [],
  saveControlAnswer: async () => {},
};
