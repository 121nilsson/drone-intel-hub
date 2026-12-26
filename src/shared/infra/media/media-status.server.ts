import { mediaOf, type PicturePost } from "@/entities/media/gallery";
import { isPhotograph } from "@/entities/media/people-filter";
import { unlinkImages } from "@/entities/media/same-picture";
import { isAssetId, type DispatchMedia, type ImageVerdictValue } from "@/entities/media/types";
import {
  MAX_ASSET_LOOKUP,
  MAX_RESEMBLING,
  type ImageVerdictResult,
  type MediaAsset,
  type MediaStatus,
  type RemoveImageResult,
} from "@/shared/contracts/media-report";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { visionReaders } from "@/shared/infra/ai-proxy.server";
import { isSpent, outputBudget } from "@/shared/infra/loop-budget.server";
import { archivePictures, removedByAnalyst } from "@/shared/infra/media/archive-pictures.server";
import { copiesOf } from "@/shared/infra/media/photo-copies.server";
import { screensInForce } from "@/shared/infra/media/people-filter.server";
import { mediaBudgets, mediaStore } from "@/shared/infra/media/select.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";

const STATS_DAYS = 14;

/** What the Operations page shows: the folder, the switch, the counts and the budgets. */
/** Whether pictures are read, by which models, and what that has cost today. Names only, no keys. */
async function readingStatus(): Promise<MediaStatus["reading"]> {
  const enabled = autonomySwitchEnabled("image_reading");
  const readers = visionReaders();
  const output = await outputBudget("images").catch(() => null);
  const reason = !enabled
    ? "the image_reading switch is off"
    : !readers.length
      ? "no vision model is set: set <PROVIDER>_VISION_MODEL for a provider that has a key"
      : output && isSpent(output)
        ? "today's output tokens for reading images are used"
        : undefined;
  return { enabled, readers, output, ...(reason ? { reason } : {}) };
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
  const media = serverServices().media;
  const wanted = [...new Set(ids)];
  const assets = await screensInForce(await media.getMany(wanted));
  if (!autonomySwitchEnabled("image_copies")) return assets;
  // Best effort: without the comparisons a page only shows a crop as a picture of its own.
  const copies = await media.copiesOf(wanted).catch(() => new Map<string, string[]>());
  return assets.map((a) => {
    const same = copies.get(a.id);
    return same ? { ...a, copies: same } : a;
  });
}

/**
 * Takes a removed picture off the posts: every item that is this asset or one of its copies
 * (`copiesOf`: another size, a re-encoded file) says "removed" from now on, and nothing a
 * model read in it stays in a post's text. Returns the assets that went with it and the posts touched.
 */
async function unlinkFromPosts(
  asset: MediaAsset,
): Promise<{ assets: string[]; posts: number; flush: () => Promise<void> }> {
  const services = serverServices();
  // Looked for among the records: a linked picture is on a page without its post.
  const assets = new Set([asset.id, ...(await copiesOf(asset))]);
  if (!services.backend.capabilities.sql)
    return { assets: [...assets], posts: 0, flush: async () => {} };
  const dispatches = new LocalDispatchRepository();
  await dispatches.attach(await services.backend.documents());
  // A page shows pictures of posts older than the newest ones loaded here, so those are cut as well.
  const { posts: carrying } = await archivePictures(services.media);
  const gone = (m: DispatchMedia) => !!m.asset && assets.has(m.asset);
  await dispatches.hydrate(carrying.filter((p) => p.media!.some(gone)).map((p) => p.id));
  let posts = 0;
  for (const d of dispatches.list()) {
    const cut = unlinkImages(d, gone);
    if (!cut) continue;
    dispatches.update(d.id, cut.patch);
    posts++;
  }
  // Text filed under one of these assets on a post that no longer lists the picture goes too.
  for (const d of dispatches.list())
    if (d.imageText?.some((e) => assets.has(e.asset))) {
      const rest = d.imageText.filter((e) => !assets.has(e.asset));
      dispatches.update(d.id, { imageText: rest.length ? rest : undefined });
    }
  return { assets: [...assets], posts, flush: () => dispatches.flush() };
}

/**
 * The posts filed under one of these entries that carry a stored picture, from the whole archive.
 * A picture that was removed is left out, also where the post still lists it. A picture an analyst
 * linked to one of these entries comes with the post it was first stored from, filed under that entry
 * here and nowhere else: the post's text and figures stay where they are.
 */
