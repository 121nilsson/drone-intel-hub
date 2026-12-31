import { MEASURE_NAME } from "@/entities/drone/known-answers";
import { FIGURE_WEEKS, type FigureRow, type FiguresLeftOut } from "@/entities/radar/figures";
import { COMPARED_WEEKS, type Strip } from "@/entities/radar/strip";
import { RADAR_SCAN_TIME, type RadarAnswer } from "@/shared/contracts/radar";
import { grouped, pct } from "./format";

/** The words of the radar's week that both its own page and the Briefing's card use. */

export const num = (n: number) => n.toLocaleString("en-US");
export const count = (n: number, one: string, many = `${one}s`) =>
  `${num(n)} ${n === 1 ? one : many}`;

export const rangeOf = (min: number, max: number, text: (n: number) => string = num): string =>
  min === max ? text(min) : `${text(min)} to ${text(max)}`;

export const rangeText = (values: readonly number[], text: (n: number) => string = num): string =>
  values.length ? rangeOf(Math.min(...values), Math.max(...values), text) : "none";

/** "0 to 1 post", "1,714 to 2,052 posts": the noun goes by the highest. */
export const rangeCount = (values: readonly number[], one: string, many = `${one}s`): string =>
  `${rangeText(values)} ${Math.max(...values) === 1 ? one : many}`;

export const joined = (parts: readonly string[]) =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** "3 the week before", "1 to 11 a week in the 10 weeks before". */
export const beforeWeeks = (values: readonly number[]): string =>
  values.length === 1
    ? `${num(values[0]!)} the week before`
    : `${rangeText(values)} a week in the ${count(values.length, "week")} before`;

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export const monthName = (month: string): string => MONTHS[Number(month) - 1] ?? month;

/** "28 Dec", with the year where it is not the other date's. */
export function dayText(day: string, beside = day): string {
  const [y, m, d] = day.slice(0, 10).split("-") as [string, string, string];
  const text = `${Number(d)} ${monthName(m)}`;
  return y === beside.slice(0, 4) ? text : `${text} ${y}`;
}

export const daysText = (from: string, to: string): string =>
  from === to ? dayText(from) : `${dayText(from, to)} to ${dayText(to)}`;

