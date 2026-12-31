import { explained, type Check, type CheckId, type Share } from "@/entities/radar/checks";
import type { GapRow } from "@/entities/radar/gaps";
import type { ReportedRow, Standing } from "@/entities/radar/most-reported";
import type { Promised, PromiseId } from "@/entities/radar/promises";
import type { Level } from "@/entities/radar/reports";
import type { Reported, Side } from "@/entities/radar/row";
import { gateNumber, type SourceChange } from "@/entities/radar/strip";
import type { SourceKind } from "@/entities/source/types";
import { pct, pctPrecise } from "@/shared/ui/format";
import { shortUrl } from "@/shared/ui/link-text";

/**
 * The words of the Radar page: plain counts, never a verdict. A "source" is a feed we follow, as on
 * the Sources page; who reported something is always a count of separate outlets.
 */

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** "28 Dec", with the year where it is not the other date's. */
export function dayText(day: string, beside = day): string {
  const [y, m, d] = day.slice(0, 10).split("-");
  const text = `${Number(d)} ${MONTHS[Number(m) - 1] ?? m}`;
  return y === beside.slice(0, 4) ? text : `${text} ${y}`;
}

export const daysText = (from: string, to: string): string =>
  from === to ? dayText(from) : `${dayText(from, to)} to ${dayText(to)}`;

