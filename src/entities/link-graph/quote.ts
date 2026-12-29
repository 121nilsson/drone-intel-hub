import { catalogNames } from "@/entities/drone/catalog-names";
import { mentionsName } from "@/entities/drone/name-key";
import type { Drone } from "@/entities/drone/types";
import { ordinaryNames } from "@/entities/drone/verification-ordinary";
import type { LinkBasis, LinkReport } from "./types";

/** Whether a quote names a system, and not a common word spelled the same ("ahead of winter"). */
export type NamesSystem = (quote: string, system: Drone) => boolean;

/** Asks `ordinaryNames` about the one system the link is to: the whole catalogue per quote is slow. */
export function systemNamer(): NamesSystem {
  const alone = new Map<Drone, readonly Drone[]>();
  return (quote, system) => {
    const hits = catalogNames(system).filter((n) => mentionsName(quote, n));
    if (!hits.length) return false;
    const only = alone.get(system) ?? [system];
    alone.set(system, only);
    const { own } = ordinaryNames(quote, only);
    return hits.some((n) => !own.has(n));
  };
}

export const namesAny = (quote: string, names: readonly string[]): boolean =>
  names.some((n) => n.trim().length > 1 && mentionsName(quote, n));

const both = (r: LinkReport) => r.names.from && r.names.to;
const says = (r: LinkReport) =>
  (both(r) ? 4 : 0) + (r.textKind === "quote" ? 2 : 0) + (r.text ? 1 : 0);
const compare = (a: string | undefined, b: string | undefined) => (a ?? "").localeCompare(b ?? "");

/** One report per post, the one that says most; a report that names no post is told by its words. */
export function onePerPost(reports: readonly LinkReport[]): LinkReport[] {
  const by = new Map<string, LinkReport>();
  const sorted = [...reports].sort(
    (a, b) => says(b) - says(a) || compare(a.sourceId, b.sourceId) || compare(a.text, b.text),
  );
  // A record without a post id is of a post already met when its words or its address are.
  const postOf = new Map<string, string>();
  for (const r of sorted)
    if (r.sourceId)
      for (const said of [r.text?.trim(), r.sourceUrl])
        if (said) postOf.set(said, `id:${r.sourceId}`);
  for (const r of sorted) {
    if (!r.sourceId && !r.text) continue;
    const key = r.sourceId
      ? `id:${r.sourceId}`
      : (postOf.get(r.text?.trim() ?? "") ??
        postOf.get(r.sourceUrl ?? "") ??
        (r.sourceUrl ? `url:${r.sourceUrl}` : `text:${r.text}`));
    if (!by.has(key)) by.set(key, r);
  }
  return [...by.values()];
}

export const basisOf = (reports: readonly LinkReport[]): LinkBasis =>
  reports.some(both) ? "quoted" : "recorded";
