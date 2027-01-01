import type { JunkRecord } from "@/entities/media/junk-filter";
import type { FilterStanding } from "@/entities/media/people-filter";
import type { FilterVersion } from "./people-filter-repo";

/** How the junk filter is doing, for the Operations page. */
export interface JunkFilterReport {
  /** Pictures are being set aside now. */
  acting: boolean;
  /** The version in use, also while the switch is off. In its counts "people" is the junk. */
  current: FilterVersion | null;
  /** The newest version trained, which may have been refused. */
  last: FilterVersion | null;
  setAside: number;
  /** The newest decided pictures since it was last stopped, whichever version set them aside. */
  field: (JunkRecord & { bound: number | null; standing: FilterStanding }) | null;
  /** Pictures analysts have marked, those since the last training, and how many start another. */
  marks: { all: number; fresh: number; needed: number };
  /** The second image model, when its address is set, and how many pictures it has not seen. */
  service: { waiting: number } | null;
}
