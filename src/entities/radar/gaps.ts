import { KEY_FIGURES, missingFigureTargets } from "@/entities/drone/collection-gaps";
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

/** The gap search's memory (`gapMemory`), per target key. */
export type GapMemory = ReadonlyMap<string, { lastAt: number; barren: number }>;

export interface GapRow {
  id: string;
  name: string;
  level: Level;
  /**
   * one_short: it has a figure that only another report can confirm. nothing_found: none, and the
   * searches gave nothing. searched: a search gave a post that is not read or judged yet.
   * not_searched: the search has not come to it.
   */
  state: "one_short" | "nothing_found" | "searched" | "not_searched";
  /** The figure looked for next, as `KEY_FIGURES` names it. */
  figure: string;
  /** Searches in a row that gave nothing, over every figure looked for. */
  barren: number;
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

export function gapsOfTheWeek(ctx: ListContext, memory: GapMemory): Gaps {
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
    const searches = KEY_FIGURES.flatMap((f) => memory.get(`figure:${d.id}:${f.id}`) ?? []);
    const barren = searches.reduce((n, s) => n + s.barren, 0);
    const lastAt = Math.max(0, ...searches.map((s) => s.lastAt));
    const figure = (next.get(d.id) ?? target).figure;
    return [
      {
        id: d.id,
        name: d.name,
        level,
        state: oneShort(d)
          ? "one_short"
          : barren
            ? "nothing_found"
            : searches.length
              ? "searched"
              : "not_searched",
        figure: KEY_FIGURES.find((f) => f.id === figure)?.label ?? "key figure",
        barren,
        ...(lastAt ? { searchedOn: new Date(lastAt).toISOString().slice(0, 10) } : {}),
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
