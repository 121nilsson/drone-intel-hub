import type { ShownFigure } from "@/entities/radar/figures";
import type { OperatorReading } from "@/entities/radar/firsts";
import type { QueuedName } from "@/entities/radar/new-entries";
import type { PostFacts } from "@/entities/radar/reports";
import type { RadarResult } from "@/entities/radar/result";
import type {
  ArchivedPost,
  PostLinks,
  RadarMention,
  RadarPost,
  RadarRecord,
} from "@/entities/radar/record";

/** One night's result: the plain JSON the page is drawn from (`readRadarResult`). */
export interface RadarNight {
  /** The UTC day of the scan, YYYY-MM-DD. */
  night: string;
  computedAt: string;
  result: unknown;
}

/** When the job runs, for the page's text. A test holds it to the job's cron. */
export const RADAR_SCAN_TIME = "03:21 UTC";

/** What the Radar page is given: a stored night, never one computed for it. */
export type RadarAnswer =
  /** No database: nothing is recorded, so there is nothing to show. */
  | { status: "no_db" }
  | {
      status: "server";
      /** The newest night this code can draw, whatever its age; null before the first. */
      latest: { night: string; computedAt: string; result: RadarResult } | null;
      /** A newer night was stored in a shape this code does not know. */
      unreadable?: string;
      /** False while the job is switched off: no new night comes. */
      scanning: boolean;
      /** Which queues the radar orders now, by the switches on the server. */
      steers: RadarSteers;
    };

/**
 * Whether the server should count a night now and not wait for the job's hour: there is none, or the
 * newest was stored by another version of the app, as after an update that changed its shape.
 */
export const needsNight = (answer: RadarAnswer): boolean =>
  answer.status === "server" && answer.scanning && (!answer.latest || !!answer.unreadable);

/** A night is a day old when the next one is due; past this, one was missed. */
const LATE_MS = 30 * 3_600_000;
export const isLate = (computedAt: string, now: number): boolean =>
  now - Date.parse(computedAt) > LATE_MS;

export interface RadarSteers {
  /** The switch `radar_steering`. */
  on: boolean;
  /** The gap search runs, and so does the second reader on confirmed values. */
  search: boolean;
  reader: boolean;
}

/**
 * Port for the radar's recording (`radar_posts`, `radar_mentions`, `radar_nights`) and for the lean
 * reads of the archive it is made from. There is no way to change or remove a recorded row: the
 * recording is what later comparisons of weeks rest on. Methods throw on a storage failure.
 */
export interface RadarRepo {
  /** False without a database: then nothing is recorded. */
  readonly available: boolean;
  /** When the first row of all was written; null before the first run. */
  recordingBegan(): Promise<string | null>;
  /** Judged posts without a row, in id order after `after`, at most `limit`; never their text. */
  unrecorded(after: string, limit: number): Promise<ArchivedPost[]>;
  /**
   * Writes each post with its mentions, or neither. A post that has a row keeps it, and gets no
   * mention from here either. Returns what was new, and how many of those posts are backfilled.
   */
  record(
    records: readonly RadarRecord[],
  ): Promise<{ posts: number; mentions: number; backfilled: number }>;
  /**
   * The posts recorded before `before` that are tied to an entry they have no mention of, or filed on
   * one they were only matched to (`matchedOnly`: those of `mentioned` with no filed mention).
   */
  tiedSince(
    before: string,
  ): Promise<(PostLinks & { mentioned: string[]; matchedOnly: string[] })[]>;
  /** Adds mentions of recorded posts; one that exists stays as it is. Returns how many were new. */
  addMentions(mentions: readonly RadarMention[]): Promise<number>;
  /** Posts without a row that still wait to be judged. */
  waiting(): Promise<{ pending: number; failed: number }>;
  /** The recorded posts collected since `sinceIso`, with their mentions. */
  recorded(sinceIso: string): Promise<{ posts: RadarPost[]; mentions: RadarMention[] }>;
  /**
   * What the archive says today about the recorded posts collected since `sinceIso`, per post id. One
   * that is gone from the archive has none.
   */
  facts(sinceIso: string): Promise<Map<string, PostFacts>>;
  /** Names the Queue holds, or set aside only because nobody else reported them in time. */
  queuedNames(): Promise<QueuedName[]>;
  /** What every reading filed on an entry says of its users; those that name none are left out. */
  operatorReadings(): Promise<OperatorReading[]>;
  /** The figures that the nights from `since` to the one before `before` listed, both UTC days. */
  shownFigures(since: string, before: string): Promise<ShownFigure[]>;
  /** Keeps a night's result; computed again the same night, the later one stands. */
  saveNight(night: RadarNight): Promise<void>;
  /** The newest nights first, at most `limit`. */
  nights(limit: number): Promise<RadarNight[]>;
}
