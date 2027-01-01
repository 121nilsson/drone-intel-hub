import type { Drone } from "@/entities/drone/types";
import { errorRateUpperBound } from "@/entities/drone/audit";
import {
  SET_ASIDE_ERROR_BUDGET,
  standingFor,
  type Breathe,
  type FilterLimits,
  type FilterStanding,
  type HeldOutResult,
  type PeopleClassifier,
} from "./people-filter";
import { RECORD_LENGTH } from "./junk-filter";
import type { ImageKind, KindCheck, MediaAsset, PictureKind } from "./types";

/**
 * The kind check: a post about a drone also carries the tank it hit, the minister who bought it and the
 * ship it flew from, and all of them landed on the drone's page. This tells which kind of thing a
 * picture shows (a drone, an aircraft or missile, a ground system, a vessel, or no system) and sets it
 * aside on the pages of systems of another kind.
 *
 * Learned from pictures whose kind the app already knows: a reader named an entry their post is filed
 * under, and the catalogue says what kind that entry is. Judged on what analysts said of pictures on
 * a system's page, which no version learns from. Measured 2027-01-01 on a copy of the database: of
 * 1,452 pictures shown on a page where nobody had placed them, 322 were set aside, and none of the 58
 * with an answer in a library of pictures sorted apart from the app belonged there.
 *
 * It says nothing about which system a picture shows. That was tried the same day: of 22 pictures
 * that looked most like known ones of a system their post mentions, 12 showed it. Naming stays with the
 * reader. Pure: the loop is in shared/infra/media/kind-check.server.ts.
 */

/** In the order a version's weights are in. */
export const PICTURE_KINDS: readonly PictureKind[] = [
  "none",
  "drone",
  "aircraft",
  "ground",
  "vessel",
];
type SystemKind = Exclude<PictureKind, "none">;

type Entry = Pick<Drone, "domain" | "scope">;

/**
 * What pictures of an entry may show. Wider than what the entry is: a missile's are often of its
 * launcher or of the aircraft carrying it, and an entry nobody has called unmanned may be a drone.
 */
export function kindsOf(d: Entry): readonly SystemKind[] {
  const unmanned = d.scope === "unmanned";
  switch (d.domain) {
    case "Air":
      if (unmanned) return ["drone"];
      return d.scope ? ["aircraft", "ground"] : ["drone", "aircraft", "ground"];
    case "Land":
      return unmanned ? ["ground"] : ["ground", "aircraft"];
    case "Sea":
      return unmanned ? ["vessel", "drone"] : ["vessel", "aircraft"];
    default:
      return ["drone", "aircraft", "ground", "vessel"];
  }
}

/** The kind a picture of this entry teaches, where the catalogue leaves no doubt about it. */
export function kindTaught(d: Entry): SystemKind | undefined {
  if (d.domain === "Land") return "ground";
  if (d.domain === "Sea") return "vessel";
  if (d.domain !== "Air") return undefined;
  if (d.scope === "unmanned") return "drone";
  // An air-defence system that is filed under Air is as often a launcher as a missile.
  return d.scope === "other" ? "aircraft" : undefined;
}

type Known = Pick<MediaAsset, "reading" | "mark" | "verdicts">;

/** The entry a reader names, unless a second reader struck it. */
export const namedIn = (a: Pick<Known, "reading">): string | undefined =>
  a.reading?.resembles && !a.reading.resembles.withdrawn ? a.reading.resembles.droneId : undefined;

const NO_SYSTEM: readonly ImageKind[] = [
  "people",
  "other",
  "map",
  "document",
  "screenshot",
  "infographic",
];
/** A part or a wreck looks like no system at all, so "no system" says nothing against one. */
const PARTS: readonly ImageKind[] = ["wreckage", "component", "data_plate"];

/** What is known about whose picture it is. The ids are those of the entries readers see. */
export interface FiledPicture extends Known {
  /** The entries its posts are filed under. */
  filed: ReadonlyMap<string, Entry>;
  /** The entry a reader names. */
  named?: string | undefined;
}

/**
 * The kind a picture teaches, or undefined. One an analyst has judged on a system's page teaches
 * nothing: those are what a version is graded on. A reader's name counts only where the post is filed
 * under that entry too: the post's text and the picture then say the same, each read on its own.
 */
