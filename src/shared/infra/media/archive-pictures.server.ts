import type { PicturePost } from "@/entities/media/gallery";
import { surelySamePhoto } from "@/entities/media/phash";
import type { DispatchMedia, MediaAsset } from "@/entities/media/types";
import type { MediaRepo } from "@/shared/contracts/media-store";

const CHUNK = 500;

/**
 * The posts of the whole archive that carry a stored picture, with the records of those pictures.
 * An item takes the hash its picture's record holds when it has none of its own: a picture hashed
 * after it was stored has it there first.
 */
export async function archivePictures(
  media: MediaRepo,
  droneIds?: readonly string[],
): Promise<{ posts: PicturePost[]; records: Map<string, MediaAsset> }> {
  const posts = await media.postsWithPictures(droneIds);
  const ids = [...new Set(posts.flatMap((p) => (p.media ?? []).flatMap((m) => m.asset ?? [])))];
  const records = new Map<string, MediaAsset>();
  for (let i = 0; i < ids.length; i += CHUNK)
    for (const a of await media.getMany(ids.slice(i, i + CHUNK))) records.set(a.id, a);
  const hashed = (m: DispatchMedia): DispatchMedia => {
    const phash = m.asset && !m.phash ? records.get(m.asset)?.phash : undefined;
    return phash ? { ...m, phash } : m;
  };
  return { posts: posts.map((p) => ({ ...p, media: (p.media ?? []).map(hashed) })), records };
}

/** Whether an analyst removed this picture: the asset, or by its hash the same photo in other bytes. */
export async function removedByAnalyst(
  media: MediaRepo,
  records: ReadonlyMap<string, MediaAsset>,
): Promise<(m: DispatchMedia) => boolean> {
  const hashes = await media.removedPhotos();
  return (m) =>
    !!m.asset &&
    (records.get(m.asset)?.removed?.by === "analyst" ||
      hashes.some((h) => surelySamePhoto(h, m.phash)));
}
