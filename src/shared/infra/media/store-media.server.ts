import { postTime } from "@/entities/dispatch/post-time";
import { createHash } from "node:crypto";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  mediaWork,
  photoDuplicateOf,
  repostsToCompare,
  unfetchedIndices,
  type MediaPhase,
} from "@/entities/media/media-step";
import { surelySamePhoto } from "@/entities/media/phash";
import { foldSamePicture, sizesToCompare } from "@/entities/media/same-picture";
import type { DispatchMedia, MediaAsset, MediaFetchError } from "@/entities/media/types";
import type { DispatchRepository } from "@/shared/contracts/repository";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { mapWithConcurrency } from "../sources/pool";
import { fetchImage } from "./fetch-image.server";
import { analyseImage } from "./image-kit.server";
import { mediaBudgets, mediaStore } from "./select.server";
import { confirmedCopies, confirmedSizes } from "./size-variants.server";

/** Images fetched at once, never two from one host. */
const CONCURRENCY = 3;
/** Images fetched in one call: a sync that finds a backlog works it off over several ticks. */
const DEFAULT_MAX_IMAGES = 40;

export interface MediaStepReport {
  ran: boolean;
  reason: string;
  stored: number;
  reused: number;
  failed: Record<MediaFetchError, number>;
  duplicates: number;
  bytes: number;
}

export const emptyFailures = (): Record<MediaFetchError, number> => ({
  blocked: 0,
  gone: 0,
  too_large: 0,
  not_image: 0,
  too_small: 0,
  too_many_pixels: 0,
  timeout: 0,
  failed: 0,
  removed: 0,
  budget: 0,
});

export interface MediaStepOptions {
  now?: number;
  phase: MediaPhase;
  maxImages?: number;
  /** The pipeline's relevance gate on a post's text. */
  relevant?: (text: string) => boolean;
  /** An image reading can rescue a post the text gate drops (see mediaWork). */
  readingEnabled?: boolean;
}

const skipped = (reason: string): MediaStepReport => ({
  ran: false,
  reason,
  stored: 0,
  reused: 0,
  failed: emptyFailures(),
  duplicates: 0,
  bytes: 0,
});

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "unknown";
  }
};

type Outcome =
  | { kind: "stored" | "reused"; media: DispatchMedia; bytes: number }
  | { kind: "error"; error: MediaFetchError; attempt: boolean };

/**
 * Fetches and stores the pictures of posts that have none stored yet, and patches each post with
 * what came of every link. Before analysis only for media-led posts, whose picture is all they
 * are: a repost of a stored photo is recognised and folded into the first post. After analysis for
 * the posts that passed the relevance gate. Never throws for a fetch failure; each is an error on
 * the item, retried on a later run until it is final.
 */
