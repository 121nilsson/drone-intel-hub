import { z } from "zod";
import { PLATFORMS, SOURCE_KINDS } from "@/entities/source/types";
import { RESULT_VERSION, type RadarResult } from "./result";

/**
 * Reads a stored night back. The version alone is a promise that somebody raised it; the page
 * dereferences what is in the night, so a night that lacks a part is none this code can draw. The types
 * below hold the shape to `RadarResult`, and src/test/radar-result-shape.test.ts holds both to a full
 * night and to the version.
 */

const number = z.number();
const string = z.string();
const boolean = z.boolean();
const maybe = z.exactOptional;

const level = z.object({ sources: number, outlets: number, days: number, posts: number });
const reported = {
  id: string,
  name: string,
  level,
  firstDay: string,
  lastDay: string,
  carriedBy: number,
  matched: number,
  beside: z.object({ own_search: number, no_date: number, not_live: number }),
  sides: z.array(
    z.object({
      kind: maybe(z.enum(SOURCE_KINDS)),
      alignment: maybe(string),
      platform: maybe(z.enum(PLATFORMS)),
      outlets: number,
    }),
  ),
  events: z.enum(["several", "maybe_one", "past"]),
};
const near = z.object({ id: string, name: string, how: z.enum(["spelling", "part_of"]) });
const before = z.object({ weeks: number, min: number, max: number });

const cannotTell = {
  value: z.literal("cannot_tell"),
  why: z.enum(["no_weeks", "sides_unknown", "no_dated_event", "not_read", "pictures_unread"]),
  n: maybe(number),
  m: maybe(number),
};
const volume = z.literal("more_volume");
const other = z.enum([
  "new_outlets",
  "one_voice",
  "one_side",
  "own_search",
  "new_in_catalogue",
  "roundup",
  "look_back",
  "identity_change",
  "handout",
]);
const unit = z.enum(["outlets", "posts", "weeks"]);
const check = z.union([
  z.object({
    id: volume,
    value: z.enum(["explains", "not_seen"]),
    now: z.object({ posts: number, of: number }),
    before: z.object({ posts: number, of: number, weeks: number }),
  }),
  z.object({ id: volume, ...cannotTell }),
  z.object({ id: other, value: z.literal("explains"), n: number, m: number, unit }),
  z.object({ id: other, value: z.literal("not_seen"), m: number, unit }),
  z.object({ id: other, ...cannotTell }),
]);

const collected = {
  collected: number,
  analysed: number,
  dropped: number,
  copies: number,
  sources: number,
};
const versions = z.array(z.object({ version: z.nullable(string), posts: number }));
const recordedWeeks = z.object({
  have: number,
  need: number,
  gate: string,
  began: string,
  since: string,
  ready: string,
});

export const RESULT_SHAPE = z.object({
  version: z.literal(RESULT_VERSION),
  week: z.object({ from: string, to: string }),
  strip: z.object({
    // The page takes the newest week as given.
    weeks: z
      .array(
        z.object({
          ...collected,
          from: string,
          to: string,
          ownSearch: number,
          undated: number,
          unsureDate: number,
          gates: versions,
          readers: versions,
          degraded: number,
          newEntries: number,
          backfilled: number,
          emptyDays: number,
          recorded: boolean,
        }),
      )
      .min(1),
    days: z.array(z.object({ ...collected, day: string, inWeek: boolean })),
    sources: z.array(
      z.object({
        id: string,
        name: string,
        platform: maybe(z.enum(PLATFORMS)),
        week: number,
        before: z.array(number),
        since: number,
        change: maybe(z.enum(["new", "back", "silent", "after", "paused"])),
        datesBegan: maybe(z.literal(true)),
      }),
    ),
    waiting: z.object({ pending: number, failed: number }),
    changes: z.array(
      z.object({
        day: string,
        about: z.enum(["filter", "dates"]),
        did: string,
        what: string,
      }),
    ),
    recordedWeeks,
  }),
  newEntries: z.object({
    entries: z.array(
      z.object({
        ...reported,
        createdAt: string,
        near: maybe(near),
        checks: z.array(check),
      }),
    ),
    over: number,
    outside: number,
    names: z.array(z.object({ ...reported, near: maybe(near) })),
  }),
  mostReported: z.object({
    rows: z.array(
      z.object({
        ...reported,
        before,
        weekly: z.array(number),
        steady: number,
        highestIn: maybe(number),
        checks: z.array(check),
      }),
    ),
    over: number,
    above: z.object({
      rows: z.array(
        z.object({ id: string, name: string, steady: number, before, moreRead: boolean }),
      ),
      over: number,
    }),
  }),
  gaps: z.object({
    rows: z.array(
      z.object({
        id: string,
        name: string,
        level,
        state: z.enum(["one_short", "searched", "not_searched"]),
        figure: string,
        searches: z.object({
          noPage: number,
          noFigure: number,
          unread: number,
          gave: number,
          takenBack: number,
        }),
        searchedOn: maybe(string),
      }),
    ),
    over: number,
  }),
  promises: z.array(
    z.discriminatedUnion("id", [
      z.object({ id: z.literal("firsts"), systems: number, since: string }),
      z.object({ id: z.literal("figures"), changes: number, most: number }),
      z.object({ id: z.literal("more_than_usual"), weeks: recordedWeeks }),
      z.object({
        id: z.literal("maker"),
        figures: number,
        claims: number,
        known: number,
        need: number,
      }),
      z.object({
        id: z.literal("spreading"),
        since: string,
        days: number,
        needDays: number,
        ready: string,
      }),
    ]),
  ),
  rows: z.array(z.object({ from: string, entries: number, reported: number })),
  networks: z.enum(["read", "unread"]),
});

type Shape = z.output<typeof RESULT_SHAPE>;
/** Fails to compile when a field or a value is in one of the two and not in the other. */
const asStored = (r: RadarResult): Shape => r;
const asRead = (r: Shape): RadarResult => r;

/** A stored result, or null when it is not one this code can draw. */
export function readRadarResult(raw: unknown): RadarResult | null {
  const read = RESULT_SHAPE.safeParse(raw);
  return read.success ? asRead(asStored(read.data)) : null;
}
