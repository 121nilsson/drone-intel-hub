import { FAILURES_BEFORE_PAUSE, PAUSE_MS, isPaused } from "@/entities/source/health";
import type { MonitoredSource } from "@/entities/source/types";
import { RECENT_POST_DAYS } from "@/shared/contracts/store";
import type { SourceYield } from "./sources-yield";

/** Whether a source works, from its own fetch record and the posts it gave. Pure. */

export const SOURCE_STATUSES = ["broken", "active", "silent", "disabled", "new"] as const;
/** "unknown": the posts are not counted (yet), so a quiet source cannot be told from a live one. */
export type SourceStatus = (typeof SOURCE_STATUSES)[number] | "unknown";

export const STATUS_LABEL: Record<SourceStatus, string> = {
  broken: "Broken",
  active: "Active",
  silent: "Silent",
  disabled: "Disabled",
  new: "Not fetched yet",
  unknown: "Not known",
};

/** What each status means, as the page says it. */
export const STATUS_MEANS: Record<(typeof SOURCE_STATUSES)[number], string> = {
  broken: "the last fetch failed, or the system paused it or switched it off for failing",
  active: `gave a new post in the last ${RECENT_POST_DAYS} days`,
  silent: `the last fetch worked, but no new post in ${RECENT_POST_DAYS} days`,
  disabled: "not fetched on schedule: switched off, or on X, which is only fetched by hand",
  new: "added, and not fetched once",
};

export interface Standing {
  status: SourceStatus;
  /** Why it is broken or disabled. */
  reason?: string;
  /** ISO day or time it has been broken since, when the record says. */
  since?: string;
  /** What the system does about a broken source. */
  next?: string;
}

/** `disabledReason` as healthAfterFetch writes it: "Turned off 2026-10-18: still failing …". */
const turnedOffOn = (reason: string): string | undefined =>
  /^Turned off (\d{4}-\d{2}-\d{2})\b/.exec(reason)?.[1];

/** `y` is undefined while the posts are not counted. */
export function standingOf(
  s: MonitoredSource,
  y: SourceYield | undefined,
  coversRecent: boolean,
  now = Date.now(),
): Standing {
  const off = s.autoSync === false;
  if (off && s.discovered?.withdrawnAt)
    return {
      status: "disabled",
      reason: `Switched off by source discovery: ${s.discovered.withdrawnReason ?? "no relevant posts"}`,
    };
  if (off && s.disabledReason) {
    const since = turnedOffOn(s.disabledReason);
    return {
      status: "broken",
      reason: s.lastError ?? s.disabledReason,
      ...(since ? { since } : {}),
      next: "Switched off by the system after failing before and after a pause",
    };
  }
  if (off) return { status: "disabled", reason: "Switched off by hand, or from the start" };
  if (s.platform === "X") return { status: "disabled", reason: "X is only fetched by hand" };
  if (isPaused(s, now))
    return {
      status: "broken",
      reason: s.lastError ?? "Fetches failed",
      since: new Date(Date.parse(s.pausedUntil!) - PAUSE_MS).toISOString(),
      next: `Paused after ${FAILURES_BEFORE_PAUSE} failed fetches, tried again from ${s.pausedUntil!.slice(0, 10)}`,
    };
  if (s.lastError) {
    const n = s.failStreak ?? 0;
    return {
      status: "broken",
      reason: s.lastError,
      // The record keeps the time of the last fetch only: with one failure that is the first too. With
      // 0 counted (healthAfterRun took it for a fault of ours) it may have failed before that.
      ...(n <= 1 && s.failStreak !== 0 && s.lastFetched ? { since: s.lastFetched } : {}),
      next: `${n > 1 ? `${n} fetches in a row failed` : "The last fetch failed"}, tried again on the next run`,
    };
  }
  if (y?.recent) return { status: "active" };
  if (!s.lastFetched && !y?.stored) return { status: "new" };
  return { status: y && coversRecent ? "silent" : "unknown" };
}
