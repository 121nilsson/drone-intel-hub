import type { FieldRecord, FilterMistake, FilterStanding } from "@/entities/media/people-filter";
import type { ImageMark, MediaAsset } from "@/entities/media/types";
import type { FilterRun, FilterVersion } from "./people-filter-repo";

/** The Images page: every stored picture, and how the people filter is doing. */

export const IMAGE_VIEWS = [
  "all",
  "set_aside",
  "junk",
  "unsure",
  "missed",
  "wrong",
  "people",
  "unread",
  "marked",
  "linked",
] as const;
export type ImageView = (typeof IMAGE_VIEWS)[number];

export interface ImageQuery {
  view: ImageView;
  /** Only pictures from posts filed under these entries, or linked to them. */
  droneIds?: readonly string[];
  offset: number;
}
export const IMAGE_PAGE = 48;

/** One picture with the post it was first stored from. */
export interface LibraryImage {
  asset: MediaAsset;
  post: { id: string; sourceName: string; url: string; at: string; opening: string } | null;
  /** The entries its posts are filed under. */
  droneIds: string[];
  /**
   * What the acting version of the people filter makes of a picture whose answer is known. A control
   * picture is one no version learns from.
   */
  filter?: { people: boolean; control: boolean };
}

/** The pictures the acting version is wrong about, the most clearly wrong first. */
export type FilterMistakes = Record<FilterMistake, readonly string[]>;

export interface ImagePage {
  images: LibraryImage[];
  /** Pictures in this view, all pages. */
  total: number;
  /** How many each view holds, for the same entries. */
  counts: Record<ImageView, number>;
  /** The version of the people filter that acts, or null: then it is wrong about nothing. */
  filterVersion?: number | null;
}

export type ImageMarkResult =
  { ok: true; mark: ImageMark | null; ids: string[] } | { ok: false; reason: string };

export interface PeopleFilterReport {
  /** Whether pictures are being set aside now, and why not. */
  acting: boolean;
  reason?: string;
  /** The version in use, also when the switch is off. */
  current: FilterVersion | null;
  field: (FieldRecord & { bound: number | null; standing: FilterStanding }) | null;
  /** Pictures set aside now, and those an analyst brought back as a system. */
  setAside: number;
  broughtBack: number;
  /** The version that acts when the current one is taken out of use; null when none would. */
  goesBackTo: number | null;
  versions: FilterVersion[];
  /** Newest first. */
  runs: FilterRun[];
  waiting: { open: number; known: number };
  /** Why the model is not running, when it cannot. */
  modelMissing?: string;
  model: string;
  cpuPercent: number;
  /** Answers since the last training, and how many start another. */
  newAnswers: { since: number; needed: number };
}
