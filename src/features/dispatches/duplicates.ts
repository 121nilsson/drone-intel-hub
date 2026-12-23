import type { RawDispatch } from "@/entities/dispatch/types";
import { outletKey } from "@/entities/source/outlet-record";

/** Posts that repeat another one, by the id of the post they repeat. Pure. */
export function duplicatesOf(posts: readonly RawDispatch[]): ReadonlyMap<string, RawDispatch[]> {
  const out = new Map<string, RawDispatch[]>();
  for (const d of posts) {
    if (d.status !== "duplicate" || !d.duplicateOf) continue;
    const of = out.get(d.duplicateOf);
    if (of) of.push(d);
    else out.set(d.duplicateOf, [d]);
  }
  return out;
}

/** The list without the duplicates whose original is in it: those are folded under the original. */
export function foldDuplicates(posts: readonly RawDispatch[]): RawDispatch[] {
  const ids = new Set(posts.map((d) => d.id));
  return posts.filter((d) => d.status !== "duplicate" || !ids.has(d.duplicateOf ?? ""));
}

const keyOf = (name: string) => outletKey(name) || name.toLowerCase();

/** "Also in 4 outlets", or that the same outlet posted it again: that is not another outlet. */
export function alsoInText(original: RawDispatch, copies: readonly RawDispatch[]): string {
  const outlets = new Set(copies.map((d) => keyOf(d.sourceName)));
  outlets.delete(keyOf(original.sourceName));
  if (outlets.size) return `Also in ${outlets.size} ${outlets.size === 1 ? "outlet" : "outlets"}`;
  return `Posted ${copies.length} more ${copies.length === 1 ? "time" : "times"} by the same outlet`;
}
