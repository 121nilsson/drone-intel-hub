import { catalogNames } from "@/entities/drone/catalog-names";
import { phoneticKey, phoneticText } from "@/entities/drone/name-key";
import type { Drone } from "@/entities/drone/types";

/** The entry a new name is closest to, because a new name is often a known one spelled anew. */

export interface NearName {
  id: string;
  name: string;
  /** spelling: a letter or two apart. part_of: one name holds the other ("Geran-2 Jet"). */
  how: "spelling" | "part_of";
}

/** Shorter keys are a letter apart from too many names ("ALPV", "ALPAY"), or in too many. */
const MIN_KEY = 5;
const MIN_PART = 4;
/** From this length two letters may differ, else one. */
const LONG_KEY = 8;

const digits = (s: string) => s.replace(/\D/g, "");

/** Letters to insert, drop or replace to get from one to the other; `most + 1` for any more. */
function lettersApart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return Math.min(row[b.length]!, most + 1);
}

/** The number is what tells two models of one family apart: "Geran-2" and "Geran-3" are two. */
function spelledAlike(a: string, b: string): number | undefined {
  if (a === b) return 0;
  const shorter = Math.min(a.length, b.length);
  if (shorter < MIN_KEY || digits(a) !== digits(b)) return undefined;
  const most = shorter >= LONG_KEY ? 2 : 1;
  const apart = lettersApart(a, b, most);
  return apart <= most ? apart : undefined;
}

/** Whole words, so "Orlan" is no part of "Orlando". */
const holds = (text: string, part: string) => ` ${text} `.includes(` ${part} `);

export function nearestName(
  names: readonly string[],
  others: readonly Pick<Drone, "id" | "name" | "cyrillic" | "aliases">[],
): NearName | undefined {
  let best: { near: NearName; rank: number } | undefined;
  const own = names.map((n) => ({ key: phoneticKey(n), text: phoneticText(n) }));
  for (const d of others)
    for (const known of catalogNames(d as Drone)) {
      const key = phoneticKey(known);
      const text = phoneticText(known);
      for (const n of own) {
        const apart = spelledAlike(n.key, key);
        const part =
          Math.min(n.key.length, key.length) >= MIN_PART &&
          n.text !== text &&
          (holds(n.text, text) || holds(text, n.text));
        // A longer shared part is the closer name; any spelling comes before any part.
        const rank = apart !== undefined ? apart : part ? 100 - Math.min(text.length, 50) : NaN;
        if (Number.isNaN(rank) || (best && best.rank <= rank)) continue;
        best = {
          near: { id: d.id, name: d.name, how: apart !== undefined ? "spelling" : "part_of" },
          rank,
        };
      }
    }
  return best?.near;
}
