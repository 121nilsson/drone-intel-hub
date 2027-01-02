import { binomialUpperTail, errorRateUpperBound } from "@/entities/drone/audit";
import { isFlatHash, SAME_PHOTO_BITS } from "./phash";
import { NOT_A_SIGHTING, type MediaAsset, type PeopleScreen } from "./types";

/**
 * The people filter: tells a picture of people (a minister, a press conference, a portrait) from
 * the rest before a reader has looked at it, so it can be set aside on the systems' pages and read
 * last. A small local image model turns a picture into 512 numbers; what is here is the classifier
 * on top of them, how it is fitted, who decides whether a new version may act, and when one is
 * stopped. Pure: the loops are in shared/infra/media/people-filter.server.ts and
 * people-filter-training.server.ts.
 */

/** The image model behind the numbers. Another model or another way to run it is another name. */
export const IMAGE_VECTOR_MODEL = "clip-vit-b32-u8/ort-web-1.31.1";
export const VECTOR_LENGTH = 512;
/** Side of the square the model sees. */
export const VECTOR_IMAGE_SIDE = 224;

export interface PeopleClassifier {
  weights: Float32Array;
  bias: number;
  /** A score above this is a picture of people. */
  threshold: number;
}

export function scoreOf(c: PeopleClassifier, vector: Float32Array): number {
  let t = c.bias;
  for (let i = 0; i < c.weights.length; i++) t += c.weights[i]! * vector[i]!;
  return t;
}

/**
 * One flagged picture in five is read at its ordinary place in the queue instead of last, so what
 * the filter gets wrong keeps being measured. Drawn from the picture's own name: nothing about the
 * picture or its score decides it.
 */
export const isSample = (assetId: string) => parseInt(assetId.slice(-8), 16) % 5 === 0;

type Known = Pick<MediaAsset, "reading" | "mark" | "verdicts">;

/** An analyst linked it to a system. */
export const isLinked = (a: Pick<Known, "verdicts">) =>
  Object.values(a.verdicts ?? {}).some((v) => v.verdict === "fits");

/** Nobody has said what the picture is: no reader, no mark on it, no link to a system. */
export const isUnsaid = (a: Known) => !a.reading && !a.mark && !isLinked(a);

/** Set aside by the filter now: flagged, not brought back, and nobody has said what it is. */
export function screenedOut(a: (Known & Pick<MediaAsset, "screen">) | undefined): boolean {
  return !!a?.screen?.people && !a.screen.released && isUnsaid(a);
}

/**
 * The record as the rest of the app may see it: a flag from another version than the one acting is
 * no flag. Null: no version acts (the switch is off, or the version was stopped).
 */
export function withScreenInForce<T extends Pick<MediaAsset, "screen">>(
  asset: T,
  acting: number | null,
): T {
  if (!asset.screen || asset.screen.version === acting) return asset;
  const { screen: _gone, ...rest } = asset;
  return rest as T;
}

// ---------------------------------------------------------------------------------------------
// What a picture is, according to somebody else than the filter

/**
 * What an analyst said the picture is, when that answers whether it is one of people. "Not relevant"
 * only takes it off the pages.
 */
const saidKind = (a: Known) => (a.mark?.value === "irrelevant" ? undefined : a.mark?.value);

/** The answer the filter learns from is an analyst's own: a mark that says what it is, or a link. */
export const isAnalystsAnswer = (a: Known) => !!saidKind(a) || isLinked(a);

/**
 * Whether the picture is one of people, or undefined when nobody has said. The analyst's mark
 * outranks the reader, except "not relevant", which leaves the reader's answer as it is. "People" on
 * a map or a document teaches nothing: before there was a "not relevant", it was how one was hidden.
 * Neither does a reading of people that also names a system: a soldier
 * holding a drone is a picture of both.
 */
export function peopleLabel(a: Known): boolean | undefined {
  const said = saidKind(a);
  if (said === "system" || (!said && isLinked(a))) return false;
  const r = a.reading;
  if (said === "hide")
    return r && (NOT_A_SIGHTING.includes(r.kind) || r.kind === "other") ? undefined : true;
  if (!r) return undefined;
  if (r.kind !== "people") return false;
  return r.resembles && !r.resembles.withdrawn ? undefined : true;
}

