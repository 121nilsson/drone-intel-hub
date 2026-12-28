import { headlineFigures, type HeadlineFigure } from "@/entities/drone/headline-figure";
import type { Drone } from "@/entities/drone/types";
import { grouped } from "@/shared/ui/format";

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

export const figureText = (f: HeadlineFigure): string => `${f.label} ${grouped(f.display)}`;

/** The figures `asked` for, or the two that say most about what the system can do, with their standing. */
export const cardFigures = (
  d: Drone,
  asked?: readonly HeadlineFigure[],
): { figure: string; state: string }[] =>
  (asked ?? headlineFigures(d, 2)).map((f) => ({ figure: figureText(f), state: figureState(f) }));
