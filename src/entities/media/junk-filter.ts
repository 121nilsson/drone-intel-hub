import { errorRateUpperBound } from "@/entities/drone/audit";
import {
  IMAGE_VECTOR_MODEL,
  isLinked,
  isSample,
  SET_ASIDE_ERROR_BUDGET,
  standingFor,
  type DecidedPicture,
  type FilterStanding,
} from "./people-filter";
import type { ImageKind, JunkScreen, MediaAsset } from "./types";

/**
 * The junk filter: sets aside pictures that are of no use here (a burnt bus, a flag, a minister, a
 * weather map), learned from nothing but the marks analysts put on pictures: "system" or a link says
 * keep, "people" and "not relevant" say junk. Measured 2027-01-01 with this code on the newest fifth of
 * 2,968 marked pictures, after learning from the older ones: it found 213 of 272 pictures of no use
 * with the people filter's own image model and 233 with a second one beside it, and took 5 and 2 of the
 * 293 useful ones.
 *
 * It is the people filter's machinery on another question (the fit, the held-out fifth, who may
 * replace whom are in people-filter.ts). What differs is whom it may judge: also a picture a model has
 * read, unless the reading shows a system or a part of one. Pure: the loop is in
 * shared/infra/media/junk-filter.server.ts.
 */

/** The second image model, asked of a service of the owner's own (shared/infra/media/image-features.server.ts). */
export const EXTRA_VECTOR_MODEL = "dinov2_vits14_layers1";
export const EXTRA_VECTOR_LENGTH = 768;

/** Which image models a version looks through, in the order its weights are for. */
export type Eyes = readonly string[];
export const BASE_EYES: Eyes = [IMAGE_VECTOR_MODEL];
export const BOTH_EYES: Eyes = [IMAGE_VECTOR_MODEL, EXTRA_VECTOR_MODEL];
export const eyesName = (eyes: Eyes) => eyes.join(" + ");
export const eyesOf = (name: string): Eyes | undefined =>
  [BASE_EYES, BOTH_EYES].find((e) => eyesName(e) === name);

/** The models' numbers after each other, each at length one: their sizes differ a hundredfold. */
export function joinVectors(parts: readonly Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    let sum = 0;
    for (const x of p) sum += x * x;
    const scale = 1 / Math.sqrt(sum || 1);
    for (const x of p) out[at++] = x * scale;
  }
  return out;
}

type Known = Pick<MediaAsset, "reading" | "mark" | "verdicts">;

/** What an analyst has said, or undefined. A model's answer is never learned from. */
export function junkLabel(a: Pick<Known, "mark" | "verdicts">): boolean | undefined {
  if (a.mark) return a.mark.value !== "system";
  return isLinked(a) ? false : undefined;
}

/**
 * Kinds a reader gives a picture of a system or a part of one. Of those analysts have marked, they
 * kept 86 % of what was read as a render and 95 % or more of photographs and launches (2027-01-01).
 */
export const USEFUL_KINDS: readonly ImageKind[] = [
  "system_photo",
  "component",
  "data_plate",
  "launch_or_flight",
  "factory",
  "render",
];
/**
 * Kinds that do not say whether it is of use: analysts kept 18 of 38, 24 of 68, 24 of 83 and 14 of 21.
 * Without an analyst's word such a picture is not counted, for or against.
 */
const SAYS_LITTLE: readonly ImageKind[] = ["wreckage", "screenshot", "infographic", "factory"];
/** A reader says the picture shows a system, or names the one it resembles. */
export const readAsUseful = (a: Pick<Known, "reading">): boolean =>
  !!a.reading &&
  (USEFUL_KINDS.includes(a.reading.kind) ||
    (!!a.reading.resembles && !a.reading.resembles.withdrawn));

/** The filter has a say: no analyst has spoken, and no reader saw a system in it. */
export const isOpenToJunk = (a: Known): boolean => junkLabel(a) === undefined && !readAsUseful(a);

