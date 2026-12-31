import type { Check, CheckId } from "@/entities/radar/checks";
import type { GapRow } from "@/entities/radar/gaps";
import type { ReportedRow } from "@/entities/radar/most-reported";
import type { NearName } from "@/entities/radar/nearest-name";
import type { Promised, PromiseId } from "@/entities/radar/promises";
import type { Level } from "@/entities/radar/reports";
import type { Reported, Side } from "@/entities/radar/row";
import type { SourceChange } from "@/entities/radar/strip";
import { pct } from "@/shared/ui/format";

/** The words of the Radar page. A row is a sentence of plain counts, never a verdict. */

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** "28 Dec", with the year where it is not the other date's. */
export function dayText(day: string, beside = day): string {
  const [y, m, d] = day.slice(0, 10).split("-");
  const text = `${Number(d)} ${MONTHS[Number(m) - 1] ?? m}`;
  return y === beside.slice(0, 4) ? text : `${text} ${y}`;
}

export const daysText = (from: string, to: string): string =>
  from === to ? dayText(from) : `${dayText(from, to)} to ${dayText(to)}`;

export const num = (n: number) => n.toLocaleString("en-US");
export const count = (n: number, one: string, many = `${one}s`) =>
  `${num(n)} ${n === 1 ? one : many}`;

const joined = (parts: readonly string[]) =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

export function levelText(l: Level): string {
  // Outlets that carry each other's text are one source: both counts are said where they differ.
  const outlets = l.outlets > l.sources ? ` (${count(l.outlets, "outlet")})` : "";
  return `${count(l.sources, "source")}${outlets} on ${count(l.days, "day")}`;
}

export function reportedText({ level, before, highestIn }: ReportedRow): string {
  const now = `${levelText(level)} this week`;
  if (!before.weeks) return `${now}; the entry is too new to have a whole week before`;
  const range = before.min === before.max ? `${before.max}` : `${before.min} to ${before.max}`;
  const weeks = before.weeks === 1 ? "the week before" : `the ${before.weeks} weeks before`;
  const each = before.weeks === 1 ? "" : " a week";
  const highest = highestIn ? `. The highest in ${highestIn + 1} weeks` : "";
  return `${now}; in ${weeks} ${range}${each}${highest}`;
}

export const newText = (r: Reported): string =>
  `${levelText(r.level)}, ${daysText(r.firstDay, r.lastDay)}`;

const spokenFor = (alignment: string) =>
  alignment === "independent" ? "independent" : `speaking for ${alignment}`;

function sideText(s: Side): string {
  const words =
    s.kind || s.alignment
      ? [s.kind ?? "of unknown kind", s.alignment && spokenFor(s.alignment)]
      : ["unclassified", s.platform && `on ${s.platform}`];
  return [s.outlets, ...words].filter(Boolean).join(" ");
}

export const sidesText = (sides: readonly Side[]): string => joined(sides.map(sideText));

/** What a level leaves out; empty when it left out nothing. */
export function besideText(r: Reported): string {
  const { own_search, no_date, not_live } = r.beside;
  const out = [
    own_search && `${own_search} from our own search`,
    not_live && `${not_live} collected more than 48 hours from publication`,
    no_date && `${no_date} without a publication date`,
    r.matched && `${r.matched} whose reading was matched to it and not filed`,
  ].filter((x): x is string => !!x);
  return out.length ? `Not counted: ${joined(out)}.` : "";
}

export const EVENTS_TEXT: Record<Reported["events"], { label: string; title: string }> = {
  several: {
    label: "Several events",
    title: "Its posts tell of events in different countries or at least two days apart",
  },
  maybe_one: {
    label: "May be one story",
    title: "Nothing in its posts shows that they tell of more than one event",
  },
};

export const nearText = (near: NearName): string =>
  near.how === "spelling" ? "is spelled almost like" : "shares words with";

// ---------------------------------------------------------------------------------------------
// Other explanations

export const CHECK_LABEL: Record<CheckId, string> = {
  more_sources: "We read more sources",
  more_volume: "We read more posts",
  one_voice: "One voice in several outlets",
  one_side: "One side only",
  own_search: "Our own search",
  new_in_catalogue: "New in the catalogue",
  roundup: "Round-ups",
  look_back: "A look back",
  identity_change: "A merge or a split",
  handout: "A handout",
};

/** What the part of a row that a check explains has in common. */
const FOUND: Record<Exclude<CheckId, "more_volume" | "identity_change" | "handout">, string> = {
  more_sources: "nothing from them in the four weeks before",
  one_voice: "a text that another of them had",
  one_side: "all speak for the same side",
  own_search: "fetched by our own search before anybody else named it",
  new_in_catalogue: "the entry was not there yet",
  roundup: "five systems or more in each",
  look_back: "it lies more than four weeks back",
};