const SHOWS_HARDWARE = new Set([
  "system_photo",
  "wreckage",
  "component",
  "data_plate",
  "launch_or_flight",
  "factory",
  "render",
]);
/** Whether a picture that is not of people shows a system or a part of one: the costly mistake. */
export const showsHardware = (a: Known) =>
  a.mark?.value === "system" || isLinked(a) || (!!a.reading && SHOWS_HARDWARE.has(a.reading.kind));

/** A picture of people it let through, or one of something else it took for people. */
export type FilterMistake = "missed" | "wrong";

/**
 * What the filter got wrong about a picture whose answer is known, or undefined when it was right or
 * nobody has said. People with a system in the picture should have been left where they were.
 */
export function mistakeOf(a: Known, calledPeople: boolean): FilterMistake | undefined {
  const people = peopleLabel(a);
  if (people === undefined)
    return calledPeople && a.reading?.kind === "people" ? "wrong" : undefined;
  if (people === calledPeople) return undefined;
  return people ? "missed" : "wrong";
}

// ---------------------------------------------------------------------------------------------
// Training

/** A picture whose answer is known, with the numbers the image model gave it. */
export interface LabelledPicture {
  id: string;
  phash?: string | undefined;
  storedAt: string;
  people: boolean;
  hardware: boolean;
  /** The answer is an analyst's own. */
  byAnalyst: boolean;
  vector: Float32Array;
}

