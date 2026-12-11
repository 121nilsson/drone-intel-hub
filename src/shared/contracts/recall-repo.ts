import type { MissingSystem, RecallReport } from "@/entities/drone/recall";

/** One stored run, without the missing list (the trend needs only the rates). */
export type RecallTrendPoint = Omit<RecallReport, "missing">;

/**
 * Port for the recall measurement: the reports it stores, and the one question it asks of the
 * archive. Methods throw on a storage failure; the null adapter stores nothing.
 */
export interface RecallRepo {
  /** Store a report and keep only the newest 26. */
  save(report: RecallReport): Promise<void>;
  latest(): Promise<RecallReport | null>;
  /**
   * The systems the latest report found missing, with their outcome. This is what a gap-collection
   * loop reads: search for the `never_seen` ones, re-queue the `seen_not_catalogued` ones.
   */
  missing(): Promise<MissingSystem[]>;
  /** The newest stored runs, oldest first, for the trend. */
  history(limit: number): Promise<RecallTrendPoint[]>;
  /**
   * Which of `terms` any stored dispatch's text names (case-insensitive substring, LIKE
   * metacharacters literal), over the whole table. Null when the backend cannot say: that is
   * "unknown", never "named by no post". A post judged irrelevant has its text emptied, so a term
   * not named means "never in a post that was kept".
   */
  namedInArchive(terms: readonly string[]): Promise<ReadonlySet<string> | null>;
}
