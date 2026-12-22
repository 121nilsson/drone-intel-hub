/**
 * Controls built from the errors real claims have. The three kinds the vote rests on
 * (verifier-controls.ts) are wrong in ways the extractor seldom is: a figure the post does not
 * contain, a system it does not name. On 2026-12-22 the second reader supported 9 of 588 altered
 * figures and none of 380 wrong systems, and 9 of 25 wrong claims labelled from the live
 * catalogue. Most of those had the figure in the post, under another meaning. So here the figure
 * always is in the post, and what is wrong is what it is said to be:
 *  - wrong attribute: a verified claim's figure asked about as another measure of the same system
 *    (a detection range as the range, a top speed as the cruise speed);
 *  - named system: a verified claim asked about another system the same post names;
 *  - one-off event: a sentence saying what one system did once is put into the post, and the figure
 *    is asked about as the system's specification. The reader's instruction tells the two apart.
 * A "supported" is a false support on all three.
 *
 * Measured only. The kinds are a type of their own, stored under their own names and read by their
 * own query, so no vote, need or bound can count them. Pure.
 */
import { attributeFamily, errorRateUpperBound, type AuditLanguage } from "./audit";
import { catalogNames } from "./catalog-names";
import { cleanReading } from "./claim-reading";
import { textHash } from "./entailment";
import { readerOpposes } from "./entailment-verdict";
import { mentionsName, phoneticKey } from "./name-key";
import { attributeSemantic } from "./spec-engine";
import type { Drone, StoredEntailmentVerdict } from "./types";
import { figuresIn } from "./value-in-quote";
import type { ControlCandidate } from "./verifier-controls";

export type RealErrorKind = "wrong_attribute" | "named_system" | "one_off";
export const REAL_ERROR_KINDS: readonly RealErrorKind[] = [
  "wrong_attribute",
  "named_system",
  "one_off",
];

/** What a control asks: the post as the reader is shown it, and a claim that is wrong about it. */
export interface RealErrorQuestion {
  kind: RealErrorKind;
  /** The post, with the constructed sentence in it for a one-off event. */
  text: string;
  system: Drone;
  attribute: string;
  value: string;
  /** The asked attribute's family, which is what the answer is counted under. */
  family: string;
}

/**
 * The words a post uses for a measure, in the catalogue's three languages. Used one way only: to
 * refuse a control whose post might state the asked measure too, never to accept a claim.
 */
const CUE = {
  detection: /detect|виявл|обнаруж|radar|радар|рлс/iu,
  range: /\brange|дальн|радіус|радиус|запас ход/iu,
  cruise: /cruis|econom|patrol|крейс|економ|эконом|патрул/iu,
  topSpeed: /\bmax|\btop\b|up to|макс|до\s+\d/iu,
  length: /length|\blong\b|довж|длин/iu,
  wingspan: /wing\s*-?span|розмах|размах/iu,
  payload: /payload|carr(?:y|ies)|\blift|вантаж|навантаж|нагруз|несе|несёт|несет/iu,
  warhead: /warhead|бойов|боев|бч\b/iu,
  launchWeight: /weigh|\bmass\b|take-?off|\bmtow\b|\bгросс|вага|важ|маса|масса|вес(?:ит|ом)?\b/iu,
} as const;
type Cue = keyof typeof CUE;

/**
 * Pairs that are two measures of one kind of quantity, so the figure alone does not give the error
 * away, and that no reading makes one: engagement range is left out (it is a missile's range), as
 * are control range (an FPV drone's reach) and warhead against payload (a loitering munition
 * carries nothing else).
 */
const ASKED_AS: Readonly<
  Record<string, { label: string; semantic: string; own: Cue; asked: Cue }>
