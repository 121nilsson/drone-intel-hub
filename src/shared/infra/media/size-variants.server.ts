import { pairKey } from "@/entities/media/copy-work";
import { cropMatch, prepareImage, type PreparedImage } from "@/entities/media/crop-match";
import { isSizeVariant } from "@/entities/media/same-picture";
import type { MediaStore } from "@/shared/contracts/media-store";
import { greyImage } from "./image-kit.server";

/**
 * Which of these pairs of stored files are one picture in two sizes, by their pixels, as `pairKey`s
 * for `foldSamePicture`. A file that is gone, or cannot be read or decoded, confirms nothing: both
 * stay, and the run goes on.
 */
export async function confirmedSizes(
  store: MediaStore,
  pairs: readonly (readonly [string, string])[],
): Promise<Set<string>> {
  const prepared = new Map<string, PreparedImage | null>();
  const prepare = async (id: string) => {
    const known = prepared.get(id);
    if (known !== undefined) return known;
    let image: PreparedImage | null = null;
    try {
      const bytes = (await store.get(id, "thumb")) ?? (await store.get(id, "original"));
      const grey = bytes ? await greyImage(bytes) : null;
      image = grey ? prepareImage(grey) : null;
    } catch (e) {
      console.warn(`[media] ${id.slice(0, 12)} could not be compared:`, e);
    }
    prepared.set(id, image);
    return image;
  };
  const confirmed = new Set<string>();
  for (const [a, b] of pairs) {
    const [x, y] = [await prepare(a), await prepare(b)];
    if (x && y && isSizeVariant(cropMatch(x, y))) confirmed.add(pairKey(a, b));
  }
  return confirmed;
}
