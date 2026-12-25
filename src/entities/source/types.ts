import type { Domain } from "@/entities/drone/types";

export type SourcePlatform = "X" | "Telegram" | "RSS" | "Web" | "Bluesky";
export const PLATFORMS: SourcePlatform[] = ["X", "Telegram", "RSS", "Web", "Bluesky"];

/**
 * What a source the system found for itself rests on (entities/source/discovery.ts). Its presence
 * is what lets the discovery loop touch the source at all: a source without it is never changed.
 */
export interface DiscoveredMarker {
  at: string;
  /** Relevant posts that cited it, repost clusters counted once. */
  citations: number;
  /** Outlet names of the independent citers. */
  citedBy: string[];
  /** Up to three citing post ids (`${sourceId}|${externalId}`). */
  sample: string[];
  /** Until then it is on probation, and no gate counts it as an independent witness. */
  probationUntil: string;
  /** Probation ended with relevant posts: the source stays. */
  confirmedAt?: string | undefined;
  /** The loop turned it off for lack of relevant posts. Never rediscovered, never probed back on. */
  withdrawnAt?: string | undefined;
  withdrawnReason?: string | undefined;
}

/**
 * Who is speaking. "official" is a state or military body's own channel; "analyst" is independent
 * technical analysis, a teardown or research; "aggregator" re-posts others' reporting.
 */
export type SourceKind =
  "manufacturer" | "official" | "media" | "analyst" | "milblogger" | "aggregator";
export const SOURCE_KINDS: SourceKind[] = [
  "manufacturer",
  "official",
  "media",
  "analyst",
  "milblogger",
  "aggregator",
];

export interface MonitoredSource {
  id: string;
  name: string;
  platform: SourcePlatform;
  handle: string; // URL or @handle
  domain: Domain;
  notes: string;
  lastFetched?: string;
  /** Post IDs already ingested — prevents duplicates across syncs. */
  seenIds?: string[];
  lastError?: string | undefined;
  /** False turns the source off: no scheduled or "fetch all" collection. */
  autoSync?: boolean;
  /** Consecutive failed fetches; reset by any success. See features/sources/source-health.ts. */
  failStreak?: number | undefined;
  /** Set after repeated failures: the source is skipped until then, then tried again. */
  pausedUntil?: string | undefined;
  /** The source has been paused before and not recovered since; failing again turns it off. */
  pausedOnce?: boolean | undefined;
  /** Why automation turned the source off, shown on the Sources page. */
  disabledReason?: string | undefined;
  /**
   * Consecutive fetches that answered 200 with zero posts. Never a failure on its own - a feed
   * that publishes weekly is legally empty most ticks - but the streak is what tells a parser
   * change from a quiet day. See SILENT_RUNS in features/sources/source-health.ts.
   */
  emptyStreak?: number | undefined;
  /** The first fetch of the present empty streak: how long the address has given nothing. */
  emptySince?: string | undefined;
  /** Last fetch that returned at least one post: proof this source's parser still works. */
  lastPostAt?: string | undefined;
  /** Last probe fetch of a system-disabled source. See probeDue in entities/source/health.ts. */
  lastProbeAt?: string | undefined;
  /** Failed probes since the source was turned off; eight and it is left for a person. */
  probes?: number | undefined;
  /** Who is speaking. Unset is "unclassified": unknown, never read as independent. */
  kind?: SourceKind | undefined;
  /** An ISO2 country code the source speaks for, or "independent". Unset is unknown. */
  alignment?: string | undefined;
  /** An analyst set or cleared kind/alignment: the seed no longer fills them (see seed.ts). */
  profileBy?: "analyst" | undefined;
  /** Set only on a source the discovery loop added; see DiscoveredMarker. */
  discovered?: DiscoveredMarker | undefined;
}
