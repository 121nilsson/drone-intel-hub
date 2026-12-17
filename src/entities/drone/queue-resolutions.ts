import type { QueueStanding, QueueStandingKind } from "./queue-standing";
/** When the system next acts on a candidate. */
export type ResolvesAt = { kind: "sync" } | { kind: "date"; due: number } | { kind: "analyst" };

/**
 * Standings the sync resolves without a date: it merges, promotes, releases or hands the post back
 * on its next run. A standing with an age-out is dated by that instead.
 */
const RESOLVES_ON_SYNC: ReadonlySet<QueueStandingKind> = new Set([
  "ready",
  "known_name",
  "awaiting_adjudication",
  "dangling_match",
  "unsettled_match",
  "unreviewed",
]);

export function resolvesAt(s: QueueStanding, now: number): ResolvesAt {
  if (s.ageOut) return s.ageOut.due <= now ? { kind: "sync" } : { kind: "date", due: s.ageOut.due };
  return RESOLVES_ON_SYNC.has(s.standing) ? { kind: "sync" } : { kind: "analyst" };
}