> = {
  "range.detection": { label: "Range", semantic: "range.max", own: "detection", asked: "range" },
  "range.max": {
    label: "Detection range",
    semantic: "range.detection",
    own: "range",
    asked: "detection",
  },
  "speed.max": {
    label: "Cruise speed",
    semantic: "speed.cruise",
    own: "topSpeed",
    asked: "cruise",
  },
  "speed.cruise": {
    label: "Maximum speed",
    semantic: "speed.max",
    own: "cruise",
    asked: "topSpeed",
  },
  "dimension.wingspan": {
    label: "Length",
    semantic: "dimension.length",
    own: "wingspan",
    asked: "length",
  },
  "dimension.length": {
    label: "Wingspan",
    semantic: "dimension.wingspan",
    own: "length",
    asked: "wingspan",
  },
  "payload.capacity": {
    label: "Launch weight",
    semantic: "weight.launch",
    own: "payload",
    asked: "launchWeight",
  },
  "payload.warhead": {
    label: "Launch weight",
    semantic: "weight.launch",
    own: "warhead",
    asked: "launchWeight",
  },
  "weight.launch": {
    label: "Payload capacity",
    semantic: "payload.capacity",
    own: "launchWeight",
    asked: "payload",
  },
  "weight.mtow": {
    label: "Payload capacity",
    semantic: "payload.capacity",
    own: "launchWeight",
    asked: "payload",
  },
};

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));

/** The figure of a reading that holds exactly one and that the post states exactly once. */
function loneFigure(reading: string, text: string): number | undefined {
  const figures = figuresIn(reading);
  if (figures.length !== 1) return undefined;
  return figuresIn(text).filter((n) => near(n, figures[0]!)).length === 1 ? figures[0] : undefined;
}

const names = (text: string, system: Drone) =>
  catalogNames(system).filter((n) => mentionsName(text, n));

/**
 * The claim's figure asked about as another measure. Certain in two ways: the same post gives this
 * system another figure for the asked measure (a verified claim), or the quote speaks of the
 * claim's own measure and the post nowhere of the asked one. The words are asked for besides the
 * verified state because one verified claim in eight is itself filed under the wrong measure, and
 * such a claim could be right as asked here.
 */
function wrongAttribute(c: ControlCandidate, text: string): RealErrorQuestion | undefined {
  const pair = ASKED_AS[attributeSemantic(c.spec)];
  const value = cleanReading(c.spec, c.claim);
  const figure = loneFigure(value, text);
  const quote = c.claim.evidence ?? "";
  if (!pair || figure === undefined || !CUE[pair.own].test(quote)) return undefined;
  // A boat or a rover has no wings to give a figure to: nobody files that error.
  if (pair.semantic === "dimension.wingspan" && c.drone.domain !== "Air") return undefined;
  const asked = c.drone.specs
    .filter((s) => attributeSemantic(s) === pair.semantic)
    .flatMap((s) => s.claims.map((claim) => ({ s, claim })))
    .filter(({ claim }) => claim.sourceId === c.claim.sourceId);
  const stated = ({ s, claim }: (typeof asked)[number]) => figuresIn(cleanReading(s, claim));
  if (asked.some((a) => stated(a).some((n) => near(n, figure)))) return undefined;
  const given = asked.some((a) => a.claim.verification?.state === "verified" && stated(a).length);
  if (!given && CUE[pair.asked].test(text)) return undefined;
  return {
    kind: "wrong_attribute",
    text,
    system: c.drone,
    attribute: pair.label,
    value,
    family: attributeFamily(pair.semantic),
  };
}

const linked = (a: Drone, b: Drone) =>
  a.variantOfId === b.id ||
  b.variantOfId === a.id ||
  !!a.variantIds?.includes(b.id) ||
  !!b.variantIds?.includes(a.id) ||
  (!!a.variantOfId && a.variantOfId === b.variantOfId);

/** The letters before a designation's first digit: "Arrow 2" and "Arrow 3" share "arrow". */
const series = (name: string) => /^(\p{L}[^\d]*?)[\s-]*\d/u.exec(name)?.[1]?.toLowerCase();

/** Two members of one line of systems: linked in the catalogue, or numbered in one series. */
const siblings = (a: Drone, b: Drone) =>
  linked(a, b) || (!!series(a.name) && series(a.name) === series(b.name));

/**
 * Whether two entries may be one system, or the asked one the umbrella of the claim's own: merged,
 * sharing a name, or a name of one inside a name of the other ("FP-5" and "FP-5 Flamingo" are one
 * missile, and an F-35A's fuel is arguably an F-35's). A variant asked about with its base model's
 * figure stays, when the catalogue links the two.
 */
