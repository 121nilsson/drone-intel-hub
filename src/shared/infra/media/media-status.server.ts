import { isAssetId } from "@/entities/media/types";
import {
  MAX_ASSET_LOOKUP,
  MAX_RESEMBLING,
  type MediaAsset,
  type MediaStatus,
  type RemoveImageResult,
} from "@/shared/contracts/media-report";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { visionReaders } from "@/shared/infra/ai-proxy.server";
import { imageCeiling, imageTokenBudget } from "@/shared/infra/media/image-reading.server";
import { mediaBudgets, mediaStore } from "@/shared/infra/media/select.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";

const STATS_DAYS = 14;

/** What the Operations page shows: the folder, the switch, the counts and the budgets. */
/** Whether pictures are read, by which models, and what that has cost today. Names only, no keys. */
async function readingStatus(): Promise<MediaStatus["reading"]> {
  const enabled = autonomySwitchEnabled("image_reading");
  const readers = visionReaders();
  const budget = await imageTokenBudget().catch(() => null);
  const tokens = budget
    ? { used: budget.used, ceiling: budget.ceiling }
    : { used: { input: 0, output: 0 }, ceiling: imageCeiling() };
  const reason = !enabled
    ? "the image_reading switch is off"
    : !readers.length
      ? "no vision model is set: set <PROVIDER>_VISION_MODEL for a provider that has a key"
      : budget &&
          (budget.used.input >= budget.ceiling.input || budget.used.output >= budget.ceiling.output)
        ? "today's token ceiling for reading images is reached"
        : undefined;
  return { enabled, readers, tokens, ...(reason ? { reason } : {}) };
}

export async function mediaStatus(): Promise<MediaStatus> {
  const store = mediaStore();
  const base = {
    store: {
      available: store.available,
      ...(store.unavailable ? { unavailable: store.unavailable } : {}),
      ...(store.location ? { location: store.location } : {}),
    },
    collecting: autonomySwitchEnabled("media_collection"),
    reading: await readingStatus(),
  };
  const { dailyBytes, maxBytes } = mediaBudgets();
  try {
    const media = serverServices().media;
    const [stats, stored] = await Promise.all([media.stats(STATS_DAYS), media.storedBytes()]);
    return {
      ...base,
      stats,
      budgets: { dailyBytes, maxBytes, storedToday: stored.today, storedTotal: stored.total },
    };
  } catch (e) {
    return {
      ...base,
      stats: null,
      budgets: null,
      unavailable: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function lookupAssets(ids: readonly string[]): Promise<MediaAsset[]> {
  if (ids.length > MAX_ASSET_LOOKUP) throw new Error(`at most ${MAX_ASSET_LOOKUP} ids`);
  if (!ids.every(isAssetId)) throw new Error("not an asset id");
  return await serverServices().media.getMany([...new Set(ids)]);
}

/** Nothing read from a removed image stays in a post's text. */
async function dropImageText(asset: string): Promise<void> {
  const services = serverServices();
  if (!services.backend.capabilities.sql) return;
  const dispatches = new LocalDispatchRepository();
  await dispatches.attach(await services.backend.documents());
  for (const d of dispatches.list())
    if (d.imageText?.some((e) => e.asset === asset)) {
      const rest = d.imageText.filter((e) => e.asset !== asset);
      dispatches.update(d.id, { imageText: rest.length ? rest : undefined });
    }
  await dispatches.flush();
}

/** Pictures a model says resemble one of these entries (a merged entry answers to several), newest first. */
export async function resemblingAssets(droneIds: readonly string[]): Promise<MediaAsset[]> {
  const media = serverServices().media;
  const found = new Map<string, MediaAsset>();
  for (const id of new Set(droneIds))
    for (const a of await media.resembling(id, MAX_RESEMBLING)) found.set(a.id, a);
  return [...found.values()]
    .sort((a, b) => (b.reading?.at ?? "").localeCompare(a.reading?.at ?? ""))
    .slice(0, MAX_RESEMBLING);
}

/** An analyst's removal: the bytes go, the record stays so the image is never stored again. */
export async function removeImageAsset(id: string): Promise<RemoveImageResult> {
  if (!isAssetId(id)) return { ok: false, reason: "not an asset id" };
  const media = serverServices().media;
  const existing = await media.get(id);
  if (!existing) return { ok: false, reason: "no such image" };
  await media.markRemoved(id, "analyst", new Date().toISOString());
  await mediaStore().remove(id);
  await dropImageText(id);
  await recordAutonomyEvent({
    action: "image_removed",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: id,
    reversible: false,
    reason: "removed by an analyst; not stored again",
  });
  return { ok: true };
}
