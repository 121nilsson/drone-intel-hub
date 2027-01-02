import type { WrongDay } from "@/entities/media/filter-history";
import type { FilterVersion } from "./people-filter-repo";
import type { PictureFilter, ServiceRun } from "./picture-history-repo";

export interface FilterHistory {
  filter: PictureFilter;
  /** Pictures set aside on each day from `from` to `to`, those without any included. */
  setAside: { day: string; pictures: number }[];
  /** Days on which a picture it had set aside was decided, oldest first. */
  wrong: WrongDay[];
  /** A filter proven over this share of mistakes is stopped. */
  limit: number;
  /** Every version trained in the time shown, oldest first. */
  versions: Pick<FilterVersion, "version" | "createdAt" | "state" | "heldOut">[];
}

/** What the Images page draws of the picture filters and the second image model. */
export interface PictureHistoryReport {
  /** The UTC days shown. */
  from: string;
  to: string;
  filters: FilterHistory[];
  service: {
    /** An address is set (IMAGE_FEATURES_URL). */
    set: boolean;
    /** The latest runs that asked it something, oldest first. */
    runs: ServiceRun[];
  };
}
