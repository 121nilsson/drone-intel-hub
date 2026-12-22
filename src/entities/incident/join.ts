import type { Placed } from "./build";
import { foldName } from "./place-name";
import { statesAnotherDay } from "./stated-day";
import {
  PLACE_PRECISIONS,
  type IncidentPlace,
  type IncidentReport,
  type PlaceResult,
} from "./types";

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
/** Every place of the one fits every place of the other; one that names none fits any. */
const placesFit = (groups: readonly Group[]) => {
  const all = groups.flatMap(placesOf);
  return all.every((a, i) => all.slice(i + 1).every((b) => compatible(a, b)));
};

/** "Inside Russia", "on Russian territory": the country and no place in it. */
const COUNTRY_WORDS =
  /(?<!\p{L})(?:deep|inside|within|in|on|the|and|of|occupied|temporarily|territor(?:y|ies)|areas?|russian?|ukrain(?:e|ian)|на|в|у|территори\p{L}*|територ\p{L}*|росс\p{L}*|росі\p{L}*|рф|украин\p{L}*|україн\p{L}*|(?:тимчасово|временно)?\s*окуп\p{L}*|оккуп\p{L}*)(?!\p{L})/giu;
/** A place nobody can draw is still a place: it does not fit a town it does not name. */
const namesNoPlace = (p: Placed): boolean =>
  p.at.unplaced === "no_place" ||
  p.at.unplaced === "country_only" ||
  !(p.placeText ?? "").replace(COUNTRY_WORDS, "").match(/\p{L}/u);

/**
 * The day a group stands for: the day it is dated to, else the day it was first reported. None when
 * its wording says it was some other day ("last week").
 */
function dayOf(g: Group): string | undefined {
  const dated = g.find((p) => p.date);
  if (dated) return dated.date!.length === 10 ? dated.date : undefined;
  if (g.some((p) => statesAnotherDay(p.dateLabel))) return undefined;
  return g
    .map((p) => p.day)
    .filter(Boolean)
    .sort()[0];
}

/** Sentences of one post overlap. */
function sameSentence(a: Group, b: Group): boolean {
  for (const r of a.flatMap((p) => p.reports))
    for (const s of b.flatMap((p) => p.reports)) {
      if (!r.postId || r.postId !== s.postId) continue;
      const [x, y] = [foldName(r.quote), foldName(s.quote)];
      if (x.includes(y) || y.includes(x)) return true;
    }
  return false;
}

const readBy = (who: IncidentReport["readBy"]) => (g: Group, postId: string) =>
  g.some((p) => p.reports.some((r) => r.postId === postId && r.readBy === who));
const byReader = readBy("incident_reader");
const byExtraction = readBy("extraction");

export function joinKindred(groups: readonly Group[]): Placed[][] {
  const parent = groups.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : root(parent[i]!));
  const days = groups.map(dayOf);
  /**
   * Joins pairs that may be one incident. A pair is left apart when either of the two could as well
   * be another's (a region beside two of its towns), or when what has been joined to them already
   * does not fit.
   */
  const join = (pairs: ReadonlyMap<number, ReadonlySet<number>>) => {
    const clear = (i: number) =>
      placesFit([groups[i]!, ...[...pairs.get(i)!].map((j) => groups[j]!)]);
    const joinedTo = (i: number) => groups.filter((_, j) => root(j) === root(i));
    for (const [i, others] of pairs)
      for (const j of others)
        if (
          i < j &&
          root(i) !== root(j) &&
          clear(i) &&
          clear(j) &&
          placesFit([...joinedTo(i), ...joinedTo(j)])
        )
          parent[root(j)] = root(i);
  };
  const pairs = new Map<number, Set<number>>();
  const pair = (i: number, j: number) => {
    for (const [a, b] of [
      [i, j],
      [j, i],
    ] as const)
      pairs.set(a, (pairs.get(a) ?? new Set()).add(b));
  };

  // One reader copies the date and the other leaves it out: only two dates tell a post's apart.
  const undated = (g: Group) => !g.some((p) => p.date || statesAnotherDay(p.dateLabel));
  const sameDay = (i: number, j: number) =>
    (days[i] && days[i] === days[j]) || undated(groups[i]!) || undated(groups[j]!);

  // The same post, in places that fit.
  const byPost = new Map<string, number[]>();
  groups.forEach((g, i) => {
    if (!placesOf(g).length && !g.every(namesNoPlace)) return;
    for (const id of new Set(g.flatMap((p) => p.reports.map((r) => r.postId ?? ""))))
      if (id) byPost.set(`${g[0]!.kind}|${id}`, [...(byPost.get(`${g[0]!.kind}|${id}`) ?? []), i]);
  });
  for (const [key, list] of byPost) {
    const postId = key.slice(key.indexOf("|") + 1);
    // Each found one of the kind there, and not yet the same: it is one incident.
    const placedHere = list.filter((i) => placesOf(groups[i]!).length);
    const readHere = placedHere.filter((i) => byReader(groups[i]!, postId));
    const oneEach =
      placedHere.length === 2 &&
      readHere.length === 1 &&
      !byExtraction(groups[readHere[0]!]!, postId);
    for (const [n, i] of list.entries())
      for (const j of list.slice(n + 1)) {
        const [a, b] = [groups[i]!, groups[j]!];
        if (
          sameDay(i, j) &&
          placesFit([a, b]) &&
          // Without a place only the sentence tells (build.ts joins such a one to a placed one).
          ((oneEach && placedHere.includes(i) && placedHere.includes(j)) || sameSentence(a, b))
        )
          pair(i, j);
      }
  }
  join(pairs);
  pairs.clear();

  // One system that is no family, struck or used on one day, and nothing puts it in two places.
  // Not shootdowns: a night downs many of one kind.
  const bySystem = new Map<string, number[]>();
  groups.forEach((g, i) => {
    if (g[0]!.kind !== "strike" || !days[i]) return;
    if (!placesOf(g).length && !g.every(namesNoPlace)) return;
    for (const id of new Set(g.flatMap((p) => p.single ?? [])))
      bySystem.set(`${days[i]}|${id}`, [...(bySystem.get(`${days[i]}|${id}`) ?? []), i]);
  });
  for (const [key, list] of bySystem) {
    const members = list.map((i) => groups[i]!);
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
    for (const [n, i] of list.entries()) for (const j of list.slice(n + 1)) pair(i, j);
  }
  join(pairs);

  const joined = new Map<number, Placed[]>();
  groups.forEach((g, i) => joined.set(root(i), [...(joined.get(root(i)) ?? []), ...g]));
  return [...joined.values()];
}