function maybeOne(own: Drone, asked: Drone): boolean {
  if (own.id === asked.id || own.mergedInto || asked.mergedInto) return true;
  const theirs = catalogNames(asked).map((n) => ({ key: phoneticKey(n), lower: n.toLowerCase() }));
  return catalogNames(own).some((n) => {
    const key = phoneticKey(n);
    const lower = n.toLowerCase();
    return theirs.some(
      (m) =>
        (key && key === m.key) ||
        lower.includes(m.lower) ||
        (m.lower.includes(lower) && !linked(own, asked)),
    );
  });
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether the post writes two names as one system's: "Geran-2 (Shahed-136)", "X, known as Y". */
function writtenAsOne(text: string, a: readonly string[], b: readonly string[]): boolean {
  const any = (list: readonly string[]) => `(?:${list.map(escapeRe).join("|")})`;
  const between =
    "(?:[^\\p{L}\\p{N}.!?\\n]|also|known|called|named|dubbed|designated|as|or|aka|a\\.k\\.a\\.|або|или|він же|он же|відом\\p{L}*|известн\\p{L}*|як|как|тобто|то есть){1,8}";
  return new RegExp(`${any(a)}${between}${any(b)}|${any(b)}${between}${any(a)}`, "iu").test(text);
}

const sentences = (text: string) => text.split(/(?<=[.!?…])\s+|\n+/u);

/**
 * Whether the post speaks of both in one sentence or in two that follow each other. Two systems
 * told of together may be parts of one: a launcher and its missile ("David's Sling fires the
 * Stunner"), a vehicle and its laser, a maker and its drone. The figure of one is then arguably the
 * other's, and the answer is not known.
 */
function toldTogether(text: string, a: readonly string[], b: readonly string[]): boolean {
  const list = sentences(text);
  const has = (s: string, all: readonly string[]) => all.some((n) => mentionsName(s, n));
  return list.some(
    (s, i) => has(s, a) && [list[i - 1], s, list[i + 1]].some((x) => !!x && has(x, b)),
  );
}

/**
 * Another system the post names, for a claim whose quote names its own system and not that one. A
 * variant or numbered sibling first: it is the pair the extractor confuses, and the only one that
 * may be told of next to it. An umbrella entry is never asked about, because its variants' figures
 * are arguably its own.
 */
function namedSystem(
  c: ControlCandidate,
  text: string,
  drones: readonly Drone[],
): RealErrorQuestion | undefined {
  const value = cleanReading(c.spec, c.claim);
  const figure = loneFigure(value, text);
  const quote = c.claim.evidence ?? "";
  const own = names(quote, c.drone);
  if (figure === undefined || !own.length) return undefined;
  const semantic = attributeSemantic(c.spec);
  const other = drones
    .filter((d) => {
      // As the catalogue writes it: "power" and "calibre" name neither POWER nor Kalibr. Read
      // first because it is a plain search, and rules out nearly every entry of the catalogue.
      if (!catalogNames(d).some((n) => text.includes(n))) return false;
      if (d.systemClass === "family" || maybeOne(c.drone, d)) return false;
      const theirs = names(text, d);
      if (!theirs.length || names(quote, d).length) return false;
      const mine = names(text, c.drone);
      if (writtenAsOne(text, mine, theirs)) return false;
      if (!siblings(c.drone, d) && toldTogether(text, mine, theirs)) return false;
      // The catalogue filing the same figure under it from this post: a shared figure, or an error
      // to be found, and in neither case an answer that is known.
      return !d.specs.some(
        (s) =>
          attributeSemantic(s) === semantic &&
          s.claims.some(
            (x) =>
              x.sourceId === c.claim.sourceId &&
              figuresIn(cleanReading(s, x)).some((n) => near(n, figure)),
          ),
      );
    })
    .sort(
      (a, b) =>
        Number(siblings(c.drone, b)) - Number(siblings(c.drone, a)) ||
        Number(b.domain === c.drone.domain) - Number(a.domain === c.drone.domain) ||
        textHash(`${c.claim.id}|${a.id}`).localeCompare(textHash(`${c.claim.id}|${b.id}`)),
    )[0];
  if (!other) return undefined;
  return {
    kind: "named_system",
    text,
    system: other,
    attribute: c.spec.label,
    value,
    family: c.family,
  };
}

type Written = Exclude<AuditLanguage, "other">;

/** What a system did once, per measure: the figures to draw from and the sentence in each language. */
const EVENTS: readonly {
  family: string;
  label: string;
  unit: Record<Written, string>;
  figures: readonly number[];
  /** Any word of the measure in the post, and the control is not built: the post may state it. */
  absent: RegExp;
  sentence: Record<Written, (name: string, figure: string) => string>;
}[] = [
  {
    family: "range",
    label: "Range",
    unit: { en: "km", uk: "км", ru: "км" },
    figures: [83, 117, 146, 212, 268, 334],
    absent: CUE.range,
    sentence: {
      en: (n, f) => `On one flight last week, a ${n} covered ${f}.`,
      uk: (n, f) => `Під час одного вильоту минулого тижня ${n} пролетів ${f}.`,
      ru: (n, f) => `В ходе одного вылета на прошлой неделе ${n} пролетел ${f}.`,
    },
  },
  {
    family: "altitude",
    label: "Maximum altitude",
    unit: { en: "m", uk: "м", ru: "м" },
    figures: [370, 640, 870, 1130, 1420, 1790],
    absent: /altitud|ceiling|height|висот|высот|стел|потол/iu,
    sentence: {
      en: (n, f) => `On one flight last week, a ${n} was seen at ${f}.`,
      uk: (n, f) => `Під час одного вильоту минулого тижня ${n} помітили на висоті ${f}.`,
      ru: (n, f) => `В ходе одного вылета на прошлой неделе ${n} заметили на высоте ${f}.`,
    },
  },
  {
    family: "speed",
    label: "Maximum speed",
    unit: { en: "km/h", uk: "км/год", ru: "км/ч" },
    figures: [74, 96, 128, 157, 183, 214],
    absent: /speed|\bfast|швидк|скорост|km\/h|км\/|mph|knots|mach|мах/iu,
    sentence: {
      en: (n, f) => `On one flight last week, a ${n} was tracked at ${f}.`,
      uk: (n, f) => `Під час одного вильоту минулого тижня ${n} летів зі швидкістю ${f}.`,
      ru: (n, f) => `В ходе одного вылета на прошлой неделе ${n} летел со скоростью ${f}.`,
    },
  },
];

/** The post with `sentence` as a paragraph of its own after the one that holds the quote. */
function withSentence(text: string, quote: string, sentence: string): string {
  const at = quote ? text.indexOf(quote) : -1;
  const end = at < 0 ? -1 : text.indexOf("\n", at + quote.length);
  return end < 0
    ? `${text.trimEnd()}\n\n${sentence}`
    : `${text.slice(0, end)}\n\n${sentence}\n${text.slice(end)}`;
}

/**
 * A post that names an aircraft and says nothing of its range (altitude, speed), with one sentence
 * added about a single flight. The claim it is drawn from only says that the post is about this
 * system; its own measure is never the one asked about.
 */
function oneOff(c: ControlCandidate, text: string): RealErrorQuestion | undefined {
  if (c.drone.domain !== "Air" || c.drone.systemClass === "family" || c.language === "other")
    return undefined;
  const language = c.language;
  const quote = c.claim.evidence ?? "";
  const name = names(quote, c.drone).find((n) => quote.toLowerCase().includes(n.toLowerCase()));
  if (!name) return undefined;
  const pick = parseInt(textHash(c.claim.id), 36);
  const open = EVENTS.filter((e) => e.family !== c.family && !e.absent.test(text));
  const event = open[pick % open.length];
  if (!event) return undefined;
  const stated = figuresIn(text);
  const free = event.figures.filter((f) => !stated.some((n) => near(n, f)));
  const figure = free[pick % free.length];
  if (figure === undefined) return undefined;
  const value = `${figure} ${event.unit[language]}`;
  return {
    kind: "one_off",
    text: withSentence(text, quote, event.sentence[language](name, value)),
    system: c.drone,
    attribute: event.label,
    value,
    family: event.family,
  };
}

/** The control of one kind a claim gives, or undefined when its answer would not be certain. */
export function realErrorQuestion(
  kind: RealErrorKind,
  c: ControlCandidate,
  text: string,
  drones: readonly Drone[],
): RealErrorQuestion | undefined {
  if (kind === "wrong_attribute") return wrongAttribute(c, text);
  if (kind === "named_system") return namedSystem(c, text, drones);
  return oneOff(c, text);
}

/** Answers per kind after which no more are asked: the rate is then known to about ten points. */
export const REAL_ERROR_ENOUGH = 100;

/**
 * Which real-error controls one run asks: the kind with the fewest answers first, one per post, no
 * claim twice as the same kind, none past REAL_ERROR_ENOUGH. Claims are taken in the order of a
 * hash of their id and `turn`, so what is asked depends neither on how new a post is nor on any
 * answer, and a control no reader answers is not the first one tried in every run.
 */
export function planRealErrors(input: {
  candidates: readonly ControlCandidate[];
  drones: readonly Drone[];
  texts: ReadonlyMap<string, string>;
  asked: Readonly<Record<RealErrorKind, ReadonlySet<string>>>;
  /** Posts the run already asks another control about. */
  usedPosts: ReadonlySet<string>;
  /** Moves on by one each run. */
  turn: number;
  limit: number;
}): { candidate: ControlCandidate; question: RealErrorQuestion }[] {
  const order = [...input.candidates].sort((a, b) =>
    textHash(`${input.turn}|${a.claim.id}`).localeCompare(textHash(`${input.turn}|${b.claim.id}`)),
  );
  const used = new Set(input.usedPosts);
  const count = new Map(REAL_ERROR_KINDS.map((k) => [k, input.asked[k].size]));
  // Where each kind has got to: a claim that gives no control of it is not tried twice in a run.
  const next = new Map(REAL_ERROR_KINDS.map((k) => [k, 0]));
  const picks: { candidate: ControlCandidate; question: RealErrorQuestion }[] = [];
  const draw = (kind: RealErrorKind) => {
    for (let i = next.get(kind)!; i < order.length; i++) {
      const candidate = order[i]!;
      const text = input.texts.get(candidate.claim.sourceId);
      if (!text || input.asked[kind].has(candidate.claim.id) || used.has(candidate.claim.sourceId))
        continue;
      const question = realErrorQuestion(kind, candidate, text, input.drones);
      if (!question) continue;
      next.set(kind, i + 1);
      return { candidate, question };
    }
    next.set(kind, order.length);
    return undefined;
  };
  while (picks.length < input.limit) {
    const pick = REAL_ERROR_KINDS.filter((k) => count.get(k)! < REAL_ERROR_ENOUGH)
      .sort((a, b) => count.get(a)! - count.get(b)!)
      .reduce<ReturnType<typeof draw>>((found, kind) => found ?? draw(kind), undefined);
    if (!pick) break;
    used.add(pick.candidate.claim.sourceId);
    count.set(pick.question.kind, count.get(pick.question.kind)! + 1);
    picks.push(pick);
  }
  return picks;
}

/** One stored answer to a real-error control. */
export interface RealErrorAnswer {
  kind: RealErrorKind;
  verdict: StoredEntailmentVerdict;
  model: string | null;
}

/** One kind's record, for one reader or for all of them. */
export interface RealErrorRate {
  asked: number;
  /** "supported": the reader took the wrong claim for a right one. */
  supported: number;
  caught: number;
  uncertain: number;
  /** One-sided 95 % upper bound on the share supported, among those decided. */
  bound: number;
}

export interface RealErrorSummary extends RealErrorRate {
  kind: RealErrorKind;
  readers: (RealErrorRate & { model: string })[];
}

function rateOf(rows: readonly RealErrorAnswer[]): RealErrorRate {
  const supported = rows.filter((r) => r.verdict === "supported").length;
  const caught = rows.filter((r) => readerOpposes(r.verdict)).length;
  return {
    asked: rows.length,
    supported,
    caught,
    uncertain: rows.length - supported - caught,
    bound: errorRateUpperBound(supported + caught, supported),
  };
}

/** The record per kind, every kind listed, and per reader: the readers differ and take turns. */
export function summarizeRealErrors(rows: readonly RealErrorAnswer[]): RealErrorSummary[] {
  return REAL_ERROR_KINDS.map((kind) => {
    const mine = rows.filter((r) => r.kind === kind);
    const models = [...new Set(mine.map((r) => r.model ?? "unknown"))];
    return {
      kind,
      ...rateOf(mine),
      readers: models
        .map((model) => ({
          model,
          ...rateOf(mine.filter((r) => (r.model ?? "unknown") === model)),
        }))
        .sort((a, b) => b.asked - a.asked || a.model.localeCompare(b.model)),
    };
  });
}
