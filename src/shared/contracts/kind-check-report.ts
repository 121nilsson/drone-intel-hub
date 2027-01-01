import type { KindRecord } from "@/entities/media/kind-check";
import type { FilterStanding } from "@/entities/media/people-filter";
import type { FilterVersion } from "./people-filter-repo";

/** How the kind check is doing, for the Operations page. */
export interface KindCheckReport {
  /** Pictures are being set aside now. */
  acting: boolean;
  /** The version in use, also while the switch is off. In its counts "people" do not belong, and "hardware" are those analysts kept. */
  current: FilterVersion | null;
  /** The newest version trained, which may have been refused. */
  last: FilterVersion | null;
  /** Pictures set aside now, and on how many systems' pages. */
  setAside: { pictures: number; systems: number };
  /** The newest decided pictures since it was last stopped, whichever version answered. */
  field: (KindRecord & { bound: number | null; standing: FilterStanding }) | null;
  /** The second image model, when its address is set, and how many pictures it has not seen. */
  service: { waiting: number } | null;
}
