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
 *    is asked about as the system's specification. The reader's instruction does not mention the
 *    difference: it asks whether the text states the figure, which it does.
 * A "supported" is a false support on all three.
 *
 * Measured only. The kinds are a type of their own, stored under their own names and read by their
 * own query, so no vote, need or bound can count them. Pure.
 */
import { attributeFamily, errorRateUpperBound, type AuditLanguage } from "./audit";
import { catalogNames } from "./catalog-names";
import { cleanReading } from "./claim-reading";
import { MAX_POST_CHARS, textHash } from "./entailment";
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
 * refuse a control: the asked measure's words anywhere in the post, or the claim's own missing
 * where its figure stands. Word ends are written out because \b knows Latin letters only.
 */
const CUE = {
  detection:
    /detect|sensor|sonar|acoustic|camera|виявл|обнаруж|сенсор|датчик|акуст|камер|radar|радар|рлс/iu,
  range: /(?<!\p{L})range|дальн|радіус|радиус|запас ход/iu,
  cruise: /cruis|econom|patrol|крейс|економ|эконом|патрул/iu,
  topSpeed: /(?<!\p{L})max|(?<!\p{L})top(?!\p{L})|up to|макс|(?<!\p{L})до\s+\d/iu,
  length: /length|(?<!\p{L})long(?!\p{L})|довж|длин/iu,
  wingspan: /wing\s*-?span|розмах|размах/iu,
  payload: /payload|carr(?:y|ies)|(?<!\p{L})lift|вантаж|навантаж|нагруз|несе|несёт|несет/iu,
  warhead: /warhead|бойов|боев|(?<!\p{L})бч(?!\p{L})/iu,
  launchWeight:
    /weigh|(?<!\p{L})mass(?!\p{L})|take-?off|mtow|вага|вагою|важ|мас[аоису]|(?<!\p{L})вес(?:а|у|ом|ит|ят)?(?!\p{L})/iu,
} as const;
type Cue = keyof typeof CUE;

/**
 * Pairs that are two measures of one kind of quantity, so the figure alone does not give the error
 * away, and that no reading makes one: detection range asked as range is left out (it is a radar's
 * range), engagement range too (a missile's), as
 * are control range (an FPV drone's reach) and warhead against payload (a loitering munition
 * carries nothing else).
 */
const ASKED_AS: Readonly<
  Record<string, { label: string; semantic: string; own: Cue; asked: Cue }>