export function taughtBy(p: FiledPicture): PictureKind | undefined {
  if (Object.keys(p.verdicts ?? {}).length) return undefined;
  const hidden = !!p.mark && p.mark.value !== "system";
  if (p.named) {
    const entry = p.filed.get(p.named);
    return entry && !hidden ? kindTaught(entry) : undefined;
  }
  if (hidden) return "none";
  return !p.mark && p.reading && NO_SYSTEM.includes(p.reading.kind) ? "none" : undefined;
}

// ---------------------------------------------------------------------------------------------
// The classifier: one softmax over the kinds, kept as one row of weights and its constant per kind.

const KINDS = PICTURE_KINDS.length;
const ROUNDS = 150;
const RATE = 0.02;
const MOMENTUM = 0.9;
const L2 = 0.1;
const FOLDS = 3;
/** The share of pictures of the right kind the threshold sets aside, measured on held-back folds. */
const AIMED_WRONG = 0.03;
/** Fewest pictures of each kind a version is fitted on. */
export const MIN_OF_A_KIND = 30;
/** Most pictures without a system it learns from, the newest: they outnumber the others four to one. */
const MAX_WITHOUT_SYSTEM = 1_000;

/** A picture whose kind is known, with its numbers. */
export interface KindExample {
  id: string;
  storedAt: string;
  kind: PictureKind;
  /** The entry a reader named, when it is known through one. */
  entry?: Entry | undefined;
  vector: Float32Array;
}

/** How likely each kind is, in the order of `PICTURE_KINDS`. */
export function kindShares(weights: Float32Array, vector: Float32Array): number[] {
  const row = weights.length / KINDS;
  const t = PICTURE_KINDS.map((_, k) => {
    let sum = weights[k * row + row - 1]!;
    for (let d = 0; d < row - 1; d++) sum += weights[k * row + d]! * vector[d]!;
    return sum;
  });
  const top = Math.max(...t);
  const e = t.map((x) => Math.exp(x - top));
  const all = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / all);
}

/** How likely the picture shows something a picture of this entry may show. */
export const shareFor = (shares: readonly number[], entry: Entry): number =>
  kindsOf(entry).reduce((sum, k) => sum + shares[PICTURE_KINDS.indexOf(k)]!, 0);

/** What it most likely shows. */
export const likeliest = (shares: readonly number[]): PictureKind =>
  PICTURE_KINDS[shares.indexOf(Math.max(...shares))]!;

/** The picture shows another kind of thing than this entry. */
export const isOtherKind = (
  shares: readonly number[],
  entry: Entry,
  threshold: number,
  reading?: ImageKind,
): boolean =>
  shareFor(shares, entry) < threshold &&
  !(reading && PARTS.includes(reading) && likeliest(shares) === "none");

/**
 * Softmax regression with an L2 penalty on centred numbers, by full-batch gradient descent. A kind
 * with four times the pictures weighs twice as much, not four times.
 */
async function fit(rows: readonly KindExample[], breathe: Breathe): Promise<Float32Array> {
  const D = rows[0]!.vector.length;
  const n = rows.length;
  const mean = new Float64Array(D);
  for (const r of rows) for (let d = 0; d < D; d++) mean[d]! += r.vector[d]! / n;
  let variance = 0;
  for (const r of rows) for (let d = 0; d < D; d++) variance += (r.vector[d]! - mean[d]!) ** 2 / n;
  const scale = 1 / Math.sqrt(variance / D || 1);
  const x = new Float32Array(n * D);
  rows.forEach((r, i) => {
    for (let d = 0; d < D; d++) x[i * D + d] = (r.vector[d]! - mean[d]!) * scale;
  });
  const kind = rows.map((r) => PICTURE_KINDS.indexOf(r.kind));
  const count = PICTURE_KINDS.map((_, k) => kind.filter((y) => y === k).length);
  const weigh = kind.map((y) => 1 / Math.sqrt(count[y]!));
  const all = weigh.reduce((a, b) => a + b, 0);

  // The last number of each row is its constant.
  const R = D + 1;
  const w = new Float64Array(KINDS * R);
  const step = new Float64Array(KINDS * R);
  const ahead = new Float64Array(KINDS * R);
  const grad = new Float64Array(KINDS * R);
  const t = new Float64Array(KINDS);
  for (let round = 0; round < ROUNDS; round++) {
    await breathe();
    for (let j = 0; j < w.length; j++) ahead[j] = w[j]! + MOMENTUM * step[j]!;
    grad.fill(0);
    for (let i = 0; i < n; i++) {
      const at = i * D;
      let top = -Infinity;
      for (let k = 0; k < KINDS; k++) {
        const row = k * R;
        let sum = ahead[row + D]!;
        for (let d = 0; d < D; d++) sum += ahead[row + d]! * x[at + d]!;
        t[k] = sum;
        if (sum > top) top = sum;
      }
      let total = 0;
      for (let k = 0; k < KINDS; k++) total += t[k] = Math.exp(t[k]! - top);
      for (let k = 0; k < KINDS; k++) {
        const err = ((t[k]! / total - (kind[i] === k ? 1 : 0)) * weigh[i]!) / all;
        const row = k * R;
        grad[row + D]! += err;
        for (let d = 0; d < D; d++) grad[row + d]! += err * x[at + d]!;
      }
    }
    for (let j = 0; j < w.length; j++) {
      const shrink = j % R === D ? 0 : L2 * ahead[j]!;
      step[j] = MOMENTUM * step[j]! - RATE * (grad[j]! + shrink);
      w[j]! += step[j]!;
    }
  }
  // Folded into the weights, so a picture is scored on its numbers as they are.
  const out = new Float32Array(KINDS * R);
  for (let k = 0; k < KINDS; k++) {
    let constant = w[k * R + D]!;
    for (let d = 0; d < D; d++) {
      out[k * R + d] = w[k * R + d]! * scale;
      constant -= w[k * R + d]! * scale * mean[d]!;
    }
    out[k * R + D] = constant;
  }
  return out;
}

