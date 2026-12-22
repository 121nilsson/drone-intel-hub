import type { Placed } from "./build";
import { foldName } from "./place-name";
import { PLACE_PRECISIONS, type IncidentPlace, type PlaceResult } from "./types";

/**
 * Joins what the day and the place's wording leave apart: one strike that one outlet puts in a
 * village, another in its region and a third nowhere. Only on more than kind and day: the same
 * post, or the same single system.
 */

/** The most exact place first, one without a place last. */
export const precisionRank = (at: PlaceResult): number =>
  at.place ? PLACE_PRECISIONS.indexOf(at.place.precision) : PLACE_PRECISIONS.length;

/** Two spots this close are one wording of a place and another: a dam and its city. */
const NEAR_KM = 25;

function distanceKm(a: IncidentPlace, b: IncidentPlace): number {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(x, (b.lat - a.lat) * rad) * 6371;
}

/** One can be a wider or a nearby wording of the other. Two regions are two places. */
export function compatible(a: IncidentPlace, b: IncidentPlace): boolean {
  if (a.id === b.id) return true;
  if (a.precision === "region") return b.precision !== "region" && a.id === `r:${b.region}`;
  if (b.precision === "region") return b.id === `r:${a.region}`;
  return distanceKm(a, b) <= NEAR_KM;
}

type Group = readonly Placed[];

const placesOf = (g: Group) => g.flatMap((p) => (p.at.place ? [p.at.place] : []));
/** Every place of the one fits every place of the other; an unplaced one fits by itself. */
const placesFit = (groups: readonly Group[]) => {
  const all = groups.flatMap(placesOf);
  return all.every((a, i) => all.slice(i + 1).every((b) => compatible(a, b)));
};

/** The day a group stands for: the day it is dated to, else the day it was first reported. */
function dayOf(g: Group): string | undefined {
  const dated = g.find((p) => p.date);
  if (dated) return dated.date!.length === 10 ? dated.date : undefined;
  return g
    .map((p) => p.day)
    .filter(Boolean)
    .sort()[0];
}

/** Two reports of one post are of one incident: their sentences overlap, or two readers read it. */
function onePost(a: Group, b: Group): boolean {
  for (const p of a)
    for (const q of b)
      for (const r of p.reports)
        for (const s of q.reports) {
          if (!r.postId || r.postId !== s.postId) continue;
          const [x, y] = [foldName(r.quote), foldName(s.quote)];
          if (r.readBy !== s.readBy || x.includes(y) || y.includes(x)) return true;
        }
  return false;
}

export function joinKindred(groups: readonly Group[]): Placed[][] {
  const parent = groups.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : root(parent[i]!));
  const days = groups.map(dayOf);

  // One reader copies the date and the other leaves it out: only two dates tell a post's apart.
  const isDated = (g: Group) => g.some((p) => p.date);
  const sameDay = (i: number, j: number) =>
    days[i] === days[j] || !isDated(groups[i]!) || !isDated(groups[j]!);

  // The same post, in places that fit.
  const byPost = new Map<string, number[]>();
  groups.forEach((g, i) => {
    if (!placesOf(g).length) return;
    for (const id of new Set(g.flatMap((p) => p.reports.map((r) => r.postId ?? ""))))
      if (id) byPost.set(`${g[0]!.kind}|${id}`, [...(byPost.get(`${g[0]!.kind}|${id}`) ?? []), i]);
  });
  for (const list of byPost.values())
    for (const i of list) {
      const fits = list.filter(
        (j) =>
          j !== i &&
          sameDay(i, j) &&
          placesFit([groups[i]!, groups[j]!]) &&
          onePost(groups[i]!, groups[j]!),
      );
      // A region beside two of its towns could be either.
      if (fits.length && placesFit([i, ...fits].map((j) => groups[j]!)))
        for (const j of fits) parent[root(j)] = root(i);
    }

  // One system that is no family, struck or used on one day, and nothing puts it in two places.
  // Not shootdowns: a night downs many of one kind.
  const bySystem = new Map<string, number[]>();
  groups.forEach((g, i) => {
    if (g[0]!.kind !== "strike" || !days[i] || g.some((p) => p.at.unplaced === "launch_site"))
      return;
    for (const id of new Set(g.flatMap((p) => p.single ?? [])))
      bySystem.set(`${days[i]}|${id}`, [...(bySystem.get(`${days[i]}|${id}`) ?? []), i]);
  });
  for (const [key, list] of bySystem) {
    const members = list.map((i) => groups[i]!);
    if (list.length < 2 || !placesFit(members)) continue;
    const countries = new Set(
      members.flatMap((g) => g.flatMap((p) => p.at.place?.country || p.country || [])),
    );
    if (countries.size > 1) continue;
    const id = key.slice(key.indexOf("|") + 1);
    // Used in two strikes nobody places, a weapon proves nothing; the thing that was hit does.
    const isTarget = members.every((g) =>
      g.some((p) => p.systems.some((s) => s.id === id && s.role === "hit")),
    );
    if (!isTarget && !members.some((g) => placesOf(g).length)) continue;
    for (const i of list.slice(1)) parent[root(i)] = root(list[0]!);
  }

  const joined = new Map<number, Placed[]>();
  groups.forEach((g, i) => joined.set(root(i), [...(joined.get(root(i)) ?? []), ...g]));
  return [...joined.values()];
}
