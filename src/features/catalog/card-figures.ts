import { consensus } from "@/entities/drone/consensus";
import { groupSpecs } from "@/entities/drone/spec-groups";
import type { Drone } from "@/entities/drone/types";

/** How firmly a figure stands, in words: the same on a card as in the list. */
export const figureState = (f: {
  sources: number;
  disputed: boolean;
  unconfirmed?: boolean;
}): string =>
  [
    `${f.sources} source${f.sources === 1 ? "" : "s"}`,
    ...(f.disputed ? ["disputed"] : []),
    ...(f.unconfirmed ? ["unconfirmed"] : []),
  ].join(" · ");

/** A card's two best-known figures, never a price or a programme number, each with its standing. */
export function cardFigures(d: Pick<Drone, "specs">): { figure: string; state: string }[] {
  return groupSpecs(d.specs)
    .filter((g) => g.id !== "cost" && g.id !== "other")
    .flatMap((g) => g.specs)
    .slice(0, 2)
    .map((x) => {
      const c = consensus(x);
      return { figure: `${x.label} ${c.display}`, state: figureState(c) };
    });
}
