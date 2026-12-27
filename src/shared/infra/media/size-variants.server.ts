import { pairKey } from "@/entities/media/copy-work";
import {
  cropMatch,
  prepareImage,
  type Grey,
  type PreparedImage,
} from "@/entities/media/crop-match";
import { COPY_SIDE, isSameCopy } from "@/entities/media/same-copy";
import { isSizeVariant } from "@/entities/media/same-picture";
import type { MediaStore } from "@/shared/contracts/media-store";
import { colourPlanes, greyImage } from "./image-kit.server";

/**
 * Which pairs of stored files that the hash takes for one picture are one by their pixels, as
 * `pairKey`s. What the callers fold is deleted, so a file that is gone, or cannot be read or
 * decoded, confirms nothing: both stay, and the run goes on.
 */
async function confirmed<T>(
  store: MediaStore,
  pairs: readonly (readonly [string, string])[],
  prepare: (bytes: Uint8Array) => Promise<T | null>,
  same: (a: T, b: T) => boolean,
): Promise<Set<string>> {
  const known = new Map<string, T | null>();
  const load = async (id: string) => {
    const seen = known.get(id);
    if (seen !== undefined) return seen;
    let picture: T | null = null;
    try {
      const bytes = (await store.get(id, "thumb")) ?? (await store.get(id, "original"));
      picture = bytes ? await prepare(bytes) : null;
    } catch (e) {
      console.warn(`[media] ${id.slice(0, 12)} could not be compared:`, e);
    }
    known.set(id, picture);
    return picture;
  };
  const out = new Set<string>();
  for (const [a, b] of pairs) {
    const [x, y] = [await load(a), await load(b)];
    if (x && y && same(x, y)) out.add(pairKey(a, b));
  }
  return out;
}

const prepared = async (bytes: Uint8Array): Promise<PreparedImage | null> => {
  const grey = await greyImage(bytes);
  return grey ? prepareImage(grey) : null;
};

/** The pairs within one post that are one picture in two sizes, for `foldSamePicture`. */
export const confirmedSizes = (store: MediaStore, pairs: readonly (readonly [string, string])[]) =>
  confirmed(store, pairs, prepared, (a, b) => isSizeVariant(cropMatch(a, b)));

/**
 * The pairs of a repost and an earlier post that are one picture, for `photoDuplicateOf`. A repost
 * often has the very size of the original, and so has the next day's card on one template: the
 * place that differs most tells them apart.
 */
export const confirmedCopies = (store: MediaStore, pairs: readonly (readonly [string, string])[]) =>
  confirmed(
    store,
    pairs,
    async (bytes): Promise<{ whole: PreparedImage; planes: Grey[] } | null> => {
      const [whole, planes] = [await prepared(bytes), await colourPlanes(bytes, COPY_SIDE)];
      return whole && planes ? { whole, planes } : null;
    },
    (a, b) => isSameCopy(cropMatch(a.whole, b.whole), a.planes, b.planes),
  );
