import {
  KEY_FIGURES,
  missingFigureTargets,
  restingTarget,
  type EntryReports,
  type GapTarget,
  type GapYieldRow,
} from "@/entities/drone/collection-gaps";
import { HEADLINE_MEASURES } from "@/entities/drone/headline-count";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone } from "@/entities/drone/types";
import { claimReason } from "@/entities/drone/unconfirmed-reason";
import { MIN_SOURCES, type ListContext } from "./most-reported";
import { levelOf, type Level } from "./reports";

/**
 * Systems reported in the week that no confirmed figure says anything about, from the gap search's
 * own list and memory: what it already looks for, and what looking has given. The week's attention
 * orders that search among targets that are alike to it (`missingFigureTargets`), and the list says
 * which of its rows come earlier for it.
 */

export const MAX_GAPS = 15;

/** What the gap search has done for missing figures. */
export interface FigureSearches {
  /** Its own memory (`gapMemory`), per target key: what it leaves alone for now. */
  memory: ReadonlyMap<string, { lastAt: number; barren: number }>;
  /** Each search, and what came of it. */
  made: readonly Pick<GapYieldRow, "droneId" | "at" | "kept" | "outcome">[];
  /** Posts and outlets per entry in the last 60 days, as the search ranks its targets by. */
  reports: ReadonlyMap<string, EntryReports>;
}

/** What the searches for one system gave, each counted once. */
export interface SearchTally {
  /** No page it could use. */
  noPage: number;
  /** A page that gave no figure. */
  noFigure: number;
  /** A page that is not read or judged yet. */
  unread: number;
  /** A figure, which is not confirmed or the system would not be here. */
  gave: number;
  /** Taken back, whatever they gave. */
  takenBack: number;
}

export interface GapRow {
  id: string;
  name: string;
  level: Level;
  /**
   * one_short: it has a figure that only another report can confirm, searched for or not. searched and
   * not_searched: it has none, and the search has come to it or not.
   */
  state: "one_short" | "searched" | "not_searched";
  /** The figure looked for next, as `KEY_FIGURES` names it. */
  figure: string;
  searches: SearchTally;
  /** The day of the last search. */
  searchedOn?: string;
  /**
   * Its place among the systems the search could take that night, with the week's attention and
   * without it. Absent for one that rests after a search.
   */
  place?: { with: number; without: number };
}

export interface Gaps {
  rows: GapRow[];
  /** Systems over the bar without a confirmed figure, shown or not. */
  over: number;
  /**
   * Every system the search has as a target that an outlet named this week, with the separate outlets:
   * what the search reads. Most first.
   */
  attention: { id: string; sources: number }[];
}

/** Why a claim is unconfirmed, where neither the second reader nor its vote can settle it. */
const NEEDS_A_REPORT: ReadonlySet<string> = new Set(["known_outlet", "vote_closed", "new_report"]);

const oneShort = (d: Pick<Drone, "specs">): boolean =>
  d.specs.some(
    (s) =>
      HEADLINE_MEASURES.has(attributeSemantic(s)) &&
      s.claims.some((c) => NEEDS_A_REPORT.has(claimReason(c)?.waitsFor ?? "")),
  );

function tally(made: FigureSearches["made"]): SearchTally {
  const t: SearchTally = { noPage: 0, noFigure: 0, unread: 0, gave: 0, takenBack: 0 };
  for (const s of made)
    if (s.outcome === "taken_back") t.takenBack++;
    else if (!s.kept) t.noPage++;
    else if (s.outcome === "not_filled") t.noFigure++;
    else if (s.outcome === "filled") t.gave++;
    else t.unread++;
  return t;
}

export function gapsOfTheWeek(ctx: ListContext, { memory, made, reports }: FigureSearches): Gaps {
  const week = ctx.reports
    .systems(0)
    .map((id) => [id, levelOf(ctx.reports.of(id, 0).counted, ctx)] as const);
  const named = new Map(week.map(([id, level]) => [id, level.sources]));
  // At two sources the list had 53 systems in the week of 22 December 2026, at three 20.
  const levels = new Map(week.filter(([, level]) => level.sources >= MIN_SOURCES));
  /** The search's own queue: what it may take now, in its order. */
  const queue = (attention?: ReadonlyMap<string, number>) =>
    missingFigureTargets(ctx.view, reports, memory, ctx.now, attention).filter(
      (t) => !restingTarget(memory, t.key, ctx.now),
    );
  const places = (of: readonly GapTarget[]) => new Map(of.map((t, i) => [t.droneId, i + 1]));
  const placed = places(queue(named));
  const unplaced = places(queue());
  // Without its memory the search's list keeps the systems that rest after searches in vain.
  const all = missingFigureTargets(ctx.view, levels, new Map(), ctx.now);
  const next = new Map(
    missingFigureTargets(ctx.view, levels, memory, ctx.now).map((t) => [t.droneId, t]),
  );
  const byId = new Map(ctx.view.map((d) => [d.id, d]));
  const rows = all.flatMap((target): GapRow[] => {
    const d = target.droneId ? byId.get(target.droneId) : undefined;
    const level = d && levels.get(d.id);
    if (!d || !level) return [];
    const searches = made.filter((s) => s.droneId === d.id);
    const last = searches
      .map((s) => s.at)
      .sort()
      .at(-1);
    const figure = (next.get(d.id) ?? target).figure;
    return [
      {
        id: d.id,
        name: d.name,
        level,
        state: oneShort(d) ? "one_short" : searches.length ? "searched" : "not_searched",
        figure: KEY_FIGURES.find((f) => f.id === figure)?.label ?? "key figure",
        searches: tally(searches),
        ...(last ? { searchedOn: last.slice(0, 10) } : {}),
        ...(placed.has(d.id)
          ? { place: { with: placed.get(d.id)!, without: unplaced.get(d.id)! } }
          : {}),
      },
    ];
  });
  rows.sort(
    (a, b) =>
      b.level.sources - a.level.sources ||
      b.level.posts - a.level.posts ||
      a.name.localeCompare(b.name),
  );
  const attention = missingFigureTargets(ctx.view, reports, memory, ctx.now)
    .flatMap(({ droneId: id }) => (id && named.get(id) ? [{ id, sources: named.get(id)! }] : []))
    .sort((a, b) => b.sources - a.sources || a.id.localeCompare(b.id));
  return { rows: rows.slice(0, MAX_GAPS), over: rows.length, attention };
}
