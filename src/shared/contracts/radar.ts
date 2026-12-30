import type {
  ArchivedPost,
  PostLinks,
  RadarMention,
  RadarPost,
  RadarRecord,
} from "@/entities/radar/record";

/** One night's result: the plain JSON the page is drawn from. */
export interface RadarNight {
  /** The UTC day of the scan, YYYY-MM-DD. */
  night: string;
  computedAt: string;
  result: unknown;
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
   * mention from here either. Returns what was new.
   */
  record(records: readonly RadarRecord[]): Promise<{ posts: number; mentions: number }>;
  /** The posts recorded before `before` that are tied to an entry they have no mention of. */
  tiedSince(before: string): Promise<(PostLinks & { mentioned: string[] })[]>;
  /** Adds mentions of recorded posts; one that exists stays as it is. Returns how many were new. */
  addMentions(mentions: readonly RadarMention[]): Promise<number>;
  /** Posts without a row that still wait to be judged. */
  waiting(): Promise<{ pending: number; failed: number }>;
  /** The recorded posts collected since `sinceIso`, with their mentions. */
  recorded(sinceIso: string): Promise<{ posts: RadarPost[]; mentions: RadarMention[] }>;
  /** Keeps a night's result; computed again the same night, the later one stands. */
  saveNight(night: RadarNight): Promise<void>;
  /** The newest nights first, at most `limit`. */
  nights(limit: number): Promise<RadarNight[]>;
}
