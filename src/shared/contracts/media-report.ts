import type { ImageVerdict, MediaAsset } from "@/entities/media/types";
import type { OutputBudget } from "./ai-budget";
import type { MediaStats } from "./media-store";

/** What the Operations page shows about stored images. Read by `fetchMediaStatus`. */
export interface MediaStatus {
  store: {
    available: boolean;
    /** Why nothing is stored, when nothing is ("MEDIA_DIR is not set"). */
    unavailable?: string;
    /** The folder on the server. */
    location?: string;
  };
  /** Whether the `media_collection` switch is on. */
  collecting: boolean;
  /** Image reading: the switch, the vision models set (names only) and today's output. */
  reading: {
    enabled: boolean;
    readers: { provider: string; model: string }[];
    /** Null when it could not be read. */
    output: OutputBudget | null;
    /** Why nothing is read, when nothing is. */
    reason?: string;
  };
  /** Null when there is no database: the reason is in `unavailable`. */
  stats: MediaStats | null;
  budgets: {
    /** Bytes that may be stored in one UTC day, and in all. */
    dailyBytes: number;
    maxBytes: number;
    storedToday: number;
    storedTotal: number;
  } | null;
  /** Why the records could not be read, when they could not. */
  unavailable?: string;
}

/** The most asset ids one `fetchMediaAssets` call answers for. */
export const MAX_ASSET_LOOKUP = 200;

/** Most images `fetchResemblances` answers with, and most entries (a merge group) it is asked about. */
export const MAX_RESEMBLING = 24;
export const MAX_RESEMBLING_IDS = 20;

/**
 * `removeImage`: the picture is deleted in every size stored, taken off every post that carries it
 * and never stored again. `removed` is every asset that went, `posts` how many posts carried one.
 */
export type RemoveImageResult =
  { ok: true; removed: string[]; posts: number } | { ok: false; reason: string };

/**
 * `setImageVerdict`: an analyst's optional thumb on a picture for one entry's page, or `null` to
 * take it back. `verdicts` is every thumb the picture holds afterwards.
 */
export type ImageVerdictResult =
  { ok: true; verdicts: Record<string, ImageVerdict> } | { ok: false; reason: string };

export type { MediaAsset, MediaStats };