/** "23 to 25 Dec": the month once where both days are in it. */
export const spanText = (from: string, to: string): string =>
  from !== to && from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(8, 10))} to ${dayText(to)}`
    : daysText(from, to);

export const num = (n: number) => n.toLocaleString("en-US");
export const count = (n: number, one: string, many = `${one}s`) =>
  `${num(n)} ${n === 1 ? one : many}`;

export const joined = (parts: readonly string[]) =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

export const rangeOf = (min: number, max: number, text: (n: number) => string = num): string =>
  min === max ? text(min) : `${text(min)} to ${text(max)}`;

export const rangeText = (values: readonly number[], text: (n: number) => string = num): string =>
  values.length ? rangeOf(Math.min(...values), Math.max(...values), text) : "none";

/** A source's name; one that is stored as its address is shown as an address is elsewhere. */
export const sourceText = (name: string): string =>
  /^https?:/i.test(name) ? shortUrl(name) : name;

export const filterText = (version: string): string => `filter version ${gateNumber(version)}`;

// ---------------------------------------------------------------------------------------------
// A row

/** "12 separate outlets (13 in all)": both counts where some of them count as one. */
export const outletsText = (l: Level): string =>
  `${count(l.sources, "separate outlet")}${l.outlets > l.sources ? ` (${num(l.outlets)} in all)` : ""}`;

export const levelText = (r: Reported): string =>
  `${outletsText(r.level)} in ${count(r.level.posts, "post")} on ${count(r.level.days, "day")}, ${daysText(r.firstDay, r.lastDay)}.`;

/** The weeks before, one by one, for those who cannot read them off the line. */
export function weeklyText({ level, weekly, highestIn }: ReportedRow): string {
  if (!weekly.length) return "The entry is too new to have a whole week before.";
  const highest = highestIn ? ` The highest in ${highestIn + 1} weeks.` : "";
  return `Separate outlets by week, this one first: ${[level.sources, ...weekly].join(", ")}.${highest}`;
}

/** "1 to 3", with the number of weeks where it is not the four that the column says. */
export function beforeText({ before }: Pick<ReportedRow, "before">, weeks: number): string {
  if (!before.weeks) return "too new";
  const range = rangeOf(before.min, before.max);
  return before.weeks < weeks ? `${range} in ${count(before.weeks, "week")}` : range;
}

/**
 * What makes an outlet new to the counts (`newOutlets`). One whose every
 * post was a copy, late or set aside as not relevant is new to them too.
 */
export const NOT_COUNTED =
  "none of its posts could count, for example because we did not read it or its posts came without a date";

export const STANDING_LABEL: Record<Standing, string> = {
  above: "Above all four weeks before, also without outlets new to the counts",
  above_with_new: "Above only with the outlets new to the counts",
  not_above: "Not above the four weeks before",
  too_new: "Fewer than four whole weeks to compare with",
};

const KINDS: Record<SourceKind, [one: string, many: string]> = {
  manufacturer: ["maker", "makers"],
  official: ["official source", "official sources"],
  media: ["news outlet", "news outlets"],
  analyst: ["analyst", "analysts"],
  milblogger: ["military blogger", "military bloggers"],
  aggregator: ["aggregator", "aggregators"],
};

/** Outlets per value of `of`, the most first; "" for those without one, which come last. */
function tally(sides: readonly Side[], of: (s: Side) => string | undefined): [string, number][] {
  const n = new Map<string, number>();
  for (const s of sides) n.set(of(s) ?? "", (n.get(of(s) ?? "") ?? 0) + s.outlets);
  return [...n].sort(([a, x], [b, y]) => Number(!a) - Number(!b) || y - x);
}

/** "6 speak for UA, 3 for RU, 2 are independent, 11 with no known side." */
export function sidesText(sides: readonly Side[]): string {
  let spoke = false;
  const parts = tally(sides, (s) => s.alignment).map(([side, n]) => {
    if (!side) return `${n} with no known side`;
    if (side === "independent") return `${n} ${n === 1 ? "is" : "are"} independent`;
    const verb = spoke ? "" : n === 1 ? "speaks " : "speak ";
    spoke = true;
    return `${n} ${verb}for ${side}`;
  });
  return `${parts.join(", ")}.`;
}

/** "5 news outlets, 2 analysts, 11 of unknown kind (9 on Telegram, 2 on RSS)." */
export function kindsText(sides: readonly Side[]): string {
  const parts = tally(sides, (s) => s.kind).map(([kind, n]) => {
    if (kind) return count(n, ...KINDS[kind as SourceKind]);
    const where = tally(
      sides.filter((s) => !s.kind && s.platform),
      (s) => s.platform,
    ).map(([platform, of]) => `${of} on ${platform}`);
    return `${n} of unknown kind${where.length ? ` (${where.join(", ")})` : ""}`;
  });
  return `${parts.join(", ")}.`;
}

/** What a level leaves out; empty when it left out nothing. */
export function besideText(r: Reported): string {
  const { own_search, no_date, not_live } = r.beside;
  const out = [
    own_search && `${own_search} from our own search`,
    not_live && `${not_live} dated more than 48 hours before or after we collected it`,
    no_date && `${no_date} without a publication date`,
    r.matched &&
      `${r.matched} that may be about it and ${r.matched === 1 ? "was" : "were"} not linked to it`,
  ].filter((x): x is string => !!x);
  return out.length ? `Not counted: ${joined(out)}.` : "";
}

export const EVENTS_TEXT: Record<Reported["events"], { label: string; text: string }> = {
  several: {
    label: "Several events",
    text: "Its posts tell of events in different countries or at least two days apart.",
  },
  maybe_one: {
    label: "May be one story",
    text: "Nothing in its posts shows that they tell of more than one event.",
  },
  past: {
    label: "Past events",
    text: "Every post that dates an event tells of one more than four weeks old.",
  },
};

// ---------------------------------------------------------------------------------------------
// Other explanations

type Counted = Exclude<CheckId, "more_volume" | "identity_change" | "handout">;

export const CHECK_LABEL: Record<CheckId, string> = {
  new_outlets: "Outlets new to the counts",
  more_volume: "We read more posts",
  one_voice: "Outlets repeating each other",
  one_side: "One side only",
  own_search: "Our own search",
  new_in_catalogue: "New in the catalogue",
  roundup: "Posts that list five or more systems",
  look_back: "About something over four weeks old",
  identity_change: "A merge or a split",
  handout: "A picture handed out by a maker or an official",
};

/** The same in a table's cell, with its count behind it. */
const SHORT_LABEL: Record<Counted, string> = {
  new_outlets: "New to the counts",
  one_voice: "Repeating outlets",
  one_side: "One side only",
  own_search: "Our own search",
  new_in_catalogue: "Entry too new",
  roundup: "Round-ups",
  look_back: "Past events",
};

/** What the part of a row that a check explains has in common. */
const FOUND: Record<Counted, string> = {
  new_outlets:
    "none of their posts could count in the four weeks before, for example because we did not read them or they came without a date",
  one_voice:
    "each counts as one with another that has the same text or picture, is named as its source or habitually repeats it",
  one_side: "all speak for the same side",
  own_search: "fetched by our own search before anybody else named it",
  new_in_catalogue: "the entry was not there yet",
  roundup: "five or more systems in each",
  look_back: "it lies more than four weeks back",
};

const UNITS = { outlets: "outlet", posts: "post", weeks: "week" } as const;

function cannotText(c: Extract<Check, { value: "cannot_tell" }>): string {
  switch (c.why) {
    case "no_weeks":
      return "no whole week before to compare with";
    case "sides_unknown":
      return `the side is known for ${c.n ?? 0} of ${count(c.m ?? 0, "outlet")}`;
    case "no_dated_event":
      return "none of its posts dates an event";
    case "not_read":
      return "the radar does not read the Ledger yet";
    case "pictures_unread":
      return "the radar does not compare who published a picture first";
  }
}

const shareText = (s: Share) => pctPrecise(s.of ? s.posts / s.of : 0);

function volumeText(c: Extract<Check, { id: "more_volume" }>): string {
  if (c.value === "cannot_tell") return `Cannot tell: ${cannotText(c)}`;
  const { now, before } = c;
  const weeks = `the ${count(before.weeks, "week")} before`;
  const shares = `${num(now.posts)} of the ${num(now.of)} posts that count towards these lists this week (${shareText(now)}), against ${num(before.posts)} of ${num(before.of)} in ${weeks} (${shareText(before)})`;
  if (c.value === "explains")
    return `Explains the rise: its share of what we read did not grow. It is in ${shares}`;
  return now.posts * before.weeks <= before.posts
    ? `Not seen: its posts did not rise. ${count(now.posts, "post")} this week, against ${num(before.posts)} in ${weeks}, ${num(Math.round(before.posts / before.weeks))} a week`
    : `Not seen: its share of what we read grew too. It is in ${shares}`;
}

export function checkText(c: Check): string {
  if (c.id === "more_volume") return volumeText(c);
  if (c.value === "cannot_tell") return `Cannot tell: ${cannotText(c)}`;
  if (c.value === "not_seen") return `Not seen in ${count(c.m, UNITS[c.unit])}`;
  if (c.id === "identity_change" || c.id === "handout") return "Explains it";
  return `Explains ${num(c.n)} of ${count(c.m, UNITS[c.unit])}${c.id === "look_back" ? " with a dated event" : ""}: ${FOUND[c.id]}`;
}

type Explaining = Check & { value: "explains" };

/** What explains part of a row, the largest part first, in a few words each. */
export const explanations = (checks: readonly Check[]) =>
  checks
    .filter((c): c is Explaining => c.value === "explains")
    .sort((a, b) => explained(b) - explained(a))
    .map((c) => ({ id: c.id, text: shortText(c), most: explained(c) >= 0.5 }));

function shortText(c: Explaining): string {
  if (c.id === "more_volume") return "More posts read";
  if (c.id === "identity_change" || c.id === "handout") return CHECK_LABEL[c.id];
  if (c.id === "one_side") return SHORT_LABEL.one_side;
  const unit = c.unit === "weeks" ? " weeks" : "";
  return `${SHORT_LABEL[c.id]} ${num(c.n)} of ${num(c.m)}${unit}`;
}

// ---------------------------------------------------------------------------------------------
// What was read

export const CHANGE_LABEL: Record<SourceChange, string> = {
  new: "Read for the first time",
  back: "Came back",
  silent: "Fell silent",
  after: "First posts after this week",
  paused: "No post this week, posts since",
};

// ---------------------------------------------------------------------------------------------
// No confirmed figure

export const GAP_LABEL: Record<GapRow["state"], string> = {
  one_short: "One report short",
  searched: "Searched, no confirmed figure",
  not_searched: "Not searched yet",
};

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${num(n)} times`);

