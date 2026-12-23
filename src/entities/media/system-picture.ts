import { postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import { isEvidence, type DispatchMedia } from "./types";

/**
 * The newest picture of one system, out of the posts that name it and no other system: a post about
 * several does not say which of them its picture shows. An entry's merged ids are all the system.
 */
export function systemPicture(
  dispatches: readonly RawDispatch[],
  d: Pick<Drone, "id" | "viewOf">,
): { media: DispatchMedia; sourceName: string } | undefined {
  const own = new Set([d.id, ...(d.viewOf ?? [])]);
  let best: { media: DispatchMedia; sourceName: string; at: string } | undefined;
  for (const p of dispatches) {
    if (!p.droneIds?.length || !p.droneIds.every((id) => own.has(id))) continue;
    const media = p.media?.find(isEvidence);
    const at = media && postedAt(p);
    if (media && at && at > (best?.at ?? "")) best = { media, sourceName: p.sourceName, at };
  }
  return best;
}
