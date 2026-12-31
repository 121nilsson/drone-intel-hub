import { COMPARED_WEEKS, type Strip } from "@/entities/radar/strip";

/** The words of the radar's week that both its own page and the Briefing's card use. */

export const num = (n: number) => n.toLocaleString("en-US");
export const count = (n: number, one: string, many = `${one}s`) =>
  `${num(n)} ${n === 1 ? one : many}`;

export const rangeOf = (min: number, max: number, text: (n: number) => string = num): string =>
  min === max ? text(min) : `${text(min)} to ${text(max)}`;

export const rangeText = (values: readonly number[], text: (n: number) => string = num): string =>
  values.length ? rangeOf(Math.min(...values), Math.max(...values), text) : "none";

/** How much was read against the weeks before, and what that does to every count under it. */
export function readText(strip: Strip): string {
  const [week, ...earlier] = strip.weeks;
  if (!week) return "";
  const before = earlier.slice(0, COMPARED_WEEKS);
  const now = `${count(week.collected, "post")} from ${count(week.sources, "source")}`;
  if (!before.length) return `${now}. There is no whole week before to compare with.`;
  const posts = before.map((w) => w.collected);
  const sources = before.map((w) => w.sources);
  const then = `${rangeText(posts)} posts from ${rangeText(sources)} sources in the ${count(before.length, "week")} before`;
  const what =
    week.collected < Math.min(...posts)
      ? "Less was read, so expect lower counts below."
      : week.collected > Math.max(...posts) || week.sources > Math.max(...sources)
        ? "Expect higher counts below."
        : "About as much was read as in the weeks before.";
  return `${now}; ${then}. ${what}`;
}
