import type { CostCeiling } from "@/shared/contracts/cost-report";

/**
 * The daily ceilings as single uses: a ceiling with input and output is two, a search budget one.
 * The Operations page puts the ones that are nearly used up first and Engine health names them;
 * both ask here, so "nearly" means the same. Pure.
 */

/** From this share of a daily ceiling the use is worth a look before the work stops. */
export const NEAR_CEILING = 0.8;

export interface CeilingUse {
  id: string;
  name: string;
  what: "input" | "output" | "searches";
  used: number;
  ceiling: number;
  share: number;
  /** What stops when it is reached. */
  stops: string;
}

/** Every use that has a ceiling, most used first. A ceiling of 0 is off and has no share. */
export function ceilingUses(ceilings: readonly CostCeiling[]): CeilingUse[] {
  const uses: CeilingUse[] = [];
  for (const c of ceilings) {
    if (c.unavailable) continue;
    const add = (what: CeilingUse["what"], used: number, ceiling: number) => {
      if (ceiling > 0)
        uses.push({
          id: `${c.id}:${what}`,
          name: c.name,
          what,
          used,
          ceiling,
          share: used / ceiling,
          stops: c.stops,
        });
    };
    if (c.searches) add("searches", c.searches.used, c.searches.ceiling);
    else if (c.tokens) {
      add("input", c.tokens.used.input, c.tokens.ceiling.input);
      add("output", c.tokens.used.output, c.tokens.ceiling.output);
    }
  }
  return uses.sort((a, b) => b.share - a.share);
}

export const nearCeilings = (ceilings: readonly CostCeiling[]): CeilingUse[] =>
  ceilingUses(ceilings).filter((u) => u.share >= NEAR_CEILING);

export const unreadCeilings = (ceilings: readonly CostCeiling[]): number =>
  ceilings.filter((c) => c.unavailable).length;

/** "Second reader has used 96 % of today's output tokens". Never rounded up to a full 100 %. */
export function ceilingSentence(u: CeilingUse): string {
  const share = u.share >= 1 ? 100 : Math.min(99, Math.round(u.share * 100));
  const of = u.what === "searches" ? "its searches in 24 hours" : `today's ${u.what} tokens`;
  return `${u.name} has used ${u.share >= 1 ? "all" : `${share}%`} of ${of}`;
}