// Thousands of pictures are compared pairwise here, so a hash is two numbers instead of a string.
type HashBits = readonly [number, number];
const hashBits = (h: string): HashBits => [
  parseInt(h.slice(0, 8), 16) | 0,
  parseInt(h.slice(8), 16) | 0,
];
const ones = (v: number) => {
  const a = v - ((v >>> 1) & 0x55555555);
  const b = (a & 0x33333333) + ((a >>> 2) & 0x33333333);
  return (((b + (b >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};
const bitsApart = (a: HashBits, b: HashBits) => ones(a[0] ^ b[0]) + ones(a[1] ^ b[1]);

/**
 * Whether a model has said the picture is a photograph. Only then may what is done to it reach another
 * picture by its hash: cards and maps made from one template have the same hash with other contents.
 */
export const isPhotograph = (a: Pick<MediaAsset, "reading" | "screen">): boolean =>
  a.reading ? !NOT_A_SIGHTING.includes(a.reading.kind) : !!a.screen?.people;

/** One picture in this many is held out: no version is ever fitted on it. */
const HELD_OUT_EVERY = 5;

/** A picture there is a record of, also one whose file is gone. */
export type StoredPicture = Pick<LabelledPicture, "id" | "phash" | "storedAt">;

/** Pictures looked up between two pauses. */
const PHOTOS_AT_ONCE = 200;

/**
 * Splits the pictures into those a version may learn from and those it is judged on. Copies of one
 * photograph stay together, and the side is drawn from the name of the oldest of them. The oldest is
 * looked for in `records`, every picture ever stored, whatever is known about it: records are never
 * deleted and new ones are newer, so a picture keeps its side for good.
 */
export async function splitPictures<T extends StoredPicture>(
  all: readonly T[],
  records: readonly StoredPicture[],
  breathe: Breathe,
): Promise<{
  train: T[];
  heldOut: T[];
  /** The photograph each picture is a copy of, by the name of its oldest copy. */
  photoOf: Map<string, string>;
}> {
  const oldestFirst = [
    ...new Map<string, StoredPicture>([...all, ...records].map((p) => [p.id, p])).values(),
  ].sort((a, b) => a.storedAt.localeCompare(b.storedAt) || a.id.localeCompare(b.id));
  const firsts: { id: string; hash: HashBits }[] = [];
  const photoOf = new Map<string, string>();
  for (const [i, p] of oldestFirst.entries()) {
    if (i % PHOTOS_AT_ONCE === 0) await breathe();
    const hash = p.phash && !isFlatHash(p.phash) ? hashBits(p.phash) : undefined;
    const first = hash && firsts.find((f) => bitsApart(f.hash, hash) <= SAME_PHOTO_BITS);
    if (hash && !first) firsts.push({ id: p.id, hash });
    photoOf.set(p.id, first?.id ?? p.id);
  }
  const train: T[] = [];
  const heldOut: T[] = [];
  for (const p of all)
    (parseInt(photoOf.get(p.id)!.slice(0, 8), 16) % HELD_OUT_EVERY === 0 ? heldOut : train).push(p);
  return { train, heldOut, photoOf };
}

const ROUNDS = 250;
const RATE = 0.02;
const MOMENTUM = 0.9;
const L2 = 0.1;
const FOLDS = 5;
/** The share of other pictures the threshold lets through as people, measured on held-back folds. */
const AIMED_FALSE_RATE = 0.01;

/** Called between short stretches of arithmetic, so the server can answer and the CPU can rest. */
export type Breathe = () => Promise<void>;

/** Logistic regression with an L2 penalty on centred numbers, by full-batch gradient descent. */
async function fit(
  rows: readonly LabelledPicture[],
  breathe: Breathe,
): Promise<{ weights: Float32Array; bias: number }> {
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
  const w = new Float64Array(D);
  const step = new Float64Array(D);
  const ahead = new Float64Array(D);
  const grad = new Float64Array(D);
  let b = 0;
  let bStep = 0;
  for (let round = 0; round < ROUNDS; round++) {
    await breathe();
    for (let d = 0; d < D; d++) ahead[d] = w[d]! + MOMENTUM * step[d]!;
    const bAhead = b + MOMENTUM * bStep;
    grad.fill(0);
    let bGrad = 0;
    for (let i = 0; i < n; i++) {
      const at = i * D;
      let t = bAhead;
      for (let d = 0; d < D; d++) t += ahead[d]! * x[at + d]!;
      const err = (1 / (1 + Math.exp(-t)) - (rows[i]!.people ? 1 : 0)) / n;
      bGrad += err;
      for (let d = 0; d < D; d++) grad[d]! += err * x[at + d]!;
    }
    for (let d = 0; d < D; d++) {
      step[d] = MOMENTUM * step[d]! - RATE * (grad[d]! + L2 * ahead[d]!);
      w[d]! += step[d]!;
    }
    bStep = MOMENTUM * bStep - RATE * bGrad;
    b += bStep;
  }
  // Folded into the weights, so scoring a picture is one sum of products.
  let bias = b;
  const weights = new Float32Array(D);
  for (let d = 0; d < D; d++) {
    weights[d] = w[d]! * scale;
    bias -= w[d]! * scale * mean[d]!;
  }
  return { weights, bias };
}

/** What a filter looks for, in the reasons it gives: the junk filter asks another question. */
export interface FilterWords {
  /** "of people": the pictures it is to find. */
  found: string;
  /** "people": what it calls one. */
  called: string;
}
export const PEOPLE_WORDS: FilterWords = { found: "of people", called: "people" };

/** Fewest pictures of each kind a version is fitted on. */
export const MIN_TRAIN_PEOPLE = 40;
export const MIN_TRAIN_OTHERS = 200;

/**
 * Fits a version. The threshold comes from pictures each part-fit had not seen (five folds, copies
 * of one photograph in the same fold): the score only one in a hundred other pictures is above.
 */
export async function trainClassifier(
  train: readonly LabelledPicture[],
  photoOf: ReadonlyMap<string, string>,
  breathe: Breathe,
  words: FilterWords = PEOPLE_WORDS,
): Promise<PeopleClassifier | { refused: string }> {
  const people = train.filter((p) => p.people).length;
  if (people < MIN_TRAIN_PEOPLE || train.length - people < MIN_TRAIN_OTHERS)
    return {
      refused: `too few pictures to learn from: ${people} ${words.found} and ${train.length - people} others, at least ${MIN_TRAIN_PEOPLE} and ${MIN_TRAIN_OTHERS} are needed`,
    };
  const foldOf = (p: LabelledPicture) =>
    parseInt((photoOf.get(p.id) ?? p.id).slice(8, 16), 16) % FOLDS;
  const others: number[] = [];
  for (let k = 0; k < FOLDS; k++) {
    const part = await fit(
      train.filter((p) => foldOf(p) !== k),
      breathe,
    );
    for (const p of train)
      if (!p.people && foldOf(p) === k) others.push(scoreOf({ ...part, threshold: 0 }, p.vector));
  }
  others.sort((a, b) => b - a);
  const threshold = others[Math.floor(others.length * AIMED_FALSE_RATE)]!;
  return { ...(await fit(train, breathe)), threshold };
}

// ---------------------------------------------------------------------------------------------
// Judging a version

/** A version's result on the held-out pictures. */
export interface HeldOutResult {
  people: number;
  caught: number;
  others: number;
  /** Other pictures it calls people. */
  wrong: number;
  hardware: number;
  /** Of those, pictures of a system or a part of one. */
  hardwareWrong: number;
}

export function judge(c: PeopleClassifier, heldOut: readonly LabelledPicture[]): HeldOutResult {
  const r: HeldOutResult = {
    people: 0,
    caught: 0,
    others: 0,
    wrong: 0,
    hardware: 0,
    hardwareWrong: 0,
  };
  for (const p of heldOut) {
    const flagged = scoreOf(c, p.vector) > c.threshold;
    if (p.people) {
      r.people++;
      if (flagged) r.caught++;
      continue;
    }
    r.others++;
    if (p.hardware) r.hardware++;
    if (!flagged) continue;
    r.wrong++;
    if (p.hardware) r.hardwareWrong++;
  }
  return r;
}

export const MIN_HELD_OUT_PEOPLE = 20;
export const MIN_HELD_OUT_OTHERS = 100;
/** A version that calls more of the other pictures people than this never acts. */
export const MAX_HELD_OUT_WRONG = 0.03;
/** A version that finds fewer of the pictures of people than this is not worth acting. */
export const MIN_HELD_OUT_CAUGHT = 0.5;

/**
 * What one more mistake than the acting version has to buy, in pictures of people found. A mistake
 * costs more than a find is worth: it puts a system last, where a miss leaves one picture too many.
 */
export const FINDS_PER_EXTRA_WRONG = 3;
/**
 * The mistakes a version may make and still be let past one that makes fewer: the share its
 * threshold aims at. Versions are compared each with the last, so without this limit the mistakes
 * could climb night by night to `MAX_HELD_OUT_WRONG`.
 */
export const MAX_TRADED_WRONG = AIMED_FALSE_RATE;

/** The three limits above, for a filter that has others. */
export interface FilterLimits {
  wrong: number;
  traded: number;
  caught: number;
}
const PEOPLE_LIMITS: FilterLimits = {
  wrong: MAX_HELD_OUT_WRONG,
  traded: MAX_TRADED_WRONG,
  caught: MIN_HELD_OUT_CAUGHT,
};

/**
 * Whether a new version may replace the acting one, on the same held-out pictures: it finds at least
 * as many and gets no more wrong, or what it gets wrong beyond that is paid for in finds. A version
 * stopped for its mistakes has to be beaten, not equalled, and nothing buys more mistakes than it made.
 */
export function mayReplace(
  candidate: HeldOutResult,
  rival: { result: HeldOutResult; stopped: boolean } | null,
  words: FilterWords = PEOPLE_WORDS,
  limits: FilterLimits = PEOPLE_LIMITS,
): { ok: boolean; reason: string } {
  const says = (r: HeldOutResult) =>
    `finds ${r.caught} of ${r.people} pictures ${words.found} and calls ${r.wrong} of ${r.others} other pictures ${words.called}`;
  if (candidate.people < MIN_HELD_OUT_PEOPLE || candidate.others < MIN_HELD_OUT_OTHERS)
    return {
      ok: false,
      reason: `too few held-out pictures to tell: ${candidate.people} ${words.found} and ${candidate.others} others`,
    };
  if (candidate.wrong / candidate.others > limits.wrong)
    return { ok: false, reason: `too many mistakes: ${says(candidate)}` };
  if (candidate.caught / candidate.people < limits.caught)
    return { ok: false, reason: `finds too little: ${says(candidate)}` };
  if (!rival) return { ok: true, reason: `${says(candidate)}; no version was acting` };
  const { result, stopped } = rival;
  const compared = `${says(candidate)}; the ${stopped ? "stopped" : "acting"} version ${says(result)}`;
  const extraWrong = Math.max(0, candidate.wrong - result.wrong);
  const paidFor =
    extraWrong === 0 ||
    (!stopped &&
      candidate.wrong / candidate.others <= limits.traded &&
      candidate.caught - result.caught >= extraWrong * FINDS_PER_EXTRA_WRONG);
  const notWorse = candidate.caught >= result.caught && paidFor;
  const better = candidate.wrong < result.wrong || candidate.caught > result.caught;
  return { ok: notWorse && (better || !stopped), reason: compared };
}

// ---------------------------------------------------------------------------------------------
// Judging the acting version on what came in after it

/**
 * The versions whose answers a filter's record counts: the acting one and those it came from, each
 * replacing the last. A stop begins the line again. Going back to the version before takes the
 * withdrawn one out of it, so its mistakes are not held against the one that acts again, which keeps
 * its own. `versions` are the newest; a line longer than they reach is cut there.
 */
export function versionLine<V extends { version: number; state: string; replaces: number | null }>(
  versions: readonly V[],
): V[] {
  const byNumber = new Map(versions.map((v) => [v.version, v]));
  const line: V[] = [];
  let at = versions.find((v) => v.state === "acting");
  while (at && !line.includes(at)) {
    line.push(at);
    at = at.replaces === null ? undefined : byNumber.get(at.replaces);
  }
  return line;
}
/** Versions `versionLine` is given: a hundred decided pictures never go back further. */
export const VERSIONS_BACK = 200;

/** The share of set-aside pictures that may turn out to be something else. */
export const SET_ASIDE_ERROR_BUDGET = 0.1;
export const MIN_DECIDED = 20;
const CONFIDENCE = 0.95;

/** What became of the pictures a version judged before anybody had said what they were. */
export interface FieldRecord {
  /** Flagged pictures of the sample the reader has answered for since, and those not of people. */
  flagged: number;
  wrong: number;
  hardwareWrong: number;
  /** Pictures of the sample not flagged, answered for since, and those that were of people. */
  passed: number;
  missed: number;
}

export type FilterStanding = "too few to tell" | "within budget" | "over budget" | "not decided";

type Screened = Known & { id: string; screen?: PeopleScreen | undefined };

/** A picture somebody has decided since a filter took it, and whether the filter was wrong. */
export interface DecidedPicture {
  at: string;
  wrong: boolean;
}

/** What is known since of a picture of the sample, or undefined while nothing decides it. */
function answeredSince(p: Screened): { at: string; people: boolean | undefined } | undefined {
  if (!isSample(p.id) || !p.screen || !p.reading || p.reading.at <= p.screen.at) return undefined;
  const people = peopleLabel(p);
  return people === undefined && p.reading.kind !== "people"
    ? undefined
    : { at: p.reading.at, people };
}

/** The flagged pictures of the sample that have been decided since, of every version. */
export const peopleDecided = (pictures: readonly Screened[]): DecidedPicture[] =>
  pictures.flatMap((p) => {
    const known = p.screen?.people ? answeredSince(p) : undefined;
    return known ? [{ at: known.at, wrong: !known.people }] : [];
  });

/**
 * Counts only the sample (`isSample`), and there only pictures the reader has answered for: those
 * are read at their ordinary place whatever the filter or an analyst said of them. Among the rest a
 * mistake is read sooner than a hit, because marking it as a system moves it forward, and a version that is right
 * would be counted as wrong. Where both have answered, the analyst's answer holds.
 */
export function fieldRecord(
  pictures: readonly Screened[],
  version: number,
  /** When the version began to act: a version put back in use is not judged on what it did before. */
  since = "",
): FieldRecord {
  const r: FieldRecord = { flagged: 0, wrong: 0, hardwareWrong: 0, passed: 0, missed: 0 };
  for (const p of pictures) {
    const known = answeredSince(p);
    if (!known || p.screen?.version !== version || known.at <= since) continue;
    const { people } = known;
    if (!p.screen.people) {
      r.passed++;
      if (people) r.missed++;
      continue;
    }
    r.flagged++;
    // People with a system in the picture: the filter should have left it, so it is a mistake.
    if (people) continue;
    r.wrong++;
    if (people === undefined || showsHardware(p)) r.hardwareWrong++;
  }
  return r;
}

/** The highest share of mistakes the record still allows, at 95 %. */
export const wrongBound = (r: FieldRecord) => errorRateUpperBound(r.flagged, r.wrong, CONFIDENCE);

/** What `wrong` mistakes among `flagged` decided pictures prove about the budget. */
export function standingFor(
  flagged: number,
  wrong: number,
  budget = SET_ASIDE_ERROR_BUDGET,
): FilterStanding {
  if (flagged < MIN_DECIDED) return "too few to tell";
  if (binomialUpperTail(flagged, wrong, budget) < 1 - CONFIDENCE) return "over budget";
  return errorRateUpperBound(flagged, wrong, CONFIDENCE) <= budget
    ? "within budget"
    : "not decided";
}
export const standingOf = (r: FieldRecord): FilterStanding => standingFor(r.flagged, r.wrong);
