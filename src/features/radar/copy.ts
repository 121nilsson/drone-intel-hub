import { explained, type Check, type CheckId, type Share } from "@/entities/radar/checks";
import { wilson } from "@/entities/drone/wilson";
import { countryName } from "@/entities/normalization/country";
import {
  DECIDE_DAYS,
  MIN_DECIDED,
  type FigureRow,
  type FigureState,
  type FiguresLeftOut,
  type FiguresProof,
} from "@/entities/radar/figures";
import { isStatusFirst, type FirstKind, type FirstRow } from "@/entities/radar/firsts";
import type { GapRow, Gaps } from "@/entities/radar/gaps";
import type { ReportedRow, Standing } from "@/entities/radar/most-reported";
import type { Known, Party, Split, SplitRow } from "@/entities/radar/maker";
import type { Promised, PromiseId } from "@/entities/radar/promises";
import type { CarrierRef, SpreadingRow } from "@/entities/radar/spreading";
import type { OptionalRead } from "@/entities/radar/result";
import type { Level } from "@/entities/radar/reports";
import type { Reported, Side } from "@/entities/radar/row";
import { gateNumber, type SourceChange } from "@/entities/radar/strip";
import type { SilentRow, Usual } from "@/entities/radar/usual";
import type { SourceKind } from "@/entities/source/types";
import type { RadarSteers } from "@/shared/contracts/radar";
import { pct, pctPrecise } from "@/shared/ui/format";
import { shortUrl } from "@/shared/ui/link-text";
import {
  beforeWeeks,
  count,
  dayText,
  daysText,
  joined,
  monthName,
  num,
  rangeOf,
  spanText,
} from "@/shared/ui/radar-words";

/**
 * The words of the Radar page: plain counts, never a verdict. A "source" is a feed we follow, as on
 * the Sources page; who reported something is always a count of separate outlets.
 */

/** A source's name; one that is stored as its address is shown as an address is elsewhere. */
export const sourceText = (name: string): string =>
  /^https?:/i.test(name) ? shortUrl(name) : name;

export const filterText = (version: string): string => `filter version ${gateNumber(version)}`;

export const isUnread = (night: { unread: readonly OptionalRead[] }, read: OptionalRead) =>
  night.unread.includes(read);

/**
 * How many rows the rule gave in the weeks before, after "... this week": a workload, not how often it
 * was right.
 */
export const earlierText = ([, ...before]: readonly number[]): string =>
  before.length ? `; ${beforeWeeks(before)}.` : ".";

// ---------------------------------------------------------------------------------------------
// A row

/** "12 separate outlets (13 in all)": both counts where some of them count as one. */
export const outletsText = (l: Level): string =>
  `${count(l.sources, "separate outlet")}${l.outlets > l.sources ? ` (${num(l.outlets)} in all)` : ""}`;

/** "3 days, 23 to 25 Dec". */
export const readDaysText = (r: Reported): string =>
  `${count(r.level.days, "day")}, ${spanText(r.firstDay, r.lastDay)}`;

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
  above: "More than in any of the four weeks before, also without new outlets",
  above_with_new: "More only with the outlets new to the counts",
  not_above: "Not more than in the four weeks before",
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

/** Two checks need what the radar does not read, so no row has an answer to them. */
export const asked = (checks: readonly Check[]): Check[] =>
  checks.filter(
    (c) => c.value !== "cannot_tell" || (c.why !== "not_read" && c.why !== "pictures_unread"),
  );

export const NOT_ASKED =
  "Not checked for any row yet: a merge or split of the entry, and a picture handed out by a maker or an official.";

/** For a row nothing explains: "Not seen in 5 checks, cannot tell in 3". */
export function nothingText(checks: readonly Check[]): string {
  const cannot = asked(checks).filter((c) => c.value === "cannot_tell").length;
  const seen = asked(checks).length - cannot;
  return [
    seen && `Not seen in ${count(seen, "check")}`,
    cannot && `${seen ? "cannot" : "Cannot"} tell in ${num(cannot)}`,
  ]
    .filter(Boolean)
    .join(", ");
}