/** What the searches gave. One that was taken back is said apart: what it gave does not count. */
function searchesText({ searches: s, searchedOn }: GapRow): string {
  const made = s.noPage + s.noFigure + s.unread + s.gave;
  const last = searchedOn ? `, last on ${dayText(searchedOn)}` : "";
  const gave = [
    [s.noPage, "found no page it could use"],
    [s.noFigure, "found a page, which gave no figure"],
    [s.unread, "found a page that is not read yet"],
    [s.gave, "gave a figure that is not confirmed"],
  ] as const;
  const some = gave.filter(([n]) => n > 0);
  const what = some.map(([n, text]) => (some.length > 1 ? `${num(n)} ${text}` : text)).join(", ");
  const back = s.takenBack ? `${count(s.takenBack, "search", "searches")} taken back` : "";
  if (!made) return back && `${back}${last}.`;
  return `Searched ${times(made)}${last}: ${made > 1 && some.length === 1 ? "each " : ""}${what}.${back ? ` ${back} besides.` : ""}`;
}

export const gapText = (g: GapRow): string =>
  [searchesText(g), `Looks for its ${g.figure}${g.state === "not_searched" ? " first" : " next"}.`]
    .filter(Boolean)
    .join(" ");

// ---------------------------------------------------------------------------------------------
// Promises

