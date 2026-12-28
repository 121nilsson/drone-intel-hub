import { postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import { evidenceOf, type EvidenceLevel } from "@/entities/drone/evidence";
import { SCOPE_LABEL } from "@/entities/drone/scope-class";
import { organizationKey, type Drone } from "@/entities/drone/types";
import { countryName, isKnownCountry } from "@/entities/normalization/country";
import { byFrequency } from "@/shared/ui/facets";

/** Under a system's name: who makes it and what it is, as far as the entry says. */
export const systemLine = (d: Pick<Drone, "manufacturer" | "domain" | "scope">): string =>
  [d.manufacturer || "Maker not known", d.domain, d.scope && SCOPE_LABEL[d.scope]]
    .filter(Boolean)
    .join(" · ");

/** The same on a card, led by where it is from. A maker recorded as its country is said once. */
export function cardLine(d: Pick<Drone, "origin" | "manufacturer" | "domain" | "scope">): string {
  const origin = isKnownCountry(d.origin) ? countryName(d.origin) : "Origin not known";
  return [...new Set([origin, ...systemLine(d).split(" · ")])].join(" · ");
}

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
