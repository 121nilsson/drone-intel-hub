import { isKnown, type Known } from "./maker";
import type { KnownToWikidata } from "./new-entries";
import { partDays, type PartDays } from "./spreading";
import type { RecordedWeeks, Strip, VerdictWeeks } from "./strip";

/**
 * The signals that cannot be given yet, with how far the data has come towards each. Each stands
 * where its list will: a list replaces its promise and nothing around it changes.
 */

export type Promised =
  | ({ id: "more_than_usual" } & VerdictWeeks & Pick<RecordedWeeks, "gate" | "began">)
  /** Russian against Ukrainian sources, and official against independent ones. */
  | ({ id: "sides" } & Known)
  | ({ id: "spreading" } & PartDays)
  /** How long before Wikidata an entry is here: nothing stored can say it, so it has no day. */
  | ({ id: "wikidata" } & KnownToWikidata);

export type PromiseId = Promised["id"];

export interface PromiseInput {
  now: number;
  strip: Pick<Strip, "recordedWeeks" | "verdict">;
  known: Known;
  wikidata: KnownToWikidata;
  /** Reported more than usual has its list: it is no promise any more. */
  judged: boolean;
}

export function promises({ now, strip, known, wikidata, judged }: PromiseInput): Promised[] {
  const { gate, began } = strip.recordedWeeks;
  const parts = partDays(now);
  return [
    ...(judged ? [] : [{ id: "more_than_usual" as const, ...strip.verdict, gate, began }]),
    ...(isKnown(known) ? [] : [{ id: "sides" as const, ...known }]),
    ...(parts.days >= parts.needDays ? [] : [{ id: "spreading" as const, ...parts }]),
    { id: "wikidata" as const, ...wikidata },
  ];
}
