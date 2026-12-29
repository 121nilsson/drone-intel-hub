import { statesBandsAnew } from "@/entities/normalization/frequency-text";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import type { RawDispatch } from "@/entities/dispatch/types";
import { bandsReadBefore, isStale, requeueForBands } from "@/shared/infra/ingest/requeue";

/** Every spelling of a unit the frequency reader knows. */
const UNITS = ["kHz", "MHz", "GHz", "hertz", "кГц", "МГц", "ГГц", "герц"];
/** Posts read per unit. The archive held 44 posts with a frequency on 2026-12-29. */
const POSTS_PER_UNIT = 500;

/** Set when a search found nothing left to hand back: the reader does not change while this runs. */
let settled = false;
export const resetBandsReread = () => void (settled = false);

/**
 * Hands back up to `limit` posts whose frequencies an earlier reader misread, and returns how many.
 * They are looked up in the whole archive: the sync's own window holds the newest 3,000 posts, and
 * 36 of those 44 were older. A post an older pipeline version read waits while the re-read of the
 * archive is held (`mayRereadStale`, evaluation/reread-hold.ts), as it does in the stale sweep.
 */
export async function rereadBands(
  dispatches: DispatchRepository,
  verification: Pick<VerificationRepo, "postsMentioning">,
  mayRereadStale: (posts: readonly RawDispatch[]) => Promise<boolean>,
  limit: number,
): Promise<number> {
  if (settled || limit <= 0) return 0;
  const found = new Set<string>();
  for (const unit of UNITS)
    for (const post of await verification.postsMentioning(unit, POSTS_PER_UNIT))
      if (statesBandsAnew(post.text)) found.add(post.id);
  await dispatches.preload?.([...found]);
  const misread = dispatches.list().filter(bandsReadBefore);
  if (!misread.length) settled = true;
  const stale = misread.filter(isStale);
  const clear = !stale.length || (await mayRereadStale(stale));
  return requeueForBands(dispatches, clear ? misread : misread.filter((d) => !isStale(d)), limit);
}
