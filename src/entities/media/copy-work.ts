import { postTime } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import { isEvidence } from "./types";

/**
 * Which stored pictures media:copies compares: those that meet on one system's page, because that
 * is where a second crop is a second tile. Comparing every picture with every other would be
 * millions of pairs for tiles nobody sees side by side. Pure.
 */

/** A pair's key and order: the smaller id first, as the table keeps it. */
export const orderedPair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);
export const pairKey = (a: string, b: string) => orderedPair(a, b).join(" ");

/** One picture and the others it meets on a page, each pair listed once, under its newer picture. */
export interface CopyWork {
  asset: string;
  others: string[];
}

/**
 * @param pageOf the entry an id answers to, so entries merged into one share a page
 * @returns newest picture first, so the pages people open today are right first
 */
export function copyWork(
  dispatches: readonly RawDispatch[],
  pageOf: (droneId: string) => string,
): CopyWork[] {
  const pages = new Map<string, Set<string>>();
  const newest = new Map<string, number>();
  for (const d of dispatches) {
    if (!d.droneIds?.length || !d.media?.length) continue;
    const at = postTime(d);
    const assets = d.media.filter(isEvidence).map((m) => m.asset!);
    for (const a of assets) newest.set(a, Math.max(newest.get(a) ?? 0, at || 0));
    for (const page of new Set(d.droneIds.map(pageOf))) {
      const on = pages.get(page) ?? new Set();
      for (const a of assets) on.add(a);
      pages.set(page, on);
    }
  }
  const order = [...newest.keys()].sort(
    (a, b) => newest.get(b)! - newest.get(a)! || (a < b ? -1 : 1),
  );
  const rank = new Map(order.map((a, i) => [a, i]));
  const others = new Map<string, Set<string>>();
  for (const on of pages.values()) {
    const list = [...on].sort((a, b) => rank.get(a)! - rank.get(b)!);
    list.forEach((a, i) => {
      const mine = others.get(a) ?? new Set();
      for (const b of list.slice(i + 1)) mine.add(b);
      others.set(a, mine);
    });
  }
  return order.flatMap((asset) => {
    const list = [...(others.get(asset) ?? [])];
    return list.length ? [{ asset, others: list }] : [];
  });
}
