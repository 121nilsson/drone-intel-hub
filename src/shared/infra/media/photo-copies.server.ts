import { isPhotograph } from "@/entities/media/people-filter";
import { surelySamePhoto } from "@/entities/media/phash";
import type { MediaAsset } from "@/entities/media/types";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The other stored pictures that are surely this photograph in another size. None for a picture no
 * model has said is a photograph, and never one read as a card, a map or the like.
 */
export async function copiesOf(asset: MediaAsset): Promise<string[]> {
  if (!asset.phash || !isPhotograph(asset)) return [];
  const { peopleFilter, media } = serverServices();
  const alike = (await peopleFilter.records())
    .filter((r) => r.id !== asset.id && !r.removed && surelySamePhoto(r.phash, asset.phash))
    .map((r) => r.id);
  if (!alike.length) return [];
  return (await media.getMany(alike)).filter((a) => !a.reading || isPhotograph(a)).map((a) => a.id);
}
