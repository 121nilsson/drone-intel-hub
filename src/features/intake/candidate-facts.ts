import { phoneticKey } from "@/entities/drone/name-key";
import { isRevivable, type QueuedCandidate } from "@/entities/drone/queue-standing";
import type { Candidate, Drone } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";

/** What a candidate is about, for a reader: the likely system, the passage, who reports it. Pure. */

export interface LikelySystem {
  name: string;
  /** The catalogue entry it matches; absent for a name the catalogue does not have. */
  entry?: { id: string; name: string };
  /** The post gave no name at all. */
  unnamed?: true;
}

export function likelySystem(
  c: Pick<Candidate, "extraction">,
  byId: ReadonlyMap<string, Pick<Drone, "id" | "name">>,
): LikelySystem {
  const { name, matchId, systems = [] } = c.extraction;
  const only = systems.length === 1 ? systems[0] : undefined;
  const entry = byId.get(matchId ?? (name ? "" : (only?.matchId ?? "")));
  const said = name ?? only?.name;
  if (entry) return { name: said ?? entry.name, entry: { id: entry.id, name: entry.name } };
  return said ? { name: said } : { name: "Unnamed system", unnamed: true };
}

const MAX_QUOTE = 280;

const cut = (s: string) =>
  s.length > MAX_QUOTE ? `${s.slice(0, MAX_QUOTE).replace(/\s+\S*$/, "")}…` : s;

/**
 * The first sentence of the post that names the system. Empty when no sentence has the name as it
 * was read, for instance when it was read in an image: then there is no passage to show for it.
 */
export function namingQuote(c: Pick<Candidate, "raw" | "extraction">): string {
  const { name, aliases, systems = [] } = c.extraction;
  const names = [name, ...(aliases ?? []), ...(name ? [] : systems.map((s) => s.name))]
    .filter((n): n is string => !!n?.trim())
    .map((n) => n.trim().toLowerCase());
  const sentences = c.raw.split(/(?<=[.!?…])\s+|\n+/).map((s) => s.trim());
  for (const n of names) {
    const hit = sentences.find((s) => s.toLowerCase().includes(n));
    if (hit) return cut(hit);
  }
  return "";
}

const nameKey = (c: QueuedCandidate): string => {
  const { matchId, name } = c.extraction;
  if (matchId) return `id:${matchId}`;
  const key = phoneticKey((name ?? "").trim());
  return key ? `name:${key}` : "";
};

/**
 * The outlets that report what each pending candidate is about: those of the candidates still in
 * play for the same entry or name. An outlet counts once however often it posted.
 */
export function outletsReporting(all: readonly QueuedCandidate[]): (c: QueuedCandidate) => number {
  const outlets = new Map<string, Set<string>>();
  for (const c of all) {
    if (c.status !== "pending" && !isRevivable(c)) continue;
    const key = nameKey(c);
    if (!key) continue;
    const of = outlets.get(key) ?? new Set<string>();
    of.add(outletKey(c.source));
    outlets.set(key, of);
  }
  return (c) => outlets.get(nameKey(c))?.size ?? 1;
}

const DAY_MS = 86_400_000;
export const RECENT_DAYS = 7;

/** Whole days since it entered the queue. */
export const ageInDays = (c: Pick<Candidate, "createdAt">, now: number): number =>
  Math.max(0, Math.floor((now - Date.parse(c.createdAt)) / DAY_MS));

export const ageText = (days: number): string =>
  days === 0 ? "today" : `${days} ${days === 1 ? "day" : "days"}`;
