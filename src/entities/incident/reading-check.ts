import { postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import { resolveEventDate } from "@/entities/drone/reported-events";
import type { Gazetteer } from "./gazetteer";
import { placeOf } from "./place-lookup";
import { MAX_INCIDENTS_PER_POST } from "./reading";
import type { ReadIncident } from "./types";

/**
 * What cannot be right in a stored reading, by the calendar and the register alone. A reading with
 * a fault is withdrawn as a whole: the model that got one part wrong is not trusted for the rest.
 */

const DAY_MS = 86_400_000;

export function readingFault(
  post: Pick<RawDispatch, "publishedAt" | "createdAt">,
  items: readonly ReadIncident[],
  gaz: Gazetteer,
): string | undefined {
  if (items.length > MAX_INCIDENTS_PER_POST)
    return `${items.length} incidents from one post, more than ${MAX_INCIDENTS_PER_POST}`;
  const posted = Date.parse(postedAt(post).slice(0, 10));
  for (const i of items) {
    const date = resolveEventDate(i.dateLabel, post.publishedAt);
    // A day of slack: a post late in the evening is dated tomorrow further east.
    if (date && Date.parse(date) > posted + DAY_MS) return `dated ${date}, after the post itself`;
    // A longer wording can meet the register on a common word: "southeast of the Sulina Canal".
    // Elsewhere the register holds only the larger towns, so a missing one proves nothing.
    if (!i.place || (i.country !== "UA" && i.country !== "RU") || i.place.split(/\s+/).length > 2)
      continue;
    if (placeOf(i.place, i.country, gaz).unplaced !== "unknown") continue;
    const elsewhere = placeOf(i.place, undefined, gaz).place;
    if (elsewhere?.country && elsewhere.country !== i.country)
      return `"${i.place}" is in ${elsewhere.country} by the register and the reading says ${i.country}`;
  }
  return undefined;
}
