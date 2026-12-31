import { isReferenceClaim } from "@/entities/briefing/reference";
import { HEADLINE_MEASURES } from "@/entities/drone/headline-count";
import { pictureChanges } from "@/entities/drone/picture-changes";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone, ReportedEventKind } from "@/entities/drone/types";
import type { MonitoredSource } from "@/entities/source/types";
import type { RecordedWeeks } from "./strip";
import { DAY_MS, WEEK_MS, utcDay, weekDays, weeksEnd } from "./weeks";

/**
 * The signals that cannot be given yet, with how far the data has come towards each. Each stands
 * where its list will: a list replaces its promise and nothing around it changes.
 */

export type Promised =
  | {
      /** First strike, delivery or production after only an unveiling or a test. */
      id: "firsts";
      /** Systems whose events so far are only unveilings and tests. */
      systems: number;
      /** Events have been read since this day. */
      since: string;
    }
  | {
      id: "figures";
      /** Headline figures that moved or became disputed in the newest week. */
      changes: number;
      /** Rows a week a list may have. */
      most: number;
    }
  | { id: "more_than_usual"; weeks: RecordedWeeks }
  | {
      id: "maker";
      /** Headline figures that a maker and somebody else both state. */
      figures: number;
      /** Claims from posts, and those from a source whose kind and side are known. */
      claims: number;
      known: number;
      /** The share of them that other groupings wait for. */
      need: number;
    }
  | {
      id: "spreading";
      /** The parts of a system have been kept with their post since this day. */
      since: string;
      days: number;
      needDays: number;
      ready: string;
    };

export type PromiseId = Promised["id"];

const EVENTS_SINCE = "2026-12-11";
const PARTS_SINCE = "2026-12-25";
/** Weeks of dated parts before "a technology spreads" can be told from "we began to read parts". */
const PART_WEEKS = 8;
const MOST_ROWS = 15;
const KNOWN_SHARE = 0.6;

const BEFORE_USE: ReadonlySet<ReportedEventKind> = new Set(["unveiling", "test"]);

export interface PromiseInput {
  now: number;
  view: readonly Drone[];
  sources: readonly Pick<MonitoredSource, "id" | "kind" | "alignment">[];
  recordedWeeks: RecordedWeeks;
  /** When each post was published, for the history of a figure. */
  publishedAt: ReadonlyMap<string, string>;
}

/** The source of a stored post, from the post's id (`<source>|<its id there>`). */
const sourceOf = (postId: string) => postId.slice(0, Math.max(0, postId.indexOf("|")));

/** Systems whose history is read in one step. */
const STEP_SYSTEMS = 200;

function* headlineChanges({ now, view, publishedAt }: PromiseInput): Generator<void, number> {
  const { from, to } = weekDays(0, weeksEnd(now));
  let n = 0;
  for (const [i, d] of view.entries()) {
    if (i % STEP_SYSTEMS === STEP_SYSTEMS - 1) yield;
    const specs = d.specs.filter((s) => HEADLINE_MEASURES.has(attributeSemantic(s)));
    if (!specs.length) continue;
    for (const c of pictureChanges({ ...d, specs }, { publishedAt }, utcDay(now)))
      if (
        c.date >= from &&
        c.date <= to &&
        ((c.kind === "figure" && c.previous) || (c.kind === "standing" && c.change === "disputed"))
      )
        n++;
  }
  return n;
}

function makerAgainstRest({ view, sources }: PromiseInput) {
  const byId = new Map(sources.map((s) => [s.id, s]));
  let figures = 0;
  let claims = 0;
  let known = 0;
  for (const d of view)
    for (const s of d.specs) {
      let maker = false;
      let other = false;
      for (const c of s.claims) {
        if (!c.sourceId || isReferenceClaim(c)) continue;
        const source = byId.get(sourceOf(c.sourceId));
        claims++;
        if (source?.kind && source.alignment) known++;
        if (c.verification?.state === "rejected") continue;
        if (source?.kind === "manufacturer") maker = true;
        else other = true;
      }
      if (maker && other && HEADLINE_MEASURES.has(attributeSemantic(s))) figures++;
    }
  return { figures, claims, known };
}

export function* promises(input: PromiseInput): Generator<void, Promised[]> {
  const { now, view, recordedWeeks } = input;
  const parts = Date.parse(PARTS_SINCE);
  return [
    {
      id: "firsts",
      systems: view.filter((d) => {
        const kinds = (d.reportedEvents ?? []).map((e) => e.kind).filter((k) => k !== "other");
        return kinds.length > 0 && kinds.every((k) => BEFORE_USE.has(k));
      }).length,
      since: EVENTS_SINCE,
    },
    { id: "figures", changes: yield* headlineChanges(input), most: MOST_ROWS },
    { id: "more_than_usual", weeks: recordedWeeks },
    { id: "maker", ...makerAgainstRest(input), need: KNOWN_SHARE },
    {
      id: "spreading",
      since: PARTS_SINCE,
      days: Math.max(0, Math.floor((now - parts) / DAY_MS)),
      needDays: PART_WEEKS * 7,
      ready: utcDay(parts + PART_WEEKS * WEEK_MS),
    },
  ];
}
