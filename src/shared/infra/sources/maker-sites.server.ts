import {
  makerQuestions,
  makerSite,
  onMakerSite,
  type MakerItem,
} from "@/entities/drone/maker-site";
import type { GapTarget } from "@/entities/drone/collection-gaps";
import type { Drone } from "@/entities/drone/types";
import { findMakers } from "@/shared/infra/evaluation/wikidata.server";

export type MakerLookup = (names: readonly string[]) => Promise<MakerItem[]>;

/**
 * A run's targets, with a missing figure asked for on its maker's own site first where Wikidata has
 * the address (entities/drone/maker-site.ts). One question for all the makers of the run. Nothing is
 * stored but the search itself: its ledger row carries the address and the item it came from, and
 * taking the search back rests that address for the entry. When Wikidata does not answer, the run
 * searches as it would without this.
 */
export async function askMakersFirst(
  targets: readonly GapTarget[],
  ctx: {
    view: readonly Drone[];
    memory: ReadonlyMap<string, { lastAt: number; barren: number }>;
    now: number;
    refused: (host: string) => boolean;
    lookup?: MakerLookup;
  },
): Promise<GapTarget[]> {
  const questions = makerQuestions(targets, ctx.view, ctx.memory, ctx.now);
  if (!questions.length) return [...targets];
  let items: MakerItem[];
  try {
    items = await (ctx.lookup ?? findMakers)([...new Set(questions.flatMap((q) => q.names))]);
  } catch (e) {
    console.error("[sources:gaps] could not look up the makers' sites; searching without", e);
    return [...targets];
  }
  const bySite = new Map(
    questions.flatMap((q) => {
      const site = makerSite(q, items, ctx.refused);
      return site ? [[q.target, site] as const] : [];
    }),
  );
  return targets.map((t) => {
    const site = bySite.get(t);
    return site ? onMakerSite(t, site) : t;
  });
}
