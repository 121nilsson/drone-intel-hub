import { createServerFn } from "@tanstack/react-start";
import { isAssetId } from "@/entities/media/types";
import {
  MAX_ASSET_LOOKUP,
  MAX_RESEMBLING_IDS,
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

/** An analyst deletes an image for good; it is not stored again. */
export const removeImage = createServerFn({ method: "POST" })
  .validator(checkId)
  .handler(async ({ data }): Promise<RemoveImageResult> => {
    const { removeImageAsset } = await import("./media-status.server");
    return await removeImageAsset(data.id);
  });
