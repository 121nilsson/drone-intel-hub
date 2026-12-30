import { catalogNames } from "@/entities/drone/catalog-names";
import { mentionsName } from "@/entities/drone/name-key";
import type { Drone } from "@/entities/drone/types";
import { evidencePassages, fold } from "@/entities/drone/verification-evidence";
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
    const kept = by.get(key);
    if (!kept) by.set(key, r);
    else if (kept.earlier && !r.earlier) {
      // Another reading of the post does not say that it was only earlier.
      const { earlier: _, ...rest } = kept;
      by.set(key, rest);
    }
  }
  return [...by.values()];
}

export const basisOf = (reports: readonly LinkReport[]): LinkBasis =>
  reports.some(both) ? "quoted" : "recorded";

/** Shortest piece of a quote that says where in a post it is from. */
const PIECE = 20;

/**
 * Whether a post holds a quote: whole, as pieces from several places ("... order is worth" and
 * "ly, in 2024, COMLOG won", cut around a sum and joined when it was stored), or not at all.
 */
export function quoteIn(text: string, quote: string): "whole" | "pieces" | "missing" {
  if (evidencePassages(text, quote).length) return "whole";
  const post = fold(text);
  let rest = fold(quote);
  if (!rest || !post) return "missing";
  if (post.includes(rest)) return "whole";
  for (let n = 0; n < 4; n++) {
    let [lo, hi] = [0, rest.length];
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (post.includes(rest.slice(0, mid))) lo = mid;
      else hi = mid - 1;
    }
    if (lo < Math.min(PIECE, rest.length)) return "missing";
    rest = rest.slice(lo).trim();
    if (!rest) return "pieces";
  }
  return "missing";
}
