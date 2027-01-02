import type { JunkFilterReport } from "@/shared/contracts/junk-filter-report";
import type { PictureHistoryReport } from "@/shared/contracts/picture-history-report";
import type { KindCheckReport } from "@/shared/contracts/kind-check-report";
import { createServerFn } from "@tanstack/react-start";
import {
  IMAGE_MARK_VALUES,
  IMAGE_VERDICT_VALUES,
  isAssetId,
  type ImageMarkValue,
  type ImageVerdictValue,
} from "@/entities/media/types";
import {
  IMAGE_VIEWS,
  type ImageMarkResult,
  type ImagePage,
  type ImageQuery,
  type ImageView,
  type PeopleFilterReport,
} from "@/shared/contracts/image-library";
import type { PicturePost } from "@/entities/media/gallery";
import type { PictureLink } from "@/entities/media/system-picture";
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

const checkFilterRun = (d: unknown): { run: string } => {
  const run = (d as { run?: unknown } | null)?.run;
  if (typeof run !== "string" || !/^people:[\d:.TZ-]{20,30}$/.test(run))
    throw new Error("run must be a run of the people filter");
  return { run };
};

/** The owner brings back what one run of the people filter set aside, from its Ledger row. */
export const undoPeopleFilterRun = createServerFn({ method: "POST" })
  .validator(checkFilterRun)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { takeBackSetAside } = await import("./people-filter.server");
    return await takeBackSetAside(data.run);
  });

const checkVersion = (d: unknown): { version: number } => {
  const version = (d as { version?: unknown } | null)?.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1)
    throw new Error("version must be a version of the filter");
  return { version };
};

/** The owner takes the acting version of the people filter out of use; the previous one acts again. */
export const undoPeopleFilterVersion = createServerFn({ method: "POST" })
  .validator(checkVersion)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { takeBackVersion } = await import("./people-filter-training.server");
    return await takeBackVersion(data.version);
  });

/** The owner puts a version of the people filter that acted before in use again. */
export const reinstatePeopleFilterVersion = createServerFn({ method: "POST" })
  .validator(checkVersion)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { reinstateVersion } = await import("./people-filter-training.server");
    return await reinstateVersion(data.version);
  });

const checkRunOf = (filter: "junk" | "kind") => (d: unknown) => {
  const run = (d as { run?: unknown } | null)?.run;
  if (
    typeof run !== "string" ||
    !run.startsWith(`${filter}:`) ||
    !/^\w+:[\d:.TZ-]{20,30}$/.test(run)
  )
    throw new Error(`run must be a run of the ${filter} ${filter === "junk" ? "filter" : "check"}`);
  return { run };
};

/** The owner brings back what one run of the junk filter set aside, from its Ledger row. */
export const undoJunkFilterRun = createServerFn({ method: "POST" })
  .validator(checkRunOf("junk"))
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { takeBackJunkRun } = await import("./junk-filter.server");
    return await takeBackJunkRun(data.run);
  });

/** The owner takes the acting version of the junk filter out of use; the previous one acts again. */
export const undoJunkFilterVersion = createServerFn({ method: "POST" })
  .validator(checkVersion)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { takeBackJunkVersion } = await import("./junk-filter.server");
    return await takeBackJunkVersion(data.version);
  });

/** The owner brings back what one run of the kind check set aside, from its Ledger row. */
export const undoKindCheckRun = createServerFn({ method: "POST" })
  .validator(checkRunOf("kind"))
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { takeBackKindRun } = await import("./kind-check.server");
    return await takeBackKindRun(data.run);
  });

/** The owner takes the acting version of the kind check out of use; the previous one acts again. */
export const undoKindCheckVersion = createServerFn({ method: "POST" })
  .validator(checkVersion)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { takeBackKindVersion } = await import("./kind-check.server");
    return await takeBackKindVersion(data.version);
  });

/** How the kind check is doing. */
export const fetchKindCheck = createServerFn({ method: "GET" }).handler(
  async (): Promise<KindCheckReport> => {
    const { kindCheckReport } = await import("./kind-check.server");
    return await kindCheckReport();
  },
);

/** What the picture filters and the second image model did over time. */
export const fetchPictureHistory = createServerFn({ method: "GET" }).handler(
  async (): Promise<PictureHistoryReport> => {
    const { pictureHistoryReport } = await import("./picture-history.server");
    return await pictureHistoryReport();
  },
);

/** How the junk filter is doing. */
export const fetchJunkFilter = createServerFn({ method: "GET" }).handler(
  async (): Promise<JunkFilterReport> => {
    const { junkFilterReport } = await import("./junk-filter.server");
    return await junkFilterReport();
  },
);

const checkMark = (d: unknown): { id: string; value: ImageMarkValue | null } => {
  const o = (d ?? {}) as { id?: unknown; value?: unknown };
  if (!isAssetId(o.id)) throw new Error("not an asset id");
  if (o.value !== null && !IMAGE_MARK_VALUES.includes(o.value as ImageMarkValue))
    throw new Error("value must be system, hide, irrelevant or null");
  return { id: o.id, value: o.value as ImageMarkValue | null };
};

/** An analyst's mark on a picture for every page it is on, or null to take it back. */
export const setImageMark = createServerFn({ method: "POST" })
  .validator(checkMark)
  .handler(async ({ data }): Promise<ImageMarkResult> => {
    const { markImage } = await import("./image-library.server");
    return await markImage(data.id, data.value);
  });

const checkQuery = (d: unknown): ImageQuery => {
  const o = (d ?? {}) as { view?: unknown; droneIds?: unknown; offset?: unknown };
  if (!IMAGE_VIEWS.includes(o.view as ImageView)) throw new Error("no such view");
  if (typeof o.offset !== "number" || !Number.isInteger(o.offset) || o.offset < 0)
    throw new Error("offset must be a whole number");
  return {
    view: o.view as ImageView,
    offset: o.offset,
    ...(o.droneIds === undefined ? {} : { droneIds: checkEntries(d).droneIds }),
  };
};

/** One page of the Images page. */
export const fetchImagePage = createServerFn({ method: "POST" })
  .validator(checkQuery)
  .handler(async ({ data }): Promise<ImagePage> => {
    const { imagePage } = await import("./image-library.server");
    return await imagePage(data);
  });

/** How the people filter is doing and what it costs. */
export const fetchPeopleFilter = createServerFn({ method: "GET" }).handler(
  async (): Promise<PeopleFilterReport> => {
    const { peopleFilterReport } = await import("./image-library.server");
    return await peopleFilterReport();
  },
);

/** Every picture an analyst says shows a system, for the cards. */
export const fetchLinkedPictures = createServerFn({ method: "GET" }).handler(
  async (): Promise<PictureLink[]> => {
    const { linkedPictures } = await import("./image-library.server");
    return await linkedPictures();
  },
);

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