const UNITS = { sources: "source", outlets: "outlet", posts: "post", weeks: "week" } as const;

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

export function checkText(c: Check): string {
  if (c.value === "cannot_tell") return `Cannot tell: ${cannotText(c)}`;
  if (c.value === "not_seen") return `Not seen in ${count(c.m, UNITS[c.unit])}`;
  switch (c.id) {
    case "more_volume":
      return `Explains it: ${num(c.n)} posts read this week, against at most ${num(c.m)} in a week before, and its share of them did not rise`;
    case "identity_change":
    case "handout":
      return "Explains it";
    default:
      return `Explains ${num(c.n)} of ${count(c.m, UNITS[c.unit])}${c.id === "look_back" ? " with a dated event" : ""}: ${FOUND[c.id]}`;
  }
}

/** The checks that cannot be answered, in one line; each says why under "All checks". */
export const cannotTellText = (checks: readonly Check[]): string =>
  joined(
    checks.flatMap((c) =>
      c.value !== "cannot_tell"
        ? []
        : c.why === "sides_unknown"
          ? `one side only (known for ${c.n ?? 0} of ${c.m ?? 0} outlets)`
          : `${CHECK_LABEL[c.id][0]!.toLowerCase()}${CHECK_LABEL[c.id].slice(1)}`,
    ),
  );

// ---------------------------------------------------------------------------------------------
// The strip

export const CHANGE_LABEL: Record<SourceChange, string> = {
  new: "New this week",
  back: "Came back",
  silent: "Silent",
  after: "Started after the week",
};

// ---------------------------------------------------------------------------------------------
// Missing

export function gapText(g: GapRow): string {
  const last = g.searchedOn ? `, last on ${dayText(g.searchedOn)}` : "";
  const searches = `searched ${g.barren === 1 ? "once" : `${g.barren} times`}, nothing found${last}`;
  switch (g.state) {
    case "one_short":
      return g.barren
        ? `One report short: it has a figure that only another report can confirm; ${searches}`
        : "One report short: it has a figure that only another report can confirm";
    case "nothing_found":
      return `${searches[0]!.toUpperCase()}${searches.slice(1)}`;
    case "searched":
      return `A search gave a post that has not confirmed anything yet${last}`;
    case "not_searched":
      return "Not searched for yet";
  }
}

// ---------------------------------------------------------------------------------------------
// Promises

export interface PromiseText {
  title: string;
  /** What it will show. */
  what: string;
  /** What it waits for, and how far that has come. */
  progress: string;
  /** The earliest date; a sentence where no date can be computed. */
  earliest: string;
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
    what: "Systems reported by at least twice as many sources as in a usual week, and more than in any week compared, and systems that fell silent.",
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

const NOT_BUILT = "No date: the data is there, and the rule that reads it is not built yet.";

export function promiseText(p: Promised): PromiseText {
  const t = TITLES[p.id];
  switch (p.id) {
    case "firsts":
      return {
        ...t,
        progress: `${count(p.systems, "system")} have only been unveiled or tested so far, in the events read since ${dayText(p.since)}.`,
        earliest: NOT_BUILT,
      };
    case "figures":
      return {
        ...t,
        progress: `${count(p.changes, "change")} in the newest week. A list of more than ${p.most} a week is not read, so the rule must be narrower first.`,
        earliest: NOT_BUILT,
      };
    case "more_than_usual":
      return {
        ...t,
        progress: `${p.weeks.have} of ${p.weeks.need} recorded weeks under ${p.weeks.gate}, recorded since ${dayText(p.weeks.since)}. Weeks read before that were read through an unknown gate and do not count.`,
        earliest:
          p.weeks.have >= p.weeks.need
            ? "The weeks are there. It turns on by itself once the rule is in the app."
            : `${dayText(p.weeks.ready, p.weeks.since)} at the earliest, if no day is lost. It turns on by itself then, once the rule is in the app.`,
      };
    case "maker": {
      const share = p.claims ? p.known / p.claims : 0;
      return {
        ...t,
        progress: `${count(p.figures, "headline figure")} have both a maker's word and another's. The kind and the side of the source are known for ${pct(share)} of ${num(p.claims)} claims; other groupings than the maker's wait for ${pct(p.need)}.`,
        earliest: NOT_BUILT,
      };
    }
    case "spreading":
      return {
        ...t,
        progress: `${Math.min(p.days, p.needDays)} of ${p.needDays} days of parts kept with the post they came from, since ${dayText(p.since)}.`,
        earliest: `${dayText(p.ready, p.since)} at the earliest. It turns on by itself then, once the rule is in the app.`,
      };
  }
}