/** Set aside by the junk filter now. An analyst's answer or a reader that sees a system ends it. */
export const setAsideAsJunk = (a: (Known & Pick<MediaAsset, "junk">) | undefined): boolean =>
  !!a?.junk?.junk && !a.junk.released && isOpenToJunk(a);

/** The record as the rest of the app may see it: an answer of a version not acting is no answer. */
export function withJunkInForce<T extends Pick<MediaAsset, "junk">>(
  asset: T,
  acting: number | null,
): T {
  if (!asset.junk || asset.junk.version === acting) return asset;
  const { junk: _gone, ...rest } = asset;
  return rest as T;
}

/** What became of the pictures set aside before a reader had looked. */
export interface JunkRecord {
  /** Pictures of the sample that have been decided since, and those that were useful. */
  flagged: number;
  wrong: number;
}
/** The newest decided pictures the filter is judged on. */
export const RECORD_LENGTH = 100;

type Judged = Known & { id: string; junk?: JunkScreen | undefined };

/** The pictures of the sample set aside by the versions in `line`, or by any, and decided since. */
export const junkDecided = (
  pictures: readonly Judged[],
  line?: ReadonlySet<number>,
): DecidedPicture[] =>
  pictures.flatMap((p) => {
    const { junk, reading } = p;
    if (!isSample(p.id) || !junk?.junk || !reading) return [];
    if ((line && !line.has(junk.version)) || reading.at <= junk.at) return [];
    const said = junkLabel(p);
    if (said === undefined && SAYS_LITTLE.includes(reading.kind)) return [];
    return [{ at: reading.at, wrong: said === undefined ? readAsUseful(p) : !said }];
  });

/** The newest `RECORD_LENGTH` of them, counted. */
export function recordOf(decided: readonly DecidedPicture[]): JunkRecord {
  const newest = [...decided].sort((a, b) => b.at.localeCompare(a.at)).slice(0, RECORD_LENGTH);
  return { flagged: newest.length, wrong: newest.filter((p) => p.wrong).length };
}

/**
 * Judges the filter, not one version: a new version comes with every 50 marks, which is sooner than
 * twenty pictures are decided, and a record that began again with each could never stop anything. So
 * it is the newest `RECORD_LENGTH` decided pictures of the versions in `line` (`versionLine`: the acting
 * one and those it came from), or of all.
 *
 * Counts only the sample (`isSample`), which is read at its ordinary place whatever the filter said,
 * and only readings that came after the answer. An analyst's answer outranks the reader's: a model
 * reads an ambulance as a photograph of a system. A kind that says little decides nothing by itself.
 */
export const junkRecord = (pictures: readonly Judged[], line?: ReadonlySet<number>): JunkRecord =>
  recordOf(junkDecided(pictures, line));

/**
 * How often the reader sees a system in what analysts hide: 58 of 937 pictures (2027-01-01). Of
 * 117 set-aside pictures it called useful, looked at that day, about 15 were; the rest were ambulances,
 * buses, cartoons and burning factories. So the filter stops when the record is proven over what a
 * filter at its budget would show with that reader, not over the bare budget, which in a
 * replay of the stored readings stopped this good one at the 30th picture.
 */
const READER_FALSE_ALARM = 58 / 937;
export const JUNK_ERROR_BUDGET = SET_ASIDE_ERROR_BUDGET;
export const JUNK_STOP_RATE =
  Math.round((JUNK_ERROR_BUDGET + (1 - JUNK_ERROR_BUDGET) * READER_FALSE_ALARM) * 100) / 100;
export const junkStanding = (r: JunkRecord): FilterStanding =>
  standingFor(r.flagged, r.wrong, JUNK_STOP_RATE);
export const junkBound = (r: JunkRecord) => errorRateUpperBound(r.flagged, r.wrong, 0.95);
/** Most pictures one run sets aside: a ledger row, and its undo, is for no more than these. */
export const MAX_SET_ASIDE = 500;
/** Marks an analyst has given since the last training that start another. */
export const NEEDED_MARKS = 50;
