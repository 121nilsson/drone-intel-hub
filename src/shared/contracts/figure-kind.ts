import type { KindStanding } from "@/entities/drone/figure-kind";

/** What the confirmed headline figures are said of, as the Autonomy page shows it. */
export interface FigureKindStatus {
  on: boolean;
  /** Figures whose kind is known, that a reader is tried on. */
  cases: { properties: number; others: number };
  /** Each reader family's record on them. */
  readers: KindStanding[];
  /** Confirmed headline figures the reader is asked about, and those read as they stand. */
  asked: number;
  read: number;
  /** Confirmed headline figures that every reader's family took part in extracting: nobody to ask. */
  noReader: number;
  /** Held now, by what the figure is said of. */
  events: number;
  plans: number;
  /** Found to be an occasion or a plan and not held yet. */
  waiting: number;
  /** Holds the owner took back. */
  ownerReleased: number;
}

export interface FigureKindRun {
  ran: boolean;
  reason: string;
  /** Known cases put to a reader. */
  cases: number;
  /** Figures read, and those found to be an occasion or a plan. */
  read: number;
  found: number;
  held: number;
  released: number;
  /** Figures left for a later run. */
  waiting: number;
  cutShort?: boolean;
}
