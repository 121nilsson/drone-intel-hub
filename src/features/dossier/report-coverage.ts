import { postTime, postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";

/** When the newest of these posts about the system, or an entry merged into it, was published. */
export function latestReport(
  drone: Pick<Drone, "id" | "viewOf">,
  posts: readonly RawDispatch[],
): string {
  const ids = new Set([drone.id, ...(drone.viewOf ?? [])]);
  let newest: RawDispatch | undefined;
  for (const post of posts)
    if (post.droneIds?.some((id) => ids.has(id)) && (!newest || postTime(post) > postTime(newest)))
      newest = post;
  return newest ? postedAt(newest) : "";
}
