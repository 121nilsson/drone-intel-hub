import { headlineFigure } from "../drone/headline-figure";
import type { Drone } from "../drone/types";

export interface HeadlineStanding {
  entries: number;
  /** The figure an entry leads with rests on a confirmed claim. */
  confirmed: number;
  /** It leads with a figure no check has settled. */
  unconfirmed: number;
}

/** How firm the one figure each catalogue entry leads with is: the project's first number. */
export function headlineStanding(view: readonly Drone[]): HeadlineStanding {
  const leading = view.map(headlineFigure);
  return {
    entries: view.length,
    confirmed: leading.filter((f) => f && !f.unconfirmed).length,
    unconfirmed: leading.filter((f) => f?.unconfirmed).length,
  };
}
