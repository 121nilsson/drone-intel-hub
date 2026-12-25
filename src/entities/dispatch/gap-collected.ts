import { outletKey } from "@/entities/source/outlet-record";
import type { RawDispatch } from "./types";

/**
 * Posts the gap-collection loop fetched itself (shared/infra/sources/gap-collection.server.ts):
 * the system went looking for a system it lacked a figure for, and an outlet it found that way is
 * a page a search engine ranked, not one it has followed.
 */

/**
 * How the id of a post starts that our own search stored under a site we do not follow (`outletFor`
 * in gap-collection.server.ts). A page on a followed site is filed under that source instead.
 */
export const SEARCHED_SOURCE_PREFIX = "gap-";

/** Whether the system's own search stored this post, as opposed to a monitored source's feed. */
export const gapCollected = (d: Pick<RawDispatch, "collectedBy">): boolean =>
  d.collectedBy?.loop === "gap";

/**
 * The outlets known ONLY through gap collection: they have at least one gap-collected post and no
 * post from any other collection path. An identity gate that counts independent witnesses reads
 * this and does not yet count such an outlet as an established one, so a page written to be found
 * cannot be the second source for an alias or a merge. An outlet that a monitored source also
 * carries is established through that source and is not listed.
 */
export function gapOutletKeys(dispatches: Iterable<RawDispatch>): Set<string> {
  const viaGap = new Set<string>();
  const otherwise = new Set<string>();
  for (const d of dispatches) {
    if (typeof d.sourceName !== "string") continue;
    const key = outletKey(d.sourceName);
    if (!key) continue;
    (gapCollected(d) ? viaGap : otherwise).add(key);
  }
  for (const k of otherwise) viaGap.delete(k);
  return viaGap;
}

/** Second-level labels under which a registrable name has three labels ("bbc.co.uk"). */
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac", "mil"]);

/**
 * The outlet name for a host with no monitored source: its registrable domain, so two pages of one
 * site ("news.example.com", "www.example.com") are one outlet to `outletKey`.
 */
export function outletNameOfHost(host: string): string {
  const labels = host
    .toLowerCase()
    .replace(/^www\./, "")
    .split(".")
    .filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const second = labels[labels.length - 2]!;
  const keep = SECOND_LEVEL.has(second) && labels[labels.length - 1]!.length === 2 ? 3 : 2;
  return labels.slice(-keep).join(".");
}