/** The pictures a version is fitted on: of those without a system, the newest. */
export function kindLessons(examples: readonly KindExample[]): KindExample[] {
  const without = examples
    .filter((e) => e.kind === "none")
    .sort((a, b) => b.storedAt.localeCompare(a.storedAt) || a.id.localeCompare(b.id));
  return [...examples.filter((e) => e.kind !== "none"), ...without.slice(0, MAX_WITHOUT_SYSTEM)];
}

/**
 * Fits a version. The threshold comes from pictures each part-fit had not seen (copies of one
 * photograph in the same fold): the share for their own entry only three in a hundred are below.
 */
export async function trainKinds(
  lessons: readonly KindExample[],
  photoOf: ReadonlyMap<string, string>,
  breathe: Breathe,
): Promise<PeopleClassifier | { refused: string }> {
  const few = PICTURE_KINDS.map(
    (k) => [k, lessons.filter((e) => e.kind === k).length] as const,
  ).filter(([, n]) => n < MIN_OF_A_KIND);
  if (few.length)
    return {
      refused: `too few pictures to learn from: ${few.map(([k, n]) => `${n} ${PICTURES[k]}`).join(", ")}; at least ${MIN_OF_A_KIND} of each kind are needed`,
    };
  const foldOf = (e: KindExample) => parseInt((photoOf.get(e.id) ?? e.id).slice(8, 16), 16) % FOLDS;
  const right: number[] = [];
  for (let k = 0; k < FOLDS; k++) {
    const part = await fit(
      lessons.filter((e) => foldOf(e) !== k),
      breathe,
    );
    for (const e of lessons)
      if (e.entry && foldOf(e) === k) right.push(shareFor(kindShares(part, e.vector), e.entry));
  }
  right.sort((a, b) => a - b);
  const threshold = right[Math.floor(right.length * AIMED_WRONG)]!;
  return { weights: await fit(lessons, breathe), bias: 0, threshold };
}

/** A picture on the page of an entry where it is known whether it belongs. */
export interface KnownPlace {
  vector: Float32Array;
  entry: Entry;
  belongs: boolean;
  reading?: ImageKind | undefined;
}

/** A version's result on known places, in the counts of the other filters: "people" do not belong. */
export function judgeKinds(c: PeopleClassifier, places: readonly KnownPlace[]): HeldOutResult {
  const aside = places.map((p) =>
    isOtherKind(kindShares(c.weights, p.vector), p.entry, c.threshold, p.reading),
  );
  const count = (belongs: boolean, onlyAside: boolean) =>
    places.filter((p, i) => p.belongs === belongs && (!onlyAside || aside[i])).length;
  return {
    people: count(false, false),
    caught: count(false, true),
    others: count(true, false),
    wrong: count(true, true),
    hardware: count(true, false),
    hardwareWrong: count(true, true),
  };
}

