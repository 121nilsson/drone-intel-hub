import type { RawDispatch } from "@/entities/dispatch/types";
import type { ControlAnswer, IncidentReaderStanding } from "@/entities/incident/reader-controls";
import type { IncidentPost, ReadScope } from "@/entities/incident/reading";
import type { CoveragePost } from "@/entities/incident/coverage";
import type { RaidNight, RaidPost } from "@/entities/incident/raid-report";
import type { Incident, ReadIncident } from "@/entities/incident/types";

/** The periods the Events page offers, in days. */
export const INCIDENT_PERIODS = [7, 30, 90] as const;
export type IncidentPeriod = (typeof INCIDENT_PERIODS)[number];

/** What the incident server function answers. */
export interface IncidentOverview {
  days: IncidentPeriod;
  /** Newest first. One dated to a year alone is in no period. */
  incidents: Incident[];
  /** Ukraine's own nightly count of drones against it, oldest first; a night without one is not here. */
  nights: RaidNight[];
  /** Days of the period whose posts were not read for events, or hardly collected. */
  unreadDays: string[];
  /** Reported in the period and dated only to a year. */
  yearOnly: number;
  /** Without a place, and the incident reader read their posts and found no such incident. */
  setAside: number;
  generatedAt: string;
}

/** Who reads: an answer, and the controls that vouch for it, belong to one of these. */
export interface IncidentReader {
  provider: string;
  model: string;
  promptVersion: string;
}

/** One post the incident reader (AI) has read, with what it found. No incident is an empty list. */
export interface IncidentReading extends IncidentReader {
  postId: string;
  /** The run that wrote it, as its ledger row names it. */
  run: string;
  readAt: string;
  items: ReadIncident[];
  /** Set when the reading was taken back (the owner's undo, or the check after each run). */
  withdrawnAt?: string;
  withdrawnReason?: string;
  /** The owner put it back: the check after each run leaves it alone. */
  putBackAt?: string;
}

/** One reading: what a run wrote for a post. A later run's reading of the same post is another. */
export type ReadingRef = Pick<IncidentReading, "postId" | "run">;

/** What an incident shows of the post it came from. */
export type ReadPost = Pick<RawDispatch, "id" | "sourceName" | "url" | "publishedAt" | "createdAt">;

export interface ReadingInForce {
  reading: IncidentReading;
  post: ReadPost;
  /** The post was longer than the reader is shown: what it did not find may be in the rest. */
  cut?: true;
}

/** Storage of the incident reader's answers (migration 052). Methods throw on a storage failure. */
export interface IncidentReadRepo {
  /** False without a database: nothing is read then. */
  available: boolean;
  /**
   * Posts in `scope` stored at or after `since` that this prompt version has not read. One whose
   * reading was withdrawn, or whose reply could not be read `maxAttempts` times, is not among them.
   */
  unread(
    promptVersion: string,
    since: string,
    opts: { scope: ReadScope; maxAttempts: number },
  ): Promise<IncidentPost[]>;
  /** Posts the ordinary pipeline has not read once; one sent back to it does not count. */
  queued(): Promise<number>;
  /**
   * Readings in force, newest first, each with the post it read; one that found nothing is among
   * them. A post that is gone, flagged, or no longer in a status the reader is shown takes its
   * reading with it.
   */
  inForce(limit: number): Promise<ReadingInForce[]>;
  /** Posts collected at or after `since` that may hold the air force's count of a night. */
  raidPosts(since: string): Promise<RaidPost[]>;
  /**
   * Every processed post collected at or after `since`, with its text when neither the main
   * extraction (from `firstVersion` on) nor the incident reader was asked what happened in it.
   */
  coverage(since: string, firstVersion: number): Promise<CoveragePost[]>;
  /** Stores a reading and returns what the one it replaces had found; empty when there was none. */
  save(reading: IncidentReading): Promise<ReadIncident[]>;
  /** A reply that could not be read: counts one attempt of this prompt version, stores no answer. */
  noteUnreadable(postId: string, reader: IncidentReader, at: string): Promise<void>;
  /** Takes readings back; returns those that were in force. One since replaced is left alone. */
  withdraw(readings: readonly ReadingRef[], reason: string, at: string): Promise<ReadingRef[]>;
  /** Puts withdrawn readings back in force; returns those it changed. */
  restore(readings: readonly ReadingRef[], at: string): Promise<ReadingRef[]>;
  /** This reader's newest answer to each control. */
  controlAnswers(reader: IncidentReader): Promise<ControlAnswer[]>;
  saveControlAnswer(
    reader: IncidentReader,
    answer: ControlAnswer,
    items: readonly ReadIncident[],
  ): Promise<void>;
}

/** Tokens used today (UTC day) against a ceiling. */
export interface IncidentBudget {
  used: { input: number; output: number };
  ceiling: { input: number; output: number };
}

/** The incident reader against the main extraction, over the events whose posts it has all read. */
export interface ReaderAgreement {
  /** Events with a place, and how many of them the reader found too. The others stay, marked. */
  placed: number;
  placedFound: number;
  /** Events without a place that it did not find: they are left out. */
  setAside: number;
}

/** What the Operations page shows of the incident reader. */
export interface IncidentReaderStatus {
  /** The provider and model it reads with; absent when no provider has a key. */
  reader?: IncidentReader;
  /** Why it writes nothing now; absent when it reads. */
  stopped?: string;
  /** The reader's controls and the bar they are held to. */
  standing: IncidentReaderStanding;
  bar: { foundShare: number; maxInvented: number };
  today: IncidentBudget;
  backfill: IncidentBudget;
  /** Posts of the last two days still to read. */
  waiting: number;
  /** Older posts within the backfill window still to read, and why they wait when they do. */
  backfillLeft: number;
  backfillDays: number;
  queued: number;
  /** The older posts wait while more than this many are queued. */
  queueLimit: number;
  agreement: ReaderAgreement;
}
