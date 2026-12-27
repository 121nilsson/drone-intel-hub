import { surelySamePhoto } from "@/entities/media/phash";
import { foldSamePicture, sizesToCompare, unlinkImages } from "@/entities/media/same-picture";
import type { DispatchMedia, ImageMime } from "@/entities/media/types";
import type { MediaRepo, MediaStore } from "@/shared/contracts/media-store";
import type { DispatchRepository } from "@/shared/contracts/repository";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";
import { archivePictures, removedByAnalyst } from "./archive-pictures.server";
import { analyseImage, MAX_DECODE_PIXELS } from "./image-kit.server";
import { mediaStore } from "./select.server";
import { confirmedSizes } from "./size-variants.server";

/** An asset younger than this is never taken: the post that will refer to it may still be written. */
const GRACE_MS = 24 * 3_600_000;
/** Assets deleted in one run. */
const MAX_REMOVED_PER_RUN = 500;
const CHUNK = 200;
/**
 * Formats stored before the app decoded them, so their files have no perceptual hash: every such
 * photo was its own tile however many outlets carried it. A run hashes this many of them, newest
 * first, within this much time. A file over the decode cap is not asked for; one that fails to
 * decode is asked again next run.
 */
const LATE_DECODED: readonly ImageMime[] = ["image/webp", "image/gif"];
const MAX_HASHED_PER_RUN = 250;
const HASH_BUDGET_MS = 60_000;

export interface SweepReport {
  ran: boolean;
  reason: string;
  removed: number;
  bytes: number;
  /** Files on disk with no record. Left alone: the store cannot say how old they are. */
  unrecorded: number;
  /** Files of images already marked removed, deleted now. */
  leftovers: number;
  /** Items taken off posts because an analyst removed their picture. */
  unlinked: number;
  /** Items taken off posts because the post held the same picture in another size. */
  folded: number;
  /** Stored files given the perceptual hash their format had no decoder for when they came in. */
  hashed: number;
}

/** The posts the sweep puts right. `flush` is the repository's; a test's list has none. */
export type SweepPosts = Pick<DispatchRepository, "list" | "update"> & {
  flush?: () => Promise<void>;
};

const skipped = (reason: string): SweepReport => ({
  ran: false,
  reason,
  removed: 0,
  bytes: 0,
  unrecorded: 0,
  leftovers: 0,
  unlinked: 0,
  folded: 0,
  hashed: 0,
});

/**
 * Hashes stored files whose format had no decoder when they came in, from the bytes on disk; a
 * thumbnail is written where there was none. Returns the hash of each asset that got one, which
 * `tidyPosts` copies onto the posts' items, where the gallery, the fold and the removal check read it.
 */
async function hashBacklog(media: MediaRepo, store: MediaStore): Promise<Map<string, string>> {
  const hashed = new Map<string, string>();
  const started = performance.now();
  for (const a of await media.unhashed(LATE_DECODED, MAX_DECODE_PIXELS, MAX_HASHED_PER_RUN)) {
    if (performance.now() - started > HASH_BUDGET_MS) break;
    const bytes = await store.get(a.id, "original");
    if (!bytes) continue;
    const analysis = await analyseImage(bytes);
    if ("error" in analysis || !analysis.phash) continue;
    const thumb = a.thumb || !!analysis.thumb;
    if (!a.thumb && analysis.thumb) await store.put(a.id, "thumb", analysis.thumb);
    await media.setFingerprint(a.id, analysis.phash, thumb);
    hashed.set(a.id, analysis.phash);
  }
  return hashed;
}

/** The items with the hash `hashed` holds for their asset, or null when none was missing one. */
function withHashes(
  media: readonly DispatchMedia[] | undefined,
  hashed: ReadonlyMap<string, string>,
): DispatchMedia[] | null {
  if (!media || hashed.size === 0) return null;
  let changed = false;
  const next = media.map((m) => {
    const phash = m.asset && !m.phash ? hashed.get(m.asset) : undefined;
    if (!phash) return m;
    changed = true;
    return { ...m, phash };
  });
  return changed ? next : null;
}

/**
 * Puts the posts right before any bytes are deleted. An item whose picture an analyst removed (the
 * asset, or by its hash the same photo in other bytes) says "removed" in its place, so a removal
 * reaches posts it was written before or missed. A post that holds one picture in several sizes
 * keeps one (`foldSamePicture`). What leaves a post here is unreferenced from then on, and its
 * bytes go with the sweep that follows its day of grace.
 */
