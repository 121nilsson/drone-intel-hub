import { errorRateUpperBound } from "@/entities/drone/audit";
import { RECORD_LENGTH } from "./junk-filter";
import type { DecidedPicture } from "./people-filter";

/** How the picture filters did over time, for the charts on the Images page. Days are UTC days. */

const CONFIDENCE = 0.95;
const DAY_MS = 86_400_000;
export const dayOf = (at: string | number) => new Date(at).toISOString().slice(0, 10);

/** The newest decided pictures as they stood when a day ended. */
export interface WrongDay {
  day: string;
  flagged: number;
  wrong: number;
  /** The lowest and the highest share of mistakes they allow, each at 95 %. */
  low: number;
  high: number;
}

/**
 * The record of the newest `RECORD_LENGTH` decided pictures at the end of each day on which one was
 * decided. The lower end is the other side of the brake's own test: a filter is proven over a limit when all of
 * low to high lies above it.
 */
export function wrongByDay(decided: readonly DecidedPicture[]): WrongDay[] {
  const inOrder = [...decided].sort((a, b) => a.at.localeCompare(b.at));
  return inOrder.flatMap((p, i) => {
    const day = dayOf(p.at);
    const next = inOrder[i + 1];
    if (next && dayOf(next.at) === day) return [];
    const record = inOrder.slice(Math.max(0, i + 1 - RECORD_LENGTH), i + 1);
    const flagged = record.length;
    const wrong = record.filter((r) => r.wrong).length;
    return [
      {
        day,
        flagged,
        wrong,
        low: 1 - errorRateUpperBound(flagged, flagged - wrong, CONFIDENCE),
        high: errorRateUpperBound(flagged, wrong, CONFIDENCE),
      },
    ];
  });
}

/** Every day from the first to the last, with nothing on those that are not in `rows`. */
export function everyDay(
  rows: readonly { day: string; pictures: number }[],
  from: string,
  to: string,
): { day: string; pictures: number }[] {
  const found = new Map(rows.map((r) => [r.day, r.pictures]));
  const days: { day: string; pictures: number }[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY_MS)
    days.push({ day: dayOf(t), pictures: found.get(dayOf(t)) ?? 0 });
  return days;
}