export interface PromiseText {
  title: string;
  /** What it will show. */
  what: string;
  /** What it waits for, and how far that has come. */
  progress: string;
  /** The earliest day, where one can be computed and has not passed. */
  earliest?: string;
  /** What to read until then. */
  until: string;
}

const TITLES: Record<PromiseId, Pick<PromiseText, "title" | "what" | "until">> = {
  firsts: {
    title: "Firsts",
    what: "The first strike, delivery or production we have read of for a system that so far was only unveiled or tested, and a first new operator.",
    until: "Until then a system's dossier lists its events with their dates.",
  },
  figures: {
    title: "Figures that changed or disagree",
    what: "Headline figures that moved, or that sources began to disagree on. It may be an upgrade, a variant's figure or our misreading.",
    until: "Until then a system's dossier shows how its figures changed.",
  },
  more_than_usual: {
    title: "Reported more than usual",
    what: "Systems reported by at least twice as many outlets as in a usual week, and more than in any week compared, and systems that fell silent.",
    until: "Until then Most reported gives the counts and their range, without a verdict.",
  },
  maker: {
    title: "Maker against the rest",
    what: "Figures where the maker says one thing and everybody else another.",
    until: "Until then a figure's own sources show who says what.",
  },
  spreading: {
    title: "Technology spreading",
    what: "A part or a technique that was on one or two systems and turns up on more.",
    until: "Until then the Taxonomy page lists the new terms, with no claim of a trend.",
  },
};

/** Days are said with their year: these lie ahead. */
const fullDay = (day: string) => dayText(day, "");

export function promiseText(p: Promised): PromiseText {
  const t = TITLES[p.id];
  switch (p.id) {
    case "firsts":
      return {
        ...t,
        progress: `${count(p.systems, "system")} have only been unveiled or tested so far, in the events read since ${fullDay(p.since)}. The data is there; the rule that reads it is not.`,
      };
    case "figures":
      return {
        ...t,
        progress: `${count(p.changes, "change")} in the newest week. A list of more than ${p.most} a week is not read, so the rule must be narrower first.`,
      };
    case "more_than_usual":
      return {
        ...t,
        progress: `${p.weeks.have} of ${p.weeks.need} recorded weeks under ${filterText(p.weeks.gate)}. A week counts when each of its days was recorded as it was read, all under this version. The recording began on ${fullDay(p.weeks.began)}.`,
        ...(p.weeks.have < p.weeks.need ? { earliest: fullDay(p.weeks.ready) } : {}),
      };
    case "maker": {
      const share = p.claims ? p.known / p.claims : 0;
      return {
        ...t,
        progress: `${count(p.figures, "headline figure")} have both a maker's word and another's. The kind and the side of the source are known for ${pct(share)} of ${num(p.claims)} claims; other groupings than the maker's wait for ${pct(p.need)}.`,
      };
    }
    case "spreading":
      return {
        ...t,
        progress: `${Math.min(p.days, p.needDays)} of ${p.needDays} days of parts kept with the post they came from, since ${fullDay(p.since)}.`,
        ...(p.days < p.needDays ? { earliest: fullDay(p.ready) } : {}),
      };
  }
}