async function tidyPosts(
  posts: SweepPosts,
  media: MediaRepo,
  store: MediaStore,
  hashed: ReadonlyMap<string, string>,
): Promise<{ unlinked: number; folded: number }> {
  const referenced = new Set<string>();
  for (const d of posts.list()) for (const m of d.media ?? []) if (m.asset) referenced.add(m.asset);
  const ids = [...referenced];
  const removed = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK)
    for (const a of await media.getMany(ids.slice(i, i + CHUNK)))
      if (a.removed?.by === "analyst") removed.add(a.id);
  const hashes = await media.removedPhotos();
  const gone = (m: DispatchMedia) =>
    removed.has(m.asset!) || hashes.some((h) => surelySamePhoto(h, m.phash));
  const confirmed = await confirmedSizes(
    store,
    posts.list().flatMap((d) => sizesToCompare({ media: withHashes(d.media, hashed) ?? d.media })),
  );
  let unlinked = 0;
  let folded = 0;
  let filledAny = false;
  // Listed again: this process may have written to a post while the pictures were compared.
  for (const d of posts.list()) {
    // A hash found tonight goes on first, so the removal check and the fold below see it.
    const filled = withHashes(d.media, hashed);
    const base = filled ? { ...d, media: filled } : d;
    const cut = unlinkImages(base, gone);
    const fold = foldSamePicture(cut ? { ...base, ...cut.patch } : base, confirmed);
    if (!filled && !cut && !fold) continue;
    filledAny ||= !!filled;
    unlinked += cut?.assets.length ?? 0;
    folded += fold?.dropped ?? 0;
    posts.update(d.id, { ...(filled ? { media: filled } : {}), ...cut?.patch, ...fold?.patch });
  }
  if (unlinked || folded || filledAny) await posts.flush?.();
  return { unlinked, folded };
}

/** The newest posts, and of the older ones those with something to put right. */
async function openPosts(
  media: MediaRepo,
  hashed: ReadonlyMap<string, string>,
): Promise<SweepPosts> {
  const dispatches = new LocalDispatchRepository();
  await dispatches.attach(await serverServices().backend.documents());
  const { posts, records } = await archivePictures(media);
  const gone = await removedByAnalyst(media, records);
  await dispatches.hydrate(
    posts
      .filter((p) => p.media!.some((m) => hashed.has(m.asset ?? "") || gone(m)))
      .map((p) => p.id),
  );
  return dispatches;
}

/**
 * Puts the posts right (`tidyPosts`), then deletes the bytes of assets no post refers to. The record stays, marked removed by "sweep", so a
 * picture a post carries again is stored again (and restored) and the history stays whole. An
 * analyst's removal is a different mark and is never touched here.
 */
export async function runMediaSweep(
  opts: { now?: number; posts?: SweepPosts } = {},
): Promise<SweepReport> {
  if (!autonomySwitchEnabled("media_collection")) return skipped("media collection is off");
  const store = mediaStore();
  if (!store.available) return skipped(store.unavailable ?? "no media store");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const media = services.media;
  const now = opts.now ?? Date.now();
  const at = new Date(now).toISOString();

  const hashes = await hashBacklog(media, store);
  const hashed = hashes.size;
  const { unlinked, folded } = await tidyPosts(
    opts.posts ?? (await openPosts(media, hashes)),
    media,
    store,
    hashes,
  );

  const ids = await media.orphans(new Date(now - GRACE_MS).toISOString(), MAX_REMOVED_PER_RUN);
  const records = new Map((await media.getMany(ids)).map((a) => [a.id, a]));
  let removed = 0;
  let bytes = 0;
  for (const id of ids) {
    // The record first: a file whose record says removed is never served, the other order could
    // leave a record that points at nothing.
    await media.markRemoved(id, "sweep", at);
    await store.remove(id);
    removed++;
    bytes += records.get(id)?.bytes ?? 0;
  }

  const onDisk = await store.list();
  let unrecorded = 0;
  let leftovers = 0;
  for (let i = 0; i < onDisk.length; i += CHUNK) {
    const chunk = onDisk.slice(i, i + CHUNK);
    const known = new Map((await media.getMany(chunk)).map((a) => [a.id, a]));
    unrecorded += chunk.filter((id) => !known.has(id)).length;
    // Bytes a removal left behind (the delete failed after the record was marked) go now.
    for (const id of chunk)
      if (known.get(id)?.removed) {
        await store.remove(id);
        leftovers++;
      }
  }

  const report: SweepReport = {
    ran: true,
    reason: `${removed} unreferenced image(s) deleted, ${leftovers} left-over file(s) of removed images deleted, ${unrecorded} file(s) without a record; ${folded} extra size(s) of one picture and ${unlinked} removed picture(s) taken off posts; ${hashed} stored image(s) hashed`,
    removed,
    bytes,
    unrecorded,
    leftovers,
    unlinked,
    folded,
    hashed,
  };
  await recordAutonomyEvent({
    action: "media_sweep_run",
    actor: "media:sweep",
    actorKind: "system",
    targetCollection: "media",
    targetId: "images",
    verdict: removed || unlinked || folded ? "removed" : "kept",
    after: { removed, bytes, unrecorded, leftovers, unlinked, folded, hashed },
    reason: report.reason,
    reversible: false,
  });
  return report;
}