/** "23 to 25 Dec": the month once where both days are in it. */
export const spanText = (from: string, to: string): string =>
  from !== to && from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(8, 10))} to ${dayText(to)}`
    : daysText(from, to);

const CYRILLIC = /\p{Script=Cyrillic}/u;

/** What a figure measures, in English; `stored` is the label of the report where that is another. */
export function figureLabel({ label, semantic }: { label: string; semantic: string }): {
  name: string;
  stored?: string;
} {
  if (!CYRILLIC.test(label)) return { name: label };
  const name =
    MEASURE_NAME[semantic] ?? (semantic === "altitude.service_ceiling" ? "Service ceiling" : "");
  return name ? { name, stored: label } : { name: label };
}

/** In the middle of a sentence: "warhead weight". */
export const figureInText = (f: { label: string; semantic: string }): string => {
  const { name } = figureLabel(f);
  return /^\p{Lu}\p{Ll}/u.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name;
};

/** Whether the row says which value came first; otherwise the two only stand against each other. */
export const isOrdered = (f: Pick<FigureRow, "state" | "dated" | "ordered">): boolean =>
  (f.state === "step" || f.state === "replaced") && f.dated && f.ordered;

/** "50 km, then 25 km" or "49.9 kg against 145 kg". */
export const changeText = (f: FigureRow): string =>
  `${grouped(f.before)}${isOrdered(f) ? ", then " : " against "}${grouped(f.after)}`;

/** How much was read against the weeks before, which moves every count of the week. */
function readAgainst(strip: Strip) {
  const [week, ...earlier] = strip.weeks;
  const before = earlier.slice(0, COMPARED_WEEKS);
  if (!week || !before.length) return { is: "alone" } as const;
  const posts = before.map((w) => w.collected);
  const sources = before.map((w) => w.sources);
  const highest = Math.max(...posts);
  const share = highest ? week.collected / highest - 1 : 0;
  // Under half a percent it would read "0%".
  const more = share >= 0.005 ? pct(share) : "";
  const is =
    week.collected > highest
      ? "more"
      : week.collected < Math.min(...posts)
        ? "less"
        : week.sources > Math.max(...sources)
          ? "more_sources"
          : "as_much";
  return { is, weeks: before.length, posts, sources, more } as const;
}

/** For the Radar page: the counts, and what they do to the lists. */
export function readText(strip: Strip): string {
  const [week] = strip.weeks;
  if (!week) return "";
  const now = `${count(week.collected, "post")} from ${count(week.sources, "source")}, ${spanText(week.from, week.to)}.`;
  const r = readAgainst(strip);
  if (r.is === "alone") return `${now} There is no whole week before to compare with.`;
  const one = r.weeks === 1;
  const then = `The ${one ? "week" : count(r.weeks, "week")} before had ${rangeCount(r.posts, "post")} from ${rangeCount(r.sources, "source")}.`;
  const what = {
    more: `That is ${r.more ? `${r.more} more posts` : "more posts"} than ${one ? "then" : "the highest of them"}, so expect higher counts.`,
    less: `That is fewer posts than ${one ? "then" : "in any of them"}, so expect lower counts.`,
    more_sources: `That is more sources than ${one ? "then" : "in any of them"}, so expect higher counts.`,
    as_much: "About as much was read.",
  }[r.is];
  return `${now} ${then} ${what}`;
}

/**
 * What a list without a changed figure says of itself: smaller moves have no row, and only their number
 * over all the weeks the list goes back is stored.
 */
export const noFigureText = (when: string): string =>
  `No confirmed figure moved by a third or more, or came into dispute, ${when}.`;
export function notListedText(l: FiguresLeftOut): string | undefined {
  const parts = [
    l.small &&
      count(l.small, "smaller move or change of wording", "smaller moves or changes of wording"),
    l.past && `${num(l.past)} that no longer ${l.past === 1 ? "holds" : "hold"}`,
    l.uncompared && `${num(l.uncompared)} that could not be compared`,
  ].filter((x): x is string => !!x);
  return parts.length
    ? `Not listed, over the last ${FIGURE_WEEKS} weeks: ${joined(parts)}.`
    : undefined;
}

/** For the Briefing's card: what the reading alone does to its counts. */
export function readChange(strip: Strip): string {
  const r = readAgainst(strip);
  if (r.is === "alone") return "There is no whole week before to compare with.";
  const weeks = r.weeks === 1 ? "the week before" : `the ${count(r.weeks, "week")} before`;
  const than = r.weeks === 1 ? weeks : `any of ${weeks}`;
  return {
    more: `${r.more ? `${r.more} more posts` : "More posts"} were read than in ${r.weeks === 1 ? weeks : `the highest of ${weeks}`}, so counts rise for that reason too.`,
    less: `Fewer posts were read than in ${than}, so counts fall for that reason too.`,
    more_sources: `More sources gave posts than in ${than}, so counts rise for that reason too.`,
    as_much: `About as much was read as in ${weeks}.`,
  }[r.is];
}

/** Why there is no night to draw, and what comes next. */
export function noNightText(answer: RadarAnswer): string {
  if (answer.status === "no_db")
    return "The radar compares weeks of recorded posts, and there is no database to record them in.";
  const next = answer.scanning
    ? `One is counted within a few minutes of the server's start, and then every night at ${RADAR_SCAN_TIME}.`
    : "The nightly count is switched off on the server (radar_scan), so no new night is counted.";
  return answer.unreadable
    ? `The night of ${dayText(answer.unreadable)} was stored by another version of the app and cannot be shown. ${next}`
    : `No night has been counted yet. ${next}`;
}
