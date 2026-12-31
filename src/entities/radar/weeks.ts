/**
 * The radar's weeks. Seven whole UTC days each, counted back from the day of the scan. The newest
 * one ended two days before that day began, so the posts of its last day have had two days to be
 * read: a scan on 30 December has 21 to 27 December as its week.
 */

export const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;
/** Whole days between the end of the newest week and the scan's day. */
const SETTLE_DAYS = 2;

export const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Epoch ms where the newest week of a scan at `now` ended; that moment is not in the week. */
export const weeksEnd = (now: number): number =>
  Math.floor(now / DAY_MS) * DAY_MS - SETTLE_DAYS * DAY_MS;

/**
 * Which week a moment falls in: 0 is the newest, 1 the one before. Negative for a moment after the
 * newest week, which belongs to none yet. A post is placed by when it was collected.
 */
export const weekOf = (t: number, end: number): number => Math.floor((end - 1 - t) / WEEK_MS);

/** The first and the last day of a week, both in it. */
export const weekDays = (week: number, end: number): { from: string; to: string } => ({
  from: utcDay(end - (week + 1) * WEEK_MS),
  to: utcDay(end - week * WEEK_MS - DAY_MS),
});
