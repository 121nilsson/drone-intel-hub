import { createServerFn } from "@tanstack/react-start";
import { IMAGE_VERDICT_VALUES, isAssetId, type ImageVerdictValue } from "@/entities/media/types";
import type { PicturePost } from "@/entities/media/gallery";
import {
  MAX_ASSET_LOOKUP,
  MAX_RESEMBLING_IDS,
  type ImageVerdictResult,
  type MediaAsset,
  type MediaStatus,
  type RemoveImageResult,
} from "@/shared/contracts/media-report";

const checkIds = (d: unknown): { ids: string[] } => {
  const ids = (d as { ids?: unknown } | null)?.ids;
  if (!Array.isArray(ids) || ids.length > MAX_ASSET_LOOKUP || !ids.every(isAssetId))
    throw new Error("ids must be at most " + MAX_ASSET_LOOKUP + " asset ids");
  return { ids: ids as string[] };
};

const checkId = (d: unknown): { id: string } => {
  const id = (d as { id?: unknown } | null)?.id;
  if (!isAssetId(id)) throw new Error("not an asset id");
  return { id };
};

/** The Operations page's "Images" panel. Read-only. */
export const fetchMediaStatus = createServerFn({ method: "GET" }).handler(
  async (): Promise<MediaStatus> => {
    const { mediaStatus } = await import("./media-status.server");
    return await mediaStatus();
  },
);

/** The records of the images a page shows, by asset id. */
export const fetchMediaAssets = createServerFn({ method: "POST" })
  .validator(checkIds)
  .handler(async ({ data }): Promise<MediaAsset[]> => {
    const { lookupAssets } = await import("./media-status.server");
    return await lookupAssets(data.ids);
  });

const checkEntries = (d: unknown): { droneIds: string[] } => {
  const ids = (d as { droneIds?: unknown } | null)?.droneIds;
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > MAX_RESEMBLING_IDS ||
    !ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= 200)
  )
    throw new Error("droneIds must be one to " + MAX_RESEMBLING_IDS + " entry ids");
  return { droneIds: ids as string[] };
};

/** The pictures a model says resemble these entries (one entry, or a merge group). Unconfirmed. */
export const fetchResemblances = createServerFn({ method: "POST" })
  .validator(checkEntries)
  .handler(async ({ data }): Promise<MediaAsset[]> => {
    const { resemblingAssets } = await import("./media-status.server");
    return await resemblingAssets(data.droneIds);
  });

/** The posts under these entries that carry a stored picture, however old. */
export const fetchPicturePosts = createServerFn({ method: "POST" })
  .validator(checkEntries)
  .handler(async ({ data }): Promise<PicturePost[]> => {
    const { picturePosts } = await import("./media-status.server");
    return await picturePosts(data.droneIds);
  });

const checkVerdict = (
  d: unknown,
): { id: string; droneId: string; verdict: ImageVerdictValue | null } => {
  const o = (d ?? {}) as { id?: unknown; droneId?: unknown; verdict?: unknown };
  if (!isAssetId(o.id)) throw new Error("not an asset id");
  if (typeof o.droneId !== "string" || o.droneId.length === 0 || o.droneId.length > 200)
    throw new Error("droneId must be an entry id");
  if (o.verdict !== null && !IMAGE_VERDICT_VALUES.includes(o.verdict as ImageVerdictValue))
    throw new Error("verdict must be fits, not_this or null");
  return { id: o.id, droneId: o.droneId, verdict: o.verdict as ImageVerdictValue | null };
};

/** An analyst's optional thumb on a picture for one entry's page, or null to take it back. */
export const setImageVerdict = createServerFn({ method: "POST" })
  .validator(checkVerdict)
  .handler(async ({ data }): Promise<ImageVerdictResult> => {
    const { setImageVerdict: set } = await import("./media-status.server");
    return await set(data.id, data.droneId, data.verdict);
  });

const checkRun = (d: unknown): { run: string } => {
  const run = (d as { run?: unknown } | null)?.run;
  if (typeof run !== "string" || !/^copies:[\d:.TZ-]{20,30}$/.test(run))
    throw new Error("run must be a run of the image comparison");
  return { run };
};

/** The owner's undo of one run of the image comparison, from its Ledger row. */
export const undoImageCopies = createServerFn({ method: "POST" })
  .validator(checkRun)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { takeBackCopies } = await import("./image-copies.server");
    return await takeBackCopies(data.run);
  });

/** An analyst deletes an image for good; it is not stored again. */
export const removeImage = createServerFn({ method: "POST" })
  .validator(checkId)
  .handler(async ({ data }): Promise<RemoveImageResult> => {
    const { removeImageAsset } = await import("./media-status.server");
    return await removeImageAsset(data.id);
  });