export async function picturePosts(droneIds: readonly string[]): Promise<PicturePost[]> {
  const media = serverServices().media;
  const wanted = [...new Set(droneIds)];
  const { posts, records } = await archivePictures(media, wanted);
  const byAnalyst = await removedByAnalyst(media, records);
  const filed = posts.map((p) => ({
    ...p,
    media: p.media!.filter((m) => !m.asset || !(records.get(m.asset)?.removed || byAnalyst(m))),
  }));
  const there = new Set(filed.flatMap((p) => p.media.map((m) => m.asset)));
  const linked = new Map<string, PicturePost>();
  for (const { asset, droneIds: to, post } of await media.linked(wanted)) {
    if (there.has(asset.id) || byAnalyst(mediaOf(asset))) continue;
    const id = `linked:${asset.id}`;
    linked.set(id, {
      sourceName: post?.sourceName || LINKED_SOURCE,
      url: post?.url ?? "",
      text: post?.text ?? "",
      createdAt: post?.createdAt ?? asset.storedAt,
      ...(post?.publishedAt ? { publishedAt: post.publishedAt } : {}),
      id,
      droneIds: to,
      media: [mediaOf(asset)],
    });
  }
  return [...filed, ...linked.values()];
}

const LINKED_SOURCE = "a post no longer kept";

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

/**
 * An analyst's removal is of the picture, not of one file: every stored size of it goes, every post
 * that carried one says "removed" in its place, and the records stay so none is stored again. The
 * records are marked before the posts are written, so a copy is never served in between; a post
 * the write misses is put right by the sweep.
 */
export async function removeImageAsset(id: string): Promise<RemoveImageResult> {
  if (!isAssetId(id)) return { ok: false, reason: "not an asset id" };
  const media = serverServices().media;
  const existing = await media.get(id);
  if (!existing) return { ok: false, reason: "no such image" };
  const at = new Date().toISOString();
  const linked = await unlinkFromPosts(existing);
  for (const a of linked.assets) {
    await media.markRemoved(a, "analyst", at, isPhotograph(existing));
    await mediaStore().remove(a);
  }
  await linked.flush();
  const others = linked.assets.filter((a) => a !== id);
  await recordAutonomyEvent({
    action: "image_removed",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: id,
    reversible: false,
    after: { removed: linked.assets, posts: linked.posts },
    reason: `removed by an analyst; not stored again${others.length ? `; ${others.length} other stored size(s) of the same picture went with it` : ""}`,
  });
  return { ok: true, removed: linked.assets, posts: linked.posts };
}

const VERDICT_WORDS: Record<ImageVerdictValue, string> = {
  fits: "shows this system",
  not_this: "does not belong on this system's page",
};

/**
 * An analyst's optional thumb: whether a picture belongs on one entry's page, or `null` to take
 * the thumb back. It places the picture on that page only (entities/media/placement.ts); nothing
 * is deleted and no other page changes. Each change is one ledger event, so the thumbs can later
 * be counted against what the reader placed.
 */
export async function setImageVerdict(
  id: string,
  droneId: string,
  verdict: ImageVerdictValue | null,
): Promise<ImageVerdictResult> {
  if (!isAssetId(id)) return { ok: false, reason: "not an asset id" };
  const media = serverServices().media;
  const existing = await media.get(id);
  if (!existing) return { ok: false, reason: "no such image" };
  if (existing.removed?.by === "analyst") return { ok: false, reason: "the image was removed" };
  const before = existing.verdicts?.[droneId];
  if ((before?.verdict ?? null) === verdict) return { ok: true, verdicts: existing.verdicts ?? {} };
  const at = new Date().toISOString();
  const verdicts = await media.setVerdict(id, droneId, verdict, at);
  if (!verdicts) return { ok: false, reason: "no such image" };
  await recordAutonomyEvent({
    action: "image_verdict_set",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: id,
    category: "image_placement",
    verdict: verdict ?? "cleared",
    before: {
      droneId,
      verdict: before?.verdict ?? null,
      reading: existing.reading
        ? { kind: existing.reading.kind, resembles: existing.reading.resembles?.droneId ?? null }
        : null,
    },
    after: { droneId, verdict },
    reason: verdict
      ? `an analyst says this picture ${VERDICT_WORDS[verdict]} (${droneId}); only that page changes`
      : `an analyst took back the thumb on ${droneId}; the reader places the picture again`,
    reversible: true,
  });
  return { ok: true, verdicts };
}
