import { postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import { evidenceOf, type EvidenceLevel } from "@/entities/drone/evidence";
import { SCOPE_LABEL } from "@/entities/drone/scope-class";
import { organizationKey, type Drone } from "@/entities/drone/types";
import { isEvidence, type DispatchMedia } from "@/entities/media/types";
import { byFrequency } from "@/shared/ui/facets";

/** Under a system's name: who makes it and what it is, as far as the entry says. */
export const systemLine = (d: Pick<Drone, "manufacturer" | "domain" | "scope">): string =>
  [d.manufacturer || "Maker not known", d.domain, d.scope && SCOPE_LABEL[d.scope]]
    .filter(Boolean)
    .join(" · ");

/** The makers to filter on, most systems first, each under the name most entries spell it with. */
export function makerChoices(drones: readonly Pick<Drone, "manufacturer">[]) {
  const names = new Map<string, string[]>();
  for (const { manufacturer } of drones) {
    if (!manufacturer) continue;
    const key = organizationKey(manufacturer);
    names.set(key, [...(names.get(key) ?? []), manufacturer]);
  }
  const label = new Map([...names].map(([key, all]) => [key, byFrequency(all)[0]!]));
  const keys = [...names].sort((a, b) => b[1].length - a[1].length).map(([key]) => key);
  return { keys, label };
}

/** How many of the systems stand at each evidence level. */
export function evidenceCounts(drones: readonly Drone[]): Record<EvidenceLevel, number> {
  const n = { confirmed: 0, unconfirmed: 0, none: 0 };
  for (const d of drones) n[evidenceOf(d).level]++;
  return n;
}

/**
 * The posts that name a system, each filed under the entry the list shows: a post filed under an
 * entry that was merged since still speaks of the system it was merged into.
 */
export function filedPosts(
  dispatches: readonly RawDispatch[],
  drones: readonly Pick<Drone, "id" | "viewOf">[],
): RawDispatch[] {
  const shown = new Map(drones.flatMap((d) => (d.viewOf ?? []).map((id) => [id, d.id] as const)));
  return dispatches.flatMap((d) =>
    d.droneIds?.length
      ? [{ ...d, droneIds: [...new Set(d.droneIds.map((id) => shown.get(id) ?? id))] }]
      : [],
  );
}

export interface CardImage {
  media: DispatchMedia;
  sourceName: string;
}

/**
 * The newest picture for each system out of the posts that name that system and no other: a post
 * about several systems does not say which of them its picture shows.
 */
export function cardImages(dispatches: readonly RawDispatch[]): ReadonlyMap<string, CardImage> {
  const best = new Map<string, CardImage & { at: string }>();
  for (const d of dispatches) {
    const id = d.droneIds?.length === 1 ? d.droneIds[0] : undefined;
    const media = id && d.media?.find(isEvidence);
    if (!id || !media) continue;
    const at = postedAt(d);
    if (at > (best.get(id)?.at ?? "")) best.set(id, { media, sourceName: d.sourceName, at });
  }
  return best;
}