export async function storePendingMedia(
  dispatches: Pick<DispatchRepository, "list" | "update">,
  opts: MediaStepOptions,
): Promise<MediaStepReport> {
  if (!autonomySwitchEnabled("media_collection")) return skipped("media collection is off");
  const store = mediaStore();
  if (!store.available) return skipped(store.unavailable ?? "no media store");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");

  const media = services.media;
  const now = opts.now ?? Date.now();
  const report: MediaStepReport = { ...skipped("ok"), ran: true };
  const posts = mediaWork(dispatches.list(), opts.phase, now, opts.relevant, {
    ...(opts.readingEnabled ? { readingEnabled: true } : {}),
  });
  if (posts.length === 0) return { ...report, reason: "nothing to fetch" };

  const budgets = mediaBudgets();
  const stored = await media.storedBytes();
  let today = stored.today;
  let total = stored.total;
  let budgetHit = false;
  // An analyst removed the picture, not one file of it: a re-encoded copy has another id.
  const removedPhotos = await media.removedPhotos();

  const tasks: { post: RawDispatch; index: number }[] = [];
  const limit = opts.maxImages ?? DEFAULT_MAX_IMAGES;
  for (const post of posts)
    for (const index of unfetchedIndices(post))
      if (tasks.length < limit) tasks.push({ post, index });

  // One writer per asset id: two posts carrying one picture in the same run must not both insert it.
  const inFlight = new Map<string, Promise<"stored" | "reused" | "removed">>();
  const keep = async (
    id: string,
    bytes: Uint8Array,
    analysis: Exclude<Awaited<ReturnType<typeof analyseImage>>, { error: unknown }>,
    postId: string,
  ): Promise<"stored" | "reused" | "removed"> => {
    const existing = await media.get(id);
    if (existing?.removed?.by === "analyst") return "removed";
    if (analysis.phash && removedPhotos.some((h) => surelySamePhoto(h, analysis.phash)))
      return "removed";
    if (existing && !existing.removed) return "reused";
    const at = new Date(now).toISOString();
    await store.put(id, "original", bytes);
    if (analysis.thumb) await store.put(id, "thumb", analysis.thumb);
    const asset: MediaAsset = {
      id,
      mime: analysis.header.mime,
      bytes: bytes.byteLength,
      width: analysis.header.width,
      height: analysis.header.height,
      ...(analysis.phash ? { phash: analysis.phash } : {}),
      thumb: !!analysis.thumb,
      storedAt: at,
      firstDispatchId: existing?.firstDispatchId ?? postId,
    };
    // A swept asset comes back as the same record; an unknown one is new.
    if (existing) await media.restore(asset);
    else await media.insert(asset);
    return "stored";
  };

  const one = async (t: { post: RawDispatch; index: number }): Promise<Outcome> => {
    const item = t.post.media![t.index]!;
    if (budgetHit || today >= budgets.dailyBytes || total >= budgets.maxBytes) {
      budgetHit = true;
      return { kind: "error", error: "budget", attempt: false };
    }
    const got = await fetchImage(item.url);
    if (!got.ok) return { kind: "error", error: got.error, attempt: true };
    const analysis = await analyseImage(got.bytes);
    if ("error" in analysis) return { kind: "error", error: analysis.error, attempt: true };
    const size = got.bytes.byteLength;
    const id = createHash("sha256").update(got.bytes).digest("hex");
    const pending = inFlight.get(id);
    if (!pending && (today + size > budgets.dailyBytes || total + size > budgets.maxBytes)) {
      budgetHit = true;
      return { kind: "error", error: "budget", attempt: false };
    }
    const work = pending ?? keep(id, got.bytes, analysis, t.post.id);
    if (!pending) inFlight.set(id, work);
    const result = await work;
    if (result === "removed") return { kind: "error", error: "removed", attempt: false };
    // Only the first of several posts carrying one picture wrote its bytes.
    const wrote = result === "stored" && !pending;
    if (wrote) {
      today += size;
      total += size;
    }
    const { header, phash } = analysis;
    const { error: _error, ...rest } = item;
    return {
      kind: wrote ? "stored" : "reused",
      bytes: wrote ? size : 0,
      media: {
        ...rest,
        asset: id,
        ...(phash ? { phash } : {}),
        mime: header.mime,
        bytes: size,
        width: header.width,
        height: header.height,
        fetchedAt: new Date(now).toISOString(),
      },
    };
  };

  const results = await mapWithConcurrency(tasks, CONCURRENCY, one, {
    key: (t) => hostOf(t.post.media![t.index]!.url),
  });

  // One patch per post, built from the post's items as they are now.
  const patches = new Map<string, DispatchMedia[]>();
  results.forEach((r, i) => {
    const t = tasks[i]!;
    const items = patches.get(t.post.id) ?? [...t.post.media!];
    if (r.status === "rejected") {
      report.failed.failed++;
      items[t.index] = {
        ...items[t.index]!,
        error: "failed",
        attempts: (items[t.index]!.attempts ?? 0) + 1,
      };
    } else if (r.value.kind === "error") {
      report.failed[r.value.error]++;
      const m = items[t.index]!;
      items[t.index] = {
        ...m,
        error: r.value.error,
        ...(r.value.attempt ? { attempts: (m.attempts ?? 0) + 1 } : {}),
      };
    } else {
      report[r.value.kind]++;
      report.bytes += r.value.bytes;
      items[t.index] = r.value.media;
    }
    patches.set(t.post.id, items);
  });
  // Two links of one post that turned out to be one picture (the hash and the pixels say so once the
  // bytes are in hand) leave one item; the other's bytes are unreferenced and go with the sweep.
  const confirmed = await confirmedSizes(
    store,
    [...patches.values()].flatMap((items) => sizesToCompare({ media: items })),
  );
  const postOf = new Map(tasks.map((t) => [t.post.id, t.post]));
  for (const [id, items] of patches) {
    const fold = foldSamePicture({ media: items, imageText: postOf.get(id)?.imageText }, confirmed);
    dispatches.update(id, fold ? fold.patch : { media: items });
  }

  if (opts.phase === "before_analysis") {
    // Oldest first: of three reposts the second folds into the first, the third into the first too.
    const touched = [...patches.keys()];
    const fresh = dispatches.list();
    const mine = fresh
      .filter((d) => touched.includes(d.id) && d.status === "pending" && d.mediaLed === true)
      .sort((a, b) => postTime(a) - postTime(b));
    for (const { id } of mine) {
      const pending = () => dispatches.list().find((d) => d.id === id && d.status === "pending");
      const before = pending();
      if (!before) continue;
      const copies = await confirmedCopies(store, repostsToCompare(before, dispatches.list()));
      // Read again: the comparison took time, and another writer may have had the post meanwhile.
      const post = pending();
      const dup = post && photoDuplicateOf(post, dispatches.list(), copies);
      if (!dup) continue;
      dispatches.update(post.id, {
        status: "duplicate",
        duplicateOf: dup.of.id,
        duplicateBy: "photo",
        text: "",
        mediaLed: undefined,
        media: dup.media,
      });
      report.duplicates++;
    }
  }

  const failedTotal = Object.values(report.failed).reduce((a, b) => a + b, 0);
  report.reason = `${report.stored} stored, ${report.reused} reused, ${failedTotal} not stored, ${report.duplicates} repost(s) folded`;
  return report;
}

/** One short line for the sync log and the job line; "" when nothing happened. */
export function mediaSummary(r: MediaStepReport): string {
  if (!r.ran) return "";
  const failed = Object.entries(r.failed)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
  if (!r.stored && !r.reused && !r.duplicates && !failed) return "";
  const parts = [`${r.stored} stored`];
  if (r.reused) parts.push(`${r.reused} reused`);
  if (r.duplicates) parts.push(`${r.duplicates} repost(s) folded`);
  if (failed) parts.push(`not stored: ${failed}`);
  return `images: ${parts.join(", ")}`;
}
