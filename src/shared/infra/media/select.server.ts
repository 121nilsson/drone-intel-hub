import type { MediaStore } from "@/shared/contracts/media-store";
import { createFsMediaStore } from "@/shared/infra/media/fs-media-store.server";
import { nullMediaStore } from "@/shared/infra/media/null-media-store";

/**
 * The one place that chooses where image bytes live: the folder `MEDIA_DIR` names, or the null
 * store that says so. Reading the environment here is configuration, not a loop switch.
 */
let cached: MediaStore | null = null;

export function mediaStore(): MediaStore {
  if (!cached) {
    const dir = process.env["MEDIA_DIR"]?.trim();
    cached = dir ? createFsMediaStore(dir) : nullMediaStore("MEDIA_DIR is not set");
  }
  return cached;
}

/** Test seam: replace the store; pass null to choose again from the environment. */
export function setMediaStore(store: MediaStore | null): void {
  cached = store;
}

const positive = (raw: string | undefined, fallback: number) => {
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
};

/** Bytes that may be stored in one UTC day, and in all. */
export function mediaBudgets(): { dailyBytes: number; maxBytes: number } {
  return {
    dailyBytes: positive(process.env["MEDIA_DAILY_BYTES"], 500_000_000),
    maxBytes: positive(process.env["MEDIA_MAX_BYTES"], 20_000_000_000),
  };
}
