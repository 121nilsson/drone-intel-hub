import {
  KEY_FIGURES,
  missingFigureTargets,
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
 * own list and memory: what it already looks for, and what looking has given. No search is made for
 * this list and none is changed by it.
 */

export const MAX_GAPS = 15;

/** What the gap search has done for missing figures. */
export interface FigureSearches {
  /** Its own memory (`gapMemory`), per target key: what it leaves alone for now. */
  memory: ReadonlyMap<string, { lastAt: number; barren: number }>;
  /** Each search, and what came of it. */
  made: readonly Pick<GapYieldRow, "droneId" | "at" | "kept" | "outcome">[];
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
}

export interface Gaps {
  rows: GapRow[];
  /** Systems over the bar without a confirmed figure, shown or not. */
  over: number;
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

export function gapsOfTheWeek(ctx: ListContext, { memory, made }: FigureSearches): Gaps {
  const levels = new Map(
    ctx.reports
      .systems(0)
      .map((id) => [id, levelOf(ctx.reports.of(id, 0).counted, ctx)] as const)
      // At two sources the list had 53 systems in the week of 22 December 2026, at three 20.
      .filter(([, level]) => level.sources >= MIN_SOURCES),
  );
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
      },
    ];
  });
  rows.sort(
    (a, b) =>
      b.level.sources - a.level.sources ||
      b.level.posts - a.level.posts ||
      a.name.localeCompare(b.name),
  );
  return { rows: rows.slice(0, MAX_GAPS), over: rows.length };
}
