import { componentKey } from "@/entities/drone/component-key";
import { inCatalogueScope } from "@/entities/drone/headline-count";
import { isAirframeFeature, isNamedPart, systemNameKeys } from "@/entities/drone/named-part";
import { readingsOf } from "@/entities/drone/observation-sources";
import type { Drone, SupplyComponent } from "@/entities/drone/types";
import { familyOf } from "@/entities/link-graph/part-families";
import type { ListContext } from "./most-reported";
import { besideLevel } from "./read";
import type { RadarPost } from "./record";
import { dayOf, levelOf, type Level } from "./reports";
import { DAY_MS, WEEK_MS, utcDay, weeksEnd } from "./weeks";

/**
 * A part that was on two systems at most and within four weeks is read on more, or on one of another
 * country. A part is known by its name: its family (part-families.ts), or its maker, model or
 * designation. "Antenna" is on everything and is never one.
 *
 * A reading stands on the day its post was collected. One without a post, or with a post older than the
 * window, was there before. Pure.
 */

/** The parts of a system have been kept with their post since this day. */
export const PARTS_SINCE = "2026-12-25";
/** Four weeks to look at, and as many before them, or every part would seem to be new. */
export const PART_DAYS = 56;
export const SPREAD_WEEKS = 4;
export const MAX_BEFORE = 2;
export const MIN_MORE = 2;
export const MIN_OUTLETS_SPREAD = 3;
export const MAX_SPREADING = 15;

export interface PartDays {
  since: string;
  days: number;
  needDays: number;
  /** The day there will be enough of them. */
  ready: string;
}

export function partDays(now: number): PartDays {
  const since = Date.parse(PARTS_SINCE);
  return {
    since: PARTS_SINCE,
    days: Math.max(0, Math.floor((now - since) / DAY_MS)),
    needDays: PART_DAYS,
    ready: utcDay(since + PART_DAYS * DAY_MS),
  };
}

export interface CarrierRef {
  id: string;
  name: string;
  /** ISO2, or "??". */
  origin: string;
}

export interface SpreadingRow {
  key: string;
  label: string;
  before: CarrierRef[];
  added: CarrierRef[];
  /** Countries of the systems added that none of the ones before is from. */
  countries: string[];
  /** The posts that put it on the systems added, those followed live. */
  level: Level;
  firstDay: string;
  lastDay: string;
}

export interface Spreading {
  /** The first and the last day of the four weeks. */
  from: string;
  to: string;
  rows: SpreadingRow[];
  over: number;
  /** Parts on as many more systems that too few separate outlets tell of. */
  few: number;
}

interface Part {
  label: string;
  before: Map<string, Drone>;
  added: Map<string, { d: Drone; posts: RadarPost[] }>;
}

/** Systems read in one step. */
const STEP_SYSTEMS = 200;

const known = (origin: string) => !!origin && origin !== "??";
const refOf = ({ id, name, origin }: Drone): CarrierRef => ({ id, name, origin: origin || "??" });

/** Undefined until the days are there: then the page says how far they have come. */
export function* spreading(
  ctx: ListContext,
  posts: readonly RadarPost[],
): Generator<void, Spreading | undefined> {
  const { days, needDays } = partDays(ctx.now);
  if (days < needDays) return undefined;
  const end = weeksEnd(ctx.now);
  const from = end - SPREAD_WEEKS * WEEK_MS;
  const byId = new Map(posts.map((p) => [p.postId, p]));
  const systemKeys = systemNameKeys(ctx.view);
  yield;
  const parts = new Map<string, Part>();
  for (const [i, d] of ctx.view.entries()) {
    if (i % STEP_SYSTEMS === STEP_SYSTEMS - 1) yield;
    for (const row of d.components ?? []) {
      const name = nameOf(row, systemKeys);
      if (!name) continue;
      const part = parts.get(name.key) ?? { ...name, before: new Map(), added: new Map() };
      parts.set(name.key, part);
      for (const reading of readingsOf(row)) {
        const post = byId.get(reading.sourceId ?? "");
        const at = post ? Date.parse(post.collectedAt) : -Infinity;
        // Newer than the week: it counts when its week does.
        if (at >= end) continue;
        if (!post || at < from) {
          part.before.set(d.id, d);
          continue;
        }
        const held = part.added.get(d.id) ?? { d, posts: [] };
        held.posts.push(post);
        part.added.set(d.id, held);
      }
    }
  }
  yield;
  const rows: SpreadingRow[] = [];
  let few = 0;
  for (const [key, { label, before, added }] of parts) {
    if (before.size > MAX_BEFORE) continue;
    const more = [...added.values()].filter(({ d }) => !before.has(d.id) && inCatalogueScope(d));
    const origins = new Set([...before.values()].map((d) => d.origin).filter(known));
    const countries = origins.size
      ? [...new Set(more.map(({ d }) => d.origin))].filter((o) => known(o) && !origins.has(o))
      : [];
    if (more.length < MIN_MORE && !countries.length) continue;
    const told = [
      ...new Map(more.flatMap((m) => m.posts).map((p) => [p.postId, p])).values(),
    ].filter((p) => !besideLevel(p));
    const level = levelOf(told, ctx);
    if (level.sources < MIN_OUTLETS_SPREAD) {
      few++;
      continue;
    }
    const when = told.map(dayOf).sort();
    rows.push({
      key,
      label,
      before: [...before.values()].map(refOf),
      added: more.map(({ d }) => refOf(d)),
      countries,
      level,
      firstDay: when[0]!,
      lastDay: when.at(-1)!,
    });
  }
  rows.sort(
    (a, b) =>
      b.added.length - a.added.length ||
      b.level.sources - a.level.sources ||
      a.label.localeCompare(b.label),
  );
  return {
    from: utcDay(from),
    to: utcDay(end - DAY_MS),
    rows: rows.slice(0, MAX_SPREADING),
    over: rows.length,
    few,
  };
}

/** What a part goes by; undefined for one that only says what sort of thing it is. */
function nameOf(
  part: SupplyComponent,
  systemKeys: ReadonlySet<string>,
): { key: string; label: string } | undefined {
  if (isAirframeFeature(part)) return undefined;
  const family = familyOf(part, systemKeys);
  if (family) return { key: `family|${family.key}`, label: family.label };
  if (!isNamedPart(part, systemKeys)) return undefined;
  return {
    key: `part|${componentKey(part)}`,
    label: part.model?.trim() ? `${part.part} (${part.model.trim()})` : part.part,
  };
}
