import { isReferenceClaim } from "@/entities/briefing/reference";
import { HEADLINE_MEASURES } from "@/entities/drone/headline-count";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone } from "@/entities/drone/types";
import type { MonitoredSource } from "@/entities/source/types";
import type { RecordedWeeks, Strip, VerdictWeeks } from "./strip";
import { DAY_MS, WEEK_MS, utcDay } from "./weeks";

/**
 * The signals that cannot be given yet, with how far the data has come towards each. Each stands
 * where its list will: a list replaces its promise and nothing around it changes.
 */

export type Promised =
  | ({ id: "more_than_usual" } & VerdictWeeks & Pick<RecordedWeeks, "gate" | "began">)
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

const PARTS_SINCE = "2026-12-25";
/** Weeks of dated parts before "a technology spreads" can be told from "we began to read parts". */
const PART_WEEKS = 8;
const KNOWN_SHARE = 0.6;

export interface PromiseInput {
  now: number;
  view: readonly Drone[];
  sources: readonly Pick<MonitoredSource, "id" | "kind" | "alignment">[];
  strip: Pick<Strip, "recordedWeeks" | "verdict">;
  /** Reported more than usual has its list: it is no promise any more. */
  judged: boolean;
}

/** The source of a stored post, from the post's id (`<source>|<its id there>`). */
const sourceOf = (postId: string) => postId.slice(0, Math.max(0, postId.indexOf("|")));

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

export function promises(input: PromiseInput): Promised[] {
  const { now, strip, judged } = input;
  const { gate, began } = strip.recordedWeeks;
  const parts = Date.parse(PARTS_SINCE);
  return [
    ...(judged ? [] : [{ id: "more_than_usual" as const, ...strip.verdict, gate, began }]),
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