type Explaining = Check & { value: "explains" };

/** Posts with a dated event it takes to say that a row is mostly about the past. */
const MIN_DATED = 3;
const mostly = (c: Explaining): boolean =>
  explained(c) >= 0.5 && (c.id !== "look_back" || c.m >= MIN_DATED);

/** What explains part of a row, the largest part first, in a few words each. */
export const explanations = (checks: readonly Check[]) =>
  checks
    .filter((c): c is Explaining => c.value === "explains")
    .sort((a, b) => explained(b) - explained(a))
    .map((c) => ({ id: c.id, text: shortText(c), most: mostly(c) }));

/** The main one for the summary: "round-ups 2 of 3". Nothing unless it explains half or more. */
export function mainExplanation(checks: readonly Check[]): string | undefined {
  const text = explanations(checks).find((e) => e.most)?.text;
  return text && text[0]!.toLowerCase() + text.slice(1);
}

function shortText(c: Explaining): string {
  if (c.id === "more_volume") return "More posts read";
  if (c.id === "identity_change" || c.id === "handout") return CHECK_LABEL[c.id];
  if (c.id === "one_side") return SHORT_LABEL.one_side;
  const unit = c.id === "look_back" ? " dated" : c.unit === "weeks" ? " weeks" : "";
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
function searchesText({ searches: s, searchedOn, state }: GapRow): string {
  const gave = [
    [s.noPage, "no page it could use"],
    [s.noFigure, "a page without a figure"],
    [s.unread, "a page not read yet"],
    [s.gave, "a figure, not confirmed"],
  ] as const;
  const some = gave.filter(([n]) => n > 0);
  const made = some.reduce((n, [of]) => n + of, 0);
  const on = searchedOn ? dayText(searchedOn) : "";
  const back = s.takenBack ? `${count(s.takenBack, "search", "searches")} taken back` : "";
  if (!made) {
    if (back) return `${back}${on && `, last ${on}`}.`;
    return state === "not_searched" ? "Not searched yet." : "";
  }
  const what =
    some.length === 1
      ? `${made > 1 ? "each time " : ""}${some[0]![1]}`
      : some.map(([n, text]) => `${text} (${num(n)})`).join("; ");
  const when = made === 1 ? on : `${times(made)}${on && `, last ${on}`}`;
  return `Searched${when && ` ${when}`}: ${what}.${back && ` ${back}.`}`;
}

/** What the search looks for in most rows, said once under the table. */
export const USUAL_FIGURE = "range";

/** Its place in the search's queue as it is ordered now; "" for one that rests or no search. */
function placeText({ place }: GapRow, steers: RadarSteers): string {
  if (!place || !steers.search) return "";
  if (!steers.on) return `Place ${num(place.without)} in the queue.`;
  const without =
    place.with === place.without ? "" : ` (${num(place.without)} without this week's reports)`;
  return `Place ${num(place.with)} in the queue${without}.`;
}

export const gapText = (g: GapRow, steers: RadarSteers): string =>
  [searchesText(g), g.figure !== USUAL_FIGURE && `Looks for its ${g.figure}.`, placeText(g, steers)]
    .filter(Boolean)
    .join(" ");

const STEERING_OFF =
  "This list steers nothing now: the radar's steering is switched off on the server (radar_steering).";

export function searchSteerText(gaps: Gaps, steers: RadarSteers): string {
  if (!steers.on) return STEERING_OFF;
  if (!steers.search)
    return "This list steers nothing now: the gap search is switched off on the server (gap_collection).";
  const moved = gaps.rows.filter(({ place: p }) => p && p.with < p.without).length;
  return `Among systems alike to it, the gap search takes the most reported first; ${num(moved)} of the ${count(gaps.rows.length, "row")} moved up for it.`;
}

// ---------------------------------------------------------------------------------------------
// Reported more than usual

/** "1 to 4, median 2, in 9 weeks". */
export const usualText = (u: Usual): string =>
  `${rangeOf(u.min, u.max)}, median ${num(u.median)}, in ${count(u.weeks, "week")}`;

export function silentText({ outlets, read, weeksReported, usual, beside }: SilentRow): string {
  const often = `Named by enough outlets in ${weeksReported} of ${count(usual.weeks, "week")}.`;
  const left = beside
    ? ` ${count(beside, "post")} of the week that may be about it ${beside === 1 ? "is" : "are"} not in the counts.`
    : "";
  if (!outlets) return `${often} Cannot tell: no outlet named it in two of them.${left}`;
  const known = count(outlets, "outlet");
  return read * 2 < outlets
    ? `${often} Its outlets were mostly not read, which may explain it: ${read} of the ${known} that named it in two weeks or more gave a post that counts this week.${left}`
    : `${often} ${read} of the ${known} that named it in two weeks or more gave posts that count this week, none about it.${left}`;
}

// ---------------------------------------------------------------------------------------------
// Firsts

export const FIRST_GROUP = {
  event: "First strike, delivery or production",
  user: "First foreign user named in our posts (often long known elsewhere)",
};

const FIRST_LABEL: Record<Exclude<FirstKind, "user_abroad">, string> = {
  strike: "strike",
  delivery: "delivery",
  production: "production",
};

/** "22 Dec 2026", "Dec 2026" or "2026", as far as the report goes. */
const periodText = (date: string): string => {
  if (date.length > 7) return fullDay(date);
  const [y, m] = date.split("-");
  return m ? `${monthName(m)} ${y}` : date;
};

const BEFORE_TEXT: Partial<Record<string, string>> = { unveiling: "unveiled", test: "tested" };

/** "First strike, dated 24 Dec 2026; only tested before. Ukraine named as a user." */
export const firstText = ({ firsts }: Pick<FirstRow, "firsts">): string =>
  firsts
    .map((f) => {
      if (f.kind === "user_abroad")
        return `${joined(f.countries.map(countryName))} named as ${f.countries.length === 1 ? "a user" : "users"}.`;
      const when = f.date ? `dated ${periodText(f.date)}` : "without a date";
      const before = joined(f.before.map((k) => BEFORE_TEXT[k] ?? k));
      return `First ${FIRST_LABEL[f.kind]}, ${when}; only ${before} before.`;
    })
    .join(" ");

/** The same after a system's name, for what became of it and not for its users. */
export function statusText(row: Pick<FirstRow, "firsts">): string {
  const text = firstText({ firsts: row.firsts.filter((f) => isStatusFirst({ firsts: [f] })) });
  return text[0]!.toLowerCase() + text.slice(1);
}

// ---------------------------------------------------------------------------------------------
// Figures

export const FIGURE_STATE: Record<FigureState, string> = {
  step: "Two or more later sources agree on the new value",
  one_later: "One later outlet differs",
  disputed: "Sources disagree",
  replaced: "Replaced, not disputed",
};

/** What stands behind the rows, and in what order the second reader takes it. */
export function figuresReadText(rows: readonly FigureRow[], steers: RadarSteers): string {
  const unread = rows.filter((f) => f.unread).length;
  if (!unread) return "The second reader has read every value behind these rows that it may read.";
  const then = !steers.reader
    ? "it does not read confirmed values now, by a switch on the server (ai_verifier or reader_hold)"
    : steers.on
      ? "it takes those in turn with the newest confirmed values"
      : "they wait their turn, because the radar's steering is switched off on the server (radar_steering)";
  return `In ${num(unread)} of ${count(rows.length, "row")} the second reader (a second model that reads the source again) has not read every value; ${then}.`;
}

export const figuresLeftOutText = (l: FiguresLeftOut): string =>
  `Left out in these weeks: ${count(l.small, "change")} of less than a third or only of wording, ${num(l.uncompared)} that could not be compared because a side gives no number or another unit, ${num(l.past)} that no longer ${l.past === 1 ? "holds" : "hold"} because the figure has gone back or on since, ${num(l.unconfirmed)} not confirmed on both sides, and ${num(l.outside)} on entries the catalogue is not about, such as a fighter or a tank.`;

/** What became of the figures shown on earlier nights: the list's own proof. */
export function proofText(p: FiguresProof): string {
  if (!p.nights)
    return `How many of these figures the second reader goes on to hold within ${DECIDE_DAYS} days is not measured yet: no earlier night has shown this list, and it takes ${MIN_DECIDED} decided figures to tell.`;
  const decided = p.held + p.stood;
  const open = [
    p.waiting && `${num(p.waiting)} shown for less than ${DECIDE_DAYS} days`,
    p.unread && `${num(p.unread)} not read to the end by then`,
  ].filter((x): x is string => !!x);
  const rest = open.length ? ` Not decided: ${joined(open)}.` : "";
  const what = `Of ${count(p.shown, "figure")} this list showed on ${count(p.nights, "earlier night")}, ${num(decided)} ${decided === 1 ? "is" : "are"} decided and the second reader held ${num(p.held)} of them within ${DECIDE_DAYS} days`;
  if (decided < MIN_DECIDED)
    return `${what}: too few to tell, which takes ${MIN_DECIDED}.${rest} One it has not held is not thereby right.`;
  const { lower, upper } = wilson(p.held, decided);
  return `${what}: ${pct(p.held / decided)}, between ${pct(lower)} and ${pct(upper)} with 95% confidence.${rest} One it has not held is not thereby right. The number steers nothing.`;
}

// ---------------------------------------------------------------------------------------------
// Who says what

const FIGURE_STANDING = { unconfirmed: "Unconfirmed", unchecked: "Not checked" } as const;
export const standingTag = (s: Party["standing"]): string | undefined =>
  s === "confirmed" ? undefined : FIGURE_STANDING[s];

/** "Baykar Tech", "Defense Express, 1 of 3 separate outlets": who gives the value, of those with one. */
export function partyText({ by, sources, of }: Party, entryMaker?: string): string {
  const who = `${joined(by)}${entryMaker ? ` (the entry's maker is ${entryMaker})` : ""}`;
  return of > sources || sources > by.length
    ? `${who}; ${num(sources)} of ${count(of, "separate outlet")}`
    : who;
}

/** Why a side is not confirmed, in the words of its claim's own record. */
export const whyText = ({ standing, why }: Party): string | undefined =>
  standing === "unconfirmed"
    ? `Not confirmed: ${why ?? "may be about something else"}.`
    : undefined;

/** "14 headline figures have a value from both sides. 1 differs by more than 5% with both confirmed ..." */
export function splitText({ figures, over, confirmed, uncompared }: Split): string {
  const open = over - confirmed;
  const differ = !over
    ? "None differs by more than 5%."
    : [
        confirmed &&
          `${num(confirmed)} ${confirmed === 1 ? "differs" : "differ"} by more than 5% with both confirmed`,
        open &&
          (confirmed
            ? `${num(open)} more ${open === 1 ? "has" : "have"} a side that is not confirmed`
            : `${num(open)} ${open === 1 ? "differs" : "differ"} by more than 5% and ${open === 1 ? "has" : "have"} a side that is not confirmed`),
      ]
        .filter(Boolean)
        .join("; ") + ".";
  const left = uncompared
    ? ` ${num(uncompared)} could not be compared, because a side gives no number or another unit.`
    : "";
  return `${count(figures, "headline figure has a value", "headline figures have a value")} from both sides. ${differ}${left}`;
}

export interface PartyNames {
  one: string;
  other: string;
}

export function shownText(r: SplitRow, names: PartyNames): string {
  const whose = {
    one: `The value of ${names.one}`,
    other: `The value of ${names.other}`,
    both: "Close to both",
    neither: "Neither value",
  }[r.shows];
  const standing = standingTag(r.shown.standing);
  return `${whose}${standing ? `, ${standing.toLowerCase()}` : ""}${r.shown.disputed ? ", marked as disputed" : ""}.`;
}

/** The day from which both sides had said it, and what that day is. */
export const sinceText = (r: Pick<SplitRow, "since" | "dated">): string =>
  !r.since
    ? "No date"
    : `${fullDay(r.since)}, ${r.dated ? "published" : "read by us; the report has no date"}`;

const knownPart = ({ claims, known }: Known) =>
  `The kind and the side of the source are known for ${pct(claims ? known / claims : 0)} of ${num(claims)} claims`;

export const knownText = (k: Known): string =>
  `${knownPart(k)}. Russian against Ukrainian sources, and official against independent ones, are compared here by themselves from ${pct(k.need)}.`;

// ---------------------------------------------------------------------------------------------
// Technology

const CARRIERS = 6;
/** "Geran-2 (IR) and Molniya (RU)", six at most. */
export const carriersText = (systems: readonly CarrierRef[]): string => {
  const names = systems
    .slice(0, CARRIERS)
    .map((s) => (s.origin === "??" ? s.name : `${s.name} (${s.origin})`));
  const more = systems.length - names.length;
  return names.length
    ? joined(more ? [...names, `${num(more)} more`] : names)
    : "None we have read of";
};

export const abroadText = ({ countries }: Pick<SpreadingRow, "countries">): string =>
  countries.length ? joined(countries.map(countryName)) : "";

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
  more_than_usual: {
    title: "Reported more than usual",
    what: "Systems reported by at least twice as many outlets as in a usual week, and more than in any week compared, and systems that fell silent.",
    until: "Until then Most reported gives the counts and their range, without a verdict.",
  },
  sides: {
    title: "Side against side",
    what: "Figures where Russian and Ukrainian sources, or official and independent ones, give different values.",
    until: "Until then only the maker is compared with the rest.",
  },
  spreading: {
    title: "Technology spreading",
    what: "A part that was on two systems at most and turns up on more, or in another country.",
    until: "Until then the new technical terms are listed, with no claim of a trend.",
  },
  wikidata: {
    title: "How early we are, against Wikidata",
    what: "How long before Wikidata a system is in this catalogue.",
    until: "",
  },
};

/** Days are said with their year: these lie ahead. */
const fullDay = (day: string) => dayText(day, "");

export function promiseText(p: Promised): PromiseText {
  const t = TITLES[p.id];
  switch (p.id) {
    case "more_than_usual":
      return {
        ...t,
        progress: [
          `${p.have} of ${p.need} recorded weeks under ${filterText(p.gate)} before the newest week. A week counts when each of its days was recorded as it was read, all under this version.`,
          p.otherFilter &&
            `${count(p.otherFilter, "week")} ${p.otherFilter === 1 ? "was" : "were"} judged wholly or in part under another version of the filter and cannot be compared with.`,
          p.have >= p.need &&
            !p.thisWeek &&
            "The newest week was not recorded whole, so it is compared with nothing.",
          `The recording began on ${fullDay(p.began)}.`,
        ]
          .filter(Boolean)
          .join(" "),
        earliest: fullDay(p.ready),
      };
    case "sides":
      return {
        ...t,
        progress: `${knownPart(p)}, and it takes ${pct(p.need)}. No day can be computed: the share grows only when somebody says what kind of source the others are and whose side they speak for, on the Sources page.`,
      };
    case "spreading":
      return {
        ...t,
        progress: `${Math.min(p.days, p.needDays)} of ${p.needDays} days of parts kept with the post they came from, since ${fullDay(p.since)}.`,
        ...(p.days < p.needDays ? { earliest: fullDay(p.ready) } : {}),
      };
    case "wikidata":
      return {
        ...t,
        progress: `We do not store when a Wikidata item was created. ${
          p.matched === undefined
            ? "Which entries have an item could not be read that night."
            : `Of ${count(p.entries, "entry", "entries")} made from reports in the last ${count(p.weeks, "week")}, ${num(p.matched)} ${p.matched === 1 ? "has" : "have"} an item we know of.`
        }`,
      };
  }
}
