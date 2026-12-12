import type { RawDispatch } from "@/entities/dispatch/types";
import { WEEK_MS, postDate } from "@/features/briefing/briefing-data";

/**
 * What the executive summary on screen was computed on. The text is cached for up to twelve hours,
 * so its own numbers can lag the tiles above it; this says by how much, from the posts the page
 * already holds. Counted the way the tile counts: processed posts of a seven-day window.
 */
export interface SummaryBasis {
  /** Reports in the seven days up to the moment the summary was written. */
  reportsThen: number;
  /** Reports dated after that moment. */
  reportsSince: number;
  /** "Written from 1,152 reports at 19:54; 134 more since." */
  text: string;
}

const count = new Intl.NumberFormat("en-GB");

const clock = (at: number, now: number): string => {
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
  return new Date(at).toLocaleString(
    "en-GB",
    sameDay
      ? { hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
  );
};

export function summaryBasis(
  generatedAt: number,
  dispatches: readonly RawDispatch[],
  now: number,
): SummaryBasis {
  let reportsThen = 0;
  let reportsSince = 0;
  for (const d of dispatches) {
    if (d.status !== "processed") continue;
    const t = Date.parse(postDate(d));
    if (!Number.isFinite(t)) continue;
    if (t <= generatedAt) {
      if (generatedAt - t < WEEK_MS) reportsThen++;
    } else if (t <= now) {
      reportsSince++;
    }
  }
  const noun = (n: number) => `${count.format(n)} report${n === 1 ? "" : "s"}`;
  const since = reportsSince > 0 ? `; ${count.format(reportsSince)} more since` : "; none since";
  return {
    reportsThen,
    reportsSince,
    text: `Written from ${noun(reportsThen)} at ${clock(generatedAt, now)}${since}.`,
  };
}