/**
 * Looser than the filters that judge a picture for every page. Many pictures an analyst took off a page
 * show another system of the same kind, which is not for this check to find: it found 235 of 385.
 */
export const KIND_LIMITS: FilterLimits = { wrong: 0.06, traded: 0.04, caught: 0.3 };

// ---------------------------------------------------------------------------------------------
// The answer on a picture, and what became of it

/** What a picture is of, in the sentences about it. */
const PICTURES: Record<PictureKind, string> = {
  none: "without a system in it",
  drone: "of a drone",
  aircraft: "of an aircraft or missile",
  ground: "of a ground system",
  vessel: "of a vessel",
};

/** Somebody has said whether the picture belongs on this entry's page: the check has no say there. */
export const isPlaced = (a: Known, entry: string, named = namedIn(a)): boolean =>
  !!a.mark || !!a.verdicts?.[entry] || named === entry;

/** Why it is set aside on a page that answers to these ids, or undefined when it is not. */
export function otherKindOn(
  a: Pick<MediaAsset, "kindCheck"> | undefined,
  ids: ReadonlySet<string>,
): string | undefined {
  const check = a?.kindCheck;
  const on = Object.entries(check?.not ?? {}).filter(([id]) => ids.has(id));
  if (!check || !on.length || on.some(([, s]) => s.released)) return undefined;
  return `The kind check takes this for a picture ${PICTURES[likeliest(check.shares)]}${
    likeliest(check.shares) === "none" ? "" : ", another kind than this system"
  }`;
}

/** The record as the rest of the app may see it: an answer of a version not acting is no answer. */
export function withKindInForce<T extends Pick<MediaAsset, "kindCheck">>(
  asset: T,
  acting: number | null,
): T {
  if (!asset.kindCheck || asset.kindCheck.version === acting) return asset;
  const { kindCheck: _gone, ...rest } = asset;
  return rest as T;
}

/** The answers on every copy of a photograph, as one: each copy knows the posts that carried it. */
export function joinKindChecks(all: readonly KindCheck[]): KindCheck | undefined {
  const [first] = all;
  if (!first || all.length === 1) return first;
  const not: KindCheck["not"] = {};
  for (const c of all)
    for (const [id, s] of Object.entries(c.not)) if (!not[id]?.released) not[id] = s;
  return { ...first, not };
}

/** What became of the pictures set aside before anybody had said whether they belong. */
export interface KindRecord {
  flagged: number;
  wrong: number;
}

/**
 * The newest decided pictures since the check was last stopped or taken back, whichever version set
 * them aside. Decided by what came after: an analyst's thumb on that page, or a reading that names
 * an entry or is of a kind that has no system in it. A reading that names nothing decides nothing. One
 * picture counts once, and as wrong when it belongs on any page it was set aside on.
 */
export function kindRecord(
  pictures: readonly (Known & Pick<MediaAsset, "kindCheck"> & { named?: string | undefined })[],
  since = "",
): KindRecord {
  const decided = pictures.flatMap((p) => {
    const named = p.named ?? namedIn(p);
    const says = Object.entries(p.kindCheck?.not ?? {}).flatMap(([id, s]) => {
      if (s.at < since) return [];
      const thumb = p.verdicts?.[id];
      if (thumb && thumb.at > s.at) return [{ at: thumb.at, wrong: thumb.verdict === "fits" }];
      const r = p.reading;
      if (!r || r.at <= s.at || (!named && !NO_SYSTEM.includes(r.kind))) return [];
      return [{ at: r.at, wrong: named === id }];
    });
    if (!says.length) return [];
    return [
      {
        at: says
          .map((s) => s.at)
          .sort()
          .at(-1)!,
        wrong: says.some((s) => s.wrong),
      },
    ];
  });
  const newest = decided.sort((a, b) => b.at.localeCompare(a.at)).slice(0, RECORD_LENGTH);
  return { flagged: newest.length, wrong: newest.filter((p) => p.wrong).length };
}

export const KIND_STOP_RATE = SET_ASIDE_ERROR_BUDGET;
export const kindStanding = (r: KindRecord): FilterStanding =>
  standingFor(r.flagged, r.wrong, KIND_STOP_RATE);
export const kindBound = (r: KindRecord) => errorRateUpperBound(r.flagged, r.wrong, 0.95);

/** Answers that came in since the last training, of readers and analysts, that start another. */
export const NEEDED_ANSWERS = 200;
