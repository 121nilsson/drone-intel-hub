import { samePhoto } from "@/entities/media/phash";
import { foldSamePicture, unlinkImages } from "@/entities/media/same-picture";
import type { DispatchMedia } from "@/entities/media/types";
import type { MediaRepo } from "@/shared/contracts/media-store";
import type { DispatchRepository } from "@/shared/contracts/repository";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";
import { mediaStore } from "./select.server";

/** An asset younger than this is never taken: the post that will refer to it may still be written. */
const GRACE_MS = 24 * 3_600_000;
/** Assets deleted in one run. */
const MAX_REMOVED_PER_RUN = 500;
const CHUNK = 200;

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
});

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
): Promise<{ unlinked: number; folded: number }> {
  const all = posts.list();
  const referenced = new Set<string>();
  for (const d of all) for (const m of d.media ?? []) if (m.asset) referenced.add(m.asset);
  const ids = [...referenced];
  const removed = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK)
    for (const a of await media.getMany(ids.slice(i, i + CHUNK)))
      if (a.removed?.by === "analyst") removed.add(a.id);
  const hashes = await media.removedPhotos();
  const gone = (m: DispatchMedia) =>
    removed.has(m.asset!) || hashes.some((h) => samePhoto(h, m.phash));
  let unlinked = 0;
  let folded = 0;
  for (const d of all) {
    const cut = unlinkImages(d, gone);
    const fold = foldSamePicture(cut ? { ...d, ...cut.patch } : d);
    if (!cut && !fold) continue;
    unlinked += cut?.assets.length ?? 0;
    folded += fold?.dropped ?? 0;
    posts.update(d.id, { ...cut?.patch, ...fold?.patch });
  }
  if (unlinked || folded) await posts.flush?.();
  return { unlinked, folded };
}

async function openPosts(): Promise<SweepPosts> {
  const dispatches = new LocalDispatchRepository();
  await dispatches.attach(await serverServices().backend.documents());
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

  const { unlinked, folded } = await tidyPosts(opts.posts ?? (await openPosts()), media);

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
    reason: `${removed} unreferenced image(s) deleted, ${leftovers} left-over file(s) of removed images deleted, ${unrecorded} file(s) without a record; ${folded} extra size(s) of one picture and ${unlinked} removed picture(s) taken off posts`,
    removed,
    bytes,
    unrecorded,
    leftovers,
    unlinked,
    folded,
  };
  await recordAutonomyEvent({
    action: "media_sweep_run",
    actor: "media:sweep",
    actorKind: "system",
    targetCollection: "media",
    targetId: "images",
    verdict: removed || unlinked || folded ? "removed" : "kept",
    after: { removed, bytes, unrecorded, leftovers, unlinked, folded },
    reason: report.reason,
    reversible: false,
  });
  return report;
}
