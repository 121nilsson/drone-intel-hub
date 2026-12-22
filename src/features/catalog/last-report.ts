import { postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";

/**
 * When the newest report naming each system was published, as UTC ISO: what "recent" means to an
 * analyst. updatedAt moves on every re-analysis, so after a bulk pass every row showed the same day.
 */
export function lastReports(dispatches: readonly RawDispatch[]): ReadonlyMap<string, string> {
  const last = new Map<string, string>();
  for (const d of dispatches) {
    if (!d.droneIds?.length) continue;
    const at = postedAt(d);
    for (const id of d.droneIds) if (at > (last.get(id) ?? "")) last.set(id, at);
  }
  return last;
}
