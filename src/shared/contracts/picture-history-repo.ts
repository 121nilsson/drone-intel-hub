/** What the picture filters and the second image model did, kept for the charts on the Images page. */

/** The filters that set pictures aside. */
export const PICTURE_FILTERS = ["people", "junk", "kind"] as const;
export type PictureFilter = (typeof PICTURE_FILTERS)[number];

/** One run that asked the second image model about pictures. */
export interface ServiceRun {
  run: string;
  at: string;
  /** The job that asked: media:junk or media:kind. */
  task: string;
  /** What the model runs on, in the service's own words; null when it did not say. */
  device: string | null;
  pictures: number;
  /** Pictures the service could not do. */
  failed: number;
  /** Per picture, as the service says the model took; null when it did not say. */
  modelMedianMs: number | null;
  modelP95Ms: number | null;
  /** Per picture, until the app had the answer: the way there and the app's own waiting included. */
  answerMedianMs: number | null;
  answerP95Ms: number | null;
  wallMs: number;
  /** Why the service stopped answering, when it did. */
  failure: string | null;
}

export interface SetAsideDay {
  filter: PictureFilter;
  /** The UTC day, "2027-01-02". */
  day: string;
  pictures: number;
}

export interface PictureHistoryRepo {
  saveServiceRun(run: ServiceRun): Promise<void>;
  /** Newest first. */
  serviceRuns(limit: number): Promise<ServiceRun[]>;
  /**
   * Pictures each filter has set aside per day since this UTC day, from the ledger. A picture brought
   * back later is still in the day it was set aside. Days without any are left out.
   */
  setAsidePerDay(since: string): Promise<SetAsideDay[]>;
}
