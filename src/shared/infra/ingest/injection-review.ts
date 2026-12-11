import { reflagClaims } from "@/entities/dispatch/injection-scan";
import type { DispatchRepository, DroneRepository } from "@/shared/contracts/repository";

/**
 * An analyst's answer that a flagged post is ordinary reporting. The verdict is final: the post is
 * never flagged again (injectionStamp), and its claims lose the lineage flag, so the second
 * reader's vote and the independence rule treat them as any other post's at the next stamping.
 * Returns the number of entries whose claims changed.
 */
export function clearInjectionFlag(
  repos: { dispatches: DispatchRepository; drones: DroneRepository },
  id: string,
  at = new Date().toISOString(),
): number {
  repos.dispatches.update(id, { injectionReview: { verdict: "cleared", at } });
  let touched = 0;
  for (const drone of repos.drones.list()) {
    const next = reflagClaims(drone, id, false);
    if (next === drone) continue;
    repos.drones.upsert(next, (fresh) => reflagClaims(fresh, id, false));
    touched++;
  }
  return touched;
}