> = {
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

/** The part of a quote its figure stands in: "flies at 180 km/h" of "flies at 180 km/h and ...". */
const partWith = (quote: string, figure: number): string =>
  quote
    .split(/[;\n]|,\s|(?<!\p{L})(?:and|with|at|та|і|й|и|с|з|при)(?!\p{L})/iu)
    .find((part) => figuresIn(part).some((n) => near(n, figure))) ?? "";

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
  if (!pair || figure === undefined) return undefined;
  // "A warhead with a mass of 50 kg" filed as the launch weight would be right as the payload.
  if (pair.asked === "payload" && CUE.warhead.test(text)) return undefined;
  if (!CUE[pair.own].test(partWith(c.claim.evidence ?? "", figure))) return undefined;
  // What a sensor or a counter-drone system calls its range is the range it detects or fires at.
  if (pair.semantic === "range.detection" && c.drone.scope && c.drone.scope !== "unmanned")
    return undefined;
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

/** One is the other's variant, or its base. */
const linked = (a: Drone, b: Drone) =>
  a.variantOfId === b.id ||
  b.variantOfId === a.id ||
  !!a.variantIds?.includes(b.id) ||
  !!b.variantIds?.includes(a.id);

/**
 * The letters before a designation's first digit: "Arrow 2" and "Arrow 3" share "arrow". Two at
 * least: an M142 fires the M31, and an "m" makes them no line.
 */
const series = (name: string) => /^(\p{L}{2}[^\d]*?)[\s-]*\d/u.exec(name)?.[1]?.toLowerCase();

/** Two members of one line of systems: variants of one base, or numbered in one series. */
const siblings = (a: Drone, b: Drone) =>
  (!!a.variantOfId && a.variantOfId === b.variantOfId) ||
  (!!series(a.name) && series(a.name) === series(b.name));

/**
 * Whether two entries may be one system, or a system and its variant: merged, linked, sharing a
 * name, or a name of one inside a name of the other ("FP-5" and "FP-5 Flamingo" are one missile).
 * What a base model does is arguably true of its variant, and the reverse.
 */
function maybeOne(a: Drone, b: Drone): boolean {
  if (a.id === b.id || a.mergedInto || b.mergedInto || linked(a, b)) return true;
  const theirs = catalogNames(b).map((n) => ({ key: phoneticKey(n), lower: n.toLowerCase() }));
  return catalogNames(a).some((n) => {
    const key = phoneticKey(n);
    const lower = n.toLowerCase();
    return theirs.some(
      (m) => (key && key === m.key) || lower.includes(m.lower) || m.lower.includes(lower),
    );
  });
}

/** Words that tie two names to one system when nothing else stands between them. */
const TIE =
  /^(?:the|also|known|called|named|dubbed|designated|as|or|aka|a|або|или|він|он|же|відом\p{L}*|известн\p{L}*|як|как|тобто|то|есть)$/iu;

/** Where any of the names stands in the text. */
const places = (lower: string, list: readonly string[], own: boolean) =>
  list.flatMap((n) => {
    const name = n.toLowerCase();
    const out: { start: number; end: number; own: boolean }[] = [];
    for (let i = lower.indexOf(name); i >= 0; i = lower.indexOf(name, i + name.length))
      out.push({ start: i, end: i + name.length, own });
    return out;
  });

/**
 * Whether the post writes two names as one system's: "Geran-2 (Shahed-136)", "X, known as Y". Read
 * from each name to the next one, word by word: one pattern over the whole post could be made to
 * run for minutes by its text, and so could every pair of names.
 */
function writtenAsOne(text: string, a: readonly string[], b: readonly string[]): boolean {
  const lower = text.toLowerCase();
  const all = [...places(lower, a, true), ...places(lower, b, false)].sort(
    (x, y) => x.start - y.start || x.end - y.end,
  );
  return all.some((next, i) => {
    const last = all[i - 1];
    if (!last || last.own === next.own || next.start - last.end > 40) return false;
    const gap = lower.slice(last.end, next.start).replace("a.k.a.", " ");
    if (/[.!?…]\s|\n|\d/.test(gap)) return false;
    return (gap.match(/\p{L}+/gu) ?? []).every((w) => TIE.test(w));
  });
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
 * sibling first: it is the pair the extractor confuses, and the only one that may be told of next to
 * it. An umbrella entry is never asked about, because its variants' figures are arguably its own.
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
  // The entries this post's figure is filed under. Read for the first system that passes the tests before
  // it, since most claims have none. The claim's own entry matters to none of them: what may be that one
  // is left out first.
  let found: readonly Drone[] | undefined;
  const filers = () =>
    (found ??= drones.filter((d) =>
      d.specs.some(
        (s) =>
          s.claims.some((x) => x.sourceId === c.claim.sourceId) &&
          attributeSemantic(s) === semantic &&
          s.claims.some(
            (x) =>
              x.sourceId === c.claim.sourceId &&
              figuresIn(cleanReading(s, x)).some((n) => near(n, figure)),
          ),
      ),
    ));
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
      // The catalogue filing the same figure from this post under it, or under an entry that may be
      // the same system: a shared figure, or an error to be found, and in neither case an answer that is
      // known. "The 450 kg tandem BROACH warhead" was filed under "SCALP EG/Storm Shadow" too, which
      // carries it, and a reader that gave it to SCALP was counted as wrong.
      return !filers().some((f) => maybeOne(d, f));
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
  // A post the reader sees only part of: "not found" would then say nothing.
  if (text.length > MAX_POST_CHARS - 200) return undefined;
  if (kind === "wrong_attribute") return wrongAttribute(c, text);
  if (kind === "named_system") return namedSystem(c, text, drones);
  return oneOff(c, text);
}

/**
 * Answers per kind after which no more are asked. At 100 the rate is known to about ten points. The
 * named system goes on, because its record is to decide something: whether the reader's vote is let
 * through where a sentence names another system (`VOTE_CLOSED` in claim-review.ts). With the two mistakes it
 * had on 2026-12-30 that takes 124 posts, and it had 63.
 */
export const REAL_ERROR_ENOUGH: Readonly<Record<RealErrorKind, number>> = {
  wrong_attribute: 100,
  named_system: 300,
  one_off: 100,
};

/**
 * Which real-error controls one run asks: the kind with the fewest answers first, one per post, no
 * post twice as the same kind, none past REAL_ERROR_ENOUGH. Claims are taken in the order of a
 * hash of their id and `turn`, so what is asked depends neither on how new a post is nor on any
 * answer, and a control no reader answers is not the first one tried in every run.
 */
export function planRealErrors(input: {
  candidates: readonly ControlCandidate[];
  drones: readonly Drone[];
  texts: ReadonlyMap<string, string>;
  /** What has an answer already, of every kind. */
  asked: readonly Pick<RealErrorAnswer, "kind" | "claimId" | "sourceId">[];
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
  const answered = (k: RealErrorKind) => input.asked.filter((a) => a.kind === k);
  const count = new Map(REAL_ERROR_KINDS.map((k) => [k, answered(k).length]));
  // A second question on a post adds an answer and no post, and the record counts posts.
  const claims = new Map(
    REAL_ERROR_KINDS.map((k) => [k, new Set(answered(k).map((a) => a.claimId))]),
  );
  const posts = new Map(
    REAL_ERROR_KINDS.map((k) => [k, new Set(answered(k).map((a) => a.sourceId))]),
  );
  // Where each kind has got to: a claim that gives no control of it is not tried twice in a run.
  const next = new Map(REAL_ERROR_KINDS.map((k) => [k, 0]));
  const picks: { candidate: ControlCandidate; question: RealErrorQuestion }[] = [];
  const draw = (kind: RealErrorKind) => {
    for (let i = next.get(kind)!; i < order.length; i++) {
      const candidate = order[i]!;
      const text = input.texts.get(candidate.claim.sourceId);
      if (!text || used.has(candidate.claim.sourceId)) continue;
      if (
        claims.get(kind)!.has(candidate.claim.id) ||
        posts.get(kind)!.has(candidate.claim.sourceId)
      )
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
    const pick = REAL_ERROR_KINDS.filter((k) => count.get(k)! < REAL_ERROR_ENOUGH[k])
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
  claimId: string;
  /** The post it was asked about: what the record counts. */
  sourceId: string;
  verdict: StoredEntailmentVerdict;
  model: string | null;
}

/**
 * One kind's record, for one reader or for all of them. It counts posts, not answers: the same reader
 * asked twice about one post is wrong twice for one reason, and the bound takes its cases for
 * independent. Two of the three mistakes on another system in the post came from one post.
 */
export interface RealErrorRate {
  /** Answers. */
  asked: number;
  /** Posts where any answer was "supported": the reader took a wrong claim for a right one. */
  supported: number;
  /** Posts with no such answer and at least one that turned the claim down. */
  caught: number;
  /** Posts where no answer decided anything. */
  uncertain: number;
  /** One-sided 95 % upper bound on the share supported, among the posts decided. */
  bound: number;
}

export interface RealErrorSummary extends RealErrorRate {
  kind: RealErrorKind;
  readers: (RealErrorRate & { model: string })[];
}

function rateOf(rows: readonly RealErrorAnswer[]): RealErrorRate {
  const posts = new Map<string, RealErrorAnswer[]>();
  for (const r of rows) posts.set(r.sourceId, [...(posts.get(r.sourceId) ?? []), r]);
  const each = [...posts.values()];
  const wrong = (p: RealErrorAnswer[]) => p.some((r) => r.verdict === "supported");
  const supported = each.filter(wrong).length;
  const caught = each.filter((p) => !wrong(p) && p.some((r) => readerOpposes(r.verdict))).length;
  return {
    asked: rows.length,
    supported,
    caught,
    uncertain: each.length - supported - caught,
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
