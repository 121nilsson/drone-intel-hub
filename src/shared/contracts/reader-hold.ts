import type { KnownStanding } from "@/entities/drone/known-answers";

/** The second reader's hold on verified values, as the Autonomy page shows it. */
export interface ReaderHoldStatus {
  on: boolean;
  /** Known answers in force that a reader can be asked about. */
  answers: number;
  /** Each reader family's record on them. */
  readers: KnownStanding[];
  /** Verified values held now. */
  held: number;
  /** Verified values a reader contradicted that are not held yet. */
  waiting: number;
  /** Holds the owner took back. */
  ownerReleased: number;
}
