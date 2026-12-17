import type { RawDispatch } from "@/entities/dispatch/types";
import type { SupportPost } from "@/entities/drone/alias-support";
import type { OriginEvidence } from "@/entities/drone/origin-audit";
import type { IndependenceContext } from "@/entities/drone/verification-sources";
import { evidencePhotos } from "@/entities/media/types";

/**
 * What the origin count may know in a run that has the archive: the run's independence context,
 * and for each origin claim the post it was read from, as every identity gate reads a post (its
 * outlet, text hash, evidence photos, and whether it carries instruction-like text no analyst
 * cleared). Pure; the sync and the nightly invariants build it from what they have loaded.
 */
export function originEvidence(
  ctx: IndependenceContext | undefined,
  posts: readonly RawDispatch[],
): OriginEvidence {
  const byId = new Map(posts.map((p) => [p.id, p]));
  return {
    ...(ctx ? { ctx } : {}),
    post: (sourceId): SupportPost | undefined => {
      const p = byId.get(sourceId);
      if (!p) return undefined;
      const photos = evidencePhotos(p.media);
      return {
        id: p.id,
        outlet: p.sourceName,
        text: p.text,
        ...(p.contentHash ? { contentHash: p.contentHash } : {}),
        ...(photos.length ? { photos } : {}),
        ...(p.publishedAt ? { publishedAt: p.publishedAt } : {}),
        ...(p.injectionSuspect ? { injectionFlagged: true } : {}),
        ...(p.injectionReview?.verdict === "cleared" ? { injectionCleared: true } : {}),
      };
    },
  };
}
