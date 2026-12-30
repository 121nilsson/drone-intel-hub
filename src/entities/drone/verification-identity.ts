import { carriedFigure, munitionsOwnFigure } from "./carried-figure";
import { catalogNames } from "./catalog-names";
import { inflectedNumbered, mentionsName, phoneticText } from "./name-key";
import type { Drone, SpecClaim, VerificationCheck } from "./types";
import { check } from "./verification-check";
import { namesakeIn } from "./verification-namesake";
import type { VerifierRule } from "./verification-rules";
import {
  bringsInAnother,
  figureOfAnother,
  headsForeignList,
  lowerCaseWords,
  namedAsObject,
  namedOnlyBeside,
  namesForeignSubject,
  onlyYardstick,
} from "./verification-foreign";
import { ordinaryNames, type OrdinaryNames } from "./verification-ordinary";
import {
  evidencePassagesWithContext,
  fold,
  rawSentencesOf,
  sentencesOf,
  type PassageWithContext,
} from "./verification-evidence";
import { introducesSubject } from "./verification-subject";

/** A name distinctive enough to contradict this claim when it, and not the drone, is named. */
const distinctive = (name: string) => name.trim().length >= 4 || /\d/.test(name);

const LIST_OR_TABLE_PREFIX = /^(?:[-*•–—|]+\s*|\d+[.)]\s*)+/;

/**
 * Words that open a sentence about the system named just before it. Matched at the start of the
 * passage (after optional list/table markers), on a token boundary, so "item" and "itself" do not
 * count; the hyphen is excluded too, so "it-136" is a name, not a pronoun.
 */
const PRONOUN_CONTINUATION =
  /^(?:it|its|it's|this|these|they|their|the drone|the uav|the missile|the system|the aircraft|the munition|the platform|the vehicle|він|вона|воно|вони|цей|ця|це|ці|його|її|їх|он|она|оно|они|этот|эта|это|эти|его|её|ее|их)(?![\p{L}\p{N}_-])/u;

/**
 * Specification and passive attribute phrases that open a line or sentence about the system
 * introduced above, when followed by a colon/table separator or a measurement digit.
 */
const SPEC_CONTINUATION =
  /^(?:range|speed|payload|weight|mass|wingspan|length|ceiling|endurance|altitude|warhead|maximum|max|cruising|cruise|operational|the operational|service|flight|takeoff|combat|effective|top|дальность|скорость|потолок|радиус|масса|вес|размах|длина|продолжительность|высота|боевая|максимальная|крейсерская|операционная|рабочая|дальність|швидкість|стеля|радіус|маса|вага|розмах|довжина|тривалість|висота|бойова|максимальна|крейсерська|операційна|робоча)(?![\p{L}\p{N}_-])(?:\s*[:|—–]|\s+(?:[^.!?\n]*?[:|—–]|[^.!?\n]*?\d))/u;

/** A bullet or markdown table line carrying a `Key: Value` or `| Key | Value |` pair. */
const LIST_SPEC_ROW = /^(?:[-*•–—]+\s*[^.!?\n]{1,60}:\s*|\|\s*[^|]+\|\s*[^|]+\|)/u;

/** A column that only says the unit of the value beside it. */
const UNIT_CELL =
  /^\s*(?:km|km\/h|m\/s|kg|g|m|cm|mm|ft|in|mi|mph|lbs?|h|hrs?|min|s|kw|w|mach|км|км\/год|км\/ч|м\/с|кг|г|м|см|мм|год|ч|хв|мин|квт)\.?\s*$/iu;

/**
 * A table row with more than one value: "| range | 1,500 km | 900 km |". The columns are different
 * systems or versions, and the heading that says which is another row, so no sentence before it can.
 */
const severalColumns = (passage: string): boolean =>
  passage.startsWith("|") &&
  passage
    .split("|")
    .slice(2)
    .filter((cell) => cell.trim() && !UNIT_CELL.test(cell)).length > 1;

const SPEC_SUBHEADER =
  /^(?:#+\s*)?(?:technical\s+)?(?:specs|specifications|parameters|characteristics|performance|dimensions|data|overview|key\s+specs|технічні\s+характеристики|технические\s+характеристики|характеристики|ттх|параметри|параметры)\s*:?$/u;

/** "Another drone", "an unidentified missile", "інший дрон": a second subject by its own words. */
const OTHER_SUBJECT =
  /(?:^|\s)(?:another|other|second|unknown|unidentified|enemy|rival|інш\p{L}*|друг\p{L}*)(?:\s+[\p{L}\p{N}-]+){0,2}\s+(?:drone|uav|system|missile|aircraft|munition|дрон|бпла|система|беспилотник|ракета)(?![\p{L}\p{N}_-])/u;

/** What may stand before a sentence's first word: a bullet, a dash, a quote, a bracket, a heading. */
const LEAD = /^[\s"'«»“”„‘’([>#•*|–—-]*/u;

/**
 * Openers that turn to something else: a shift word, or a comparison. A comparison names what it
 * compares with, but often by a name the catalogue does not hold or holds as too short to count
 * ("For comparison, the Tyr has a range of 56 km"). "Unlike its predecessor, it has ..." is about
 * this system and is held too: telling it from "Unlike the Tyr with its 56 km range, it is slow"
 * needs more than the words after the comma, and a held figure only waits for the second reader.
 */
const SHIFT_OPENER =
  /^(?:meanwhile|separately|elsewhere|for comparison|by comparison|in comparison|by contrast|in contrast|unlike|compared (?:with|to)|as opposed to|тим часом|між тим|для порівняння|на відміну від|порівняно (?:з|із|зі)|[ув] порівнянні (?:з|із|зі)|между тем|для сравнения|в отличи[ие] от|по сравнению со?|в сравнении со?)(?![\p{L}\p{N}_-])/u;

/** Whether a folded sentence turns to a subject other than the one before it, by its words alone. */
function disqualifyingShift(sentence: string): boolean {
  return OTHER_SUBJECT.test(sentence) || SHIFT_OPENER.test(sentence.replace(LEAD, ""));
}

/**
 * Whether a sentence turns away from the system the claim is filed under: a shift word
 * ("Meanwhile ...", "Another drone ...") or a subject the catalogue cannot see ("A new missile was
 * shown", "Iran also unveiled the Shahed-238"). What every identity path that passes a sentence
 * naming no system must not cross.
 */
// Keyed by the entry's names, which catalogNames hands out anew when they change.
const shiftCache = new WeakMap<readonly string[], Map<string, boolean>>();

function shiftsSubject(sentence: string, drone: Drone, catalog: readonly Drone[]): boolean {
  if (disqualifyingShift(sentence)) return true;
  const names = catalogNames(selfOf(drone, catalog));
  let bySentence = shiftCache.get(names);
  if (!bySentence) shiftCache.set(names, (bySentence = new Map()));
  const hit = bySentence.get(sentence);
  if (hit !== undefined) return hit;
  const shifts = introducesSubject(sentence, names);
  if (bySentence.size >= MAX_SCANS) bySentence.clear();
  bySentence.set(sentence, shifts);
  return shifts;
}

/** A post's sentences folded and as written, index for index, and its lower-case words. */
interface PostSentences {
  parts: readonly string[];
  written: readonly string[];
  lowerCase: ReadonlySet<string>;
}

/**
 * Whether sentence `k` of the post is about something it names that is not this system: it gives that
 * a property, brings it in as an object ("the army received the Zarnitsa"), or names this system only
 * as what the other is measured against or aimed at.
 */
function foreignAt(
  post: PostSentences | undefined,
  k: number,
  drone: Drone,
  catalog: readonly Drone[],
): boolean {
  const s = post?.written[k];
  if (s === undefined) return false;
  const names = catalogNames(selfOf(drone, catalog));
  return (
    namesForeignSubject(s, names, post!.lowerCase) ||
    headsForeignList(s, post!.written[k + 1], names, post!.lowerCase) ||
    namedAsObject(s, names) ||
    bringsInAnother(s, names)
  );
}

/** The same for the sentences a passage spans. */
const foreignPassage = (
  post: PostSentences | undefined,
  p: PassageWithContext,
  drone: Drone,
  catalog: readonly Drone[],
) =>
  !!p.at &&
  Array.from({ length: p.at.sentences }, (_, i) => p.at!.index + i).some((k) =>
    foreignAt(post, k, drone, catalog),
  );

const ATTRIBUTE_OPENER =
  /^(?:equipped|powered|armed|fitted|built|designed|launched|operated|capable|features?|carries|uses|weighs|flies|reaches|has|оснащ\p{L}*|обладнан\p{L}*|має|несет|имеет|оборудован\p{L}*)(?![\p{L}\p{N}_-])/u;

const MEASUREMENT =
  /\d\s*(?:km\/h|m\/s|km|m|kg|g|mm|cm|min|hr|hrs|hours?|h|mhz|ghz|км\/год|км\/ч|м\/с|км|м|кг|г|мм|см|хв|мин|год|ч)(?![\p{L}\p{N}_-])/u;

const MAX_PROSE_STEPS = 4;
const MAX_LIST_STEPS = 8;

const isListOrTableLine = (sentence: string) => /^(?:[-*•|]|\d+[.)]\s)/u.test(sentence);

function isContinuation(passage: string): boolean {
  if (LIST_SPEC_ROW.test(passage)) return true;
  const body = passage.replace(LIST_OR_TABLE_PREFIX, "");
  return PRONOUN_CONTINUATION.test(body) || SPEC_CONTINUATION.test(body);
}

function isWalkableIntermediate(sentence: string): boolean {
  if (disqualifyingShift(sentence)) return false;
  if (isContinuation(sentence) || isListOrTableLine(sentence) || SPEC_SUBHEADER.test(sentence))
    return true;
  return ATTRIBUTE_OPENER.test(sentence) || MEASUREMENT.test(sentence);
}

export type AntecedentBlockReason =
  | "not_continuation"
  | "no_preceding"
  | "competitor"
  | "disqualifying_shift"
  | "non_walkable"
  | "distance_limit";

type AntecedentResult =
  | {
      resolved: true;
      steps: number;
      matchedSentence: string;
      matchedName: string;
      precedingContext: string[];
    }
  | {
      resolved: false;
      reason: AntecedentBlockReason;
      blockedBy?: { other: Drone; own: boolean; steps: number };
    };

/**
 * Walk backwards from a continuation passage through preceding sentences/lines to find an
 * antecedent naming `drone` exclusively. Stops immediately if an intermediate sentence names
 * another catalog system or shifts away from descriptive attributes.
 */
function resolveAntecedent(
  p: PassageWithContext,
  drone: Drone,
  catalog: readonly Drone[],
  ordinary: OrdinaryNames,
  post: PostSentences | undefined,
): AntecedentResult {
  if (!isContinuation(p.passage)) return { resolved: false, reason: "not_continuation" };
  const preceding = p.precedingSentences ?? (p.before !== undefined ? [p.before] : []);
  if (!preceding.length) return { resolved: false, reason: "no_preceding" };
  if (shiftsSubject(p.passage, drone, catalog) || foreignPassage(post, p, drone, catalog))
    return { resolved: false, reason: "disqualifying_shift" };

  let listMode = isListOrTableLine(p.passage);
  for (let idx = preceding.length - 1, steps = 1; idx >= 0; idx--, steps++) {
    const prev = preceding[idx]!;
    if (isListOrTableLine(prev)) listMode = true;
    const maxSteps = listMode ? MAX_LIST_STEPS : MAX_PROSE_STEPS;
    if (steps > maxSteps) return { resolved: false, reason: "distance_limit" };

    const n = naming(prev, drone, catalog, ordinary);
    // "Shahed-136 launches rose, and a new missile was shown. It ...": the sentence that names
    // this system also brings in another subject, nearer to the pronoun.
    const shifts =
      shiftsSubject(prev, drone, catalog) ||
      (!!p.at && foreignAt(post, p.at.index - steps, drone, catalog));
    if (n.own && !n.other && shifts) return { resolved: false, reason: "disqualifying_shift" };
    if (n.own && !n.other) {
      return {
        resolved: true,
        steps,
        matchedSentence: prev,
        matchedName: matchedSystemName(prev, drone, catalog),
        precedingContext: preceding.slice(idx),
      };
    }
    if (n.other)
      return {
        resolved: false,
        reason: "competitor",
        blockedBy: { other: n.other, own: n.own, steps },
      };
    if (shifts) return { resolved: false, reason: "disqualifying_shift" };
    if (!isWalkableIntermediate(prev)) return { resolved: false, reason: "non_walkable" };
  }
  return { resolved: false, reason: p.windowTruncated ? "distance_limit" : "no_preceding" };
}

/**
 * Whether a context anchor stands in the passage's preceding window with nothing between them
 * that names another catalog system or shifts the subject. Anywhere in the post was not enough:
 * a heading at the top would vouch for a figure paragraphs later under another system's name,
 * which the antecedent walk below refuses. `anchor` is folded, like the sentences.
 */
function anchorLeadsTo(
  p: PassageWithContext,
  anchor: string,
  drone: Drone,
  catalog: readonly Drone[],
  ordinary: OrdinaryNames,
  post: PostSentences | undefined,
): boolean {
  const preceding = p.precedingSentences ?? (p.before !== undefined ? [p.before] : []);
  const foreign = (idx: number) =>
    !!p.at && foreignAt(post, p.at.index - (preceding.length - idx), drone, catalog);
  if (shiftsSubject(p.passage, drone, catalog) || foreignPassage(post, p, drone, catalog))
    return false;
  for (let idx = preceding.length - 1; idx >= 0; idx--) {
    const s = preceding[idx]!;
    // An anchor quoted across a line break holds this sentence whole; a short fragment does not
    // count as the anchor.
    if (s.includes(anchor) || (s.length >= 8 && anchor.includes(s)))
      return !shiftsSubject(s, drone, catalog) && !foreign(idx);
    if (
      naming(s, drone, catalog, ordinary).other ||
      shiftsSubject(s, drone, catalog) ||
      foreign(idx)
    )
      return false;
  }
  return false;
}

/**
 * Why an occurrence of the quote did not open the post path. `subject_shift`: a
 * subject the catalogue cannot see, or a shift word, stands in the passage, between it and the
 * naming sentence, or in the naming sentence. `not_named_before`: no sentence before the passage
 * names this system at all (it is named only after the quote, or the passage has no place in the
 * post).
 */
type PostRefusal = "subject_shift" | "not_named_before";

/**
 * Whether the post names this system before this occurrence of the passage, with no subject shift
 * ("Another drone was tested", "Meanwhile ...", "A new missile was shown") in the passage, between
 * it and that mention, or in the sentence that holds the mention. The whole post, not the bounded
 * window the antecedent walk reads: what it vouches for is a post about one system, so a mention
 * in its headline counts. Each occurrence is read at its own place: the same sentence can stand
 * once after the system's name and again after a shift. `parts` are `sentencesOf` the post, the
 * sentences `p.at` counts. Undefined when it does; otherwise why not.
 */
function postRefusal(
  post: PostSentences,
  p: PassageWithContext,
  drone: Drone,
  catalog: readonly Drone[],
  ordinary: OrdinaryNames,
): PostRefusal | undefined {
  if (!p.at) return "not_named_before";
  const { index, sentences } = p.at;
  const shifts = (k: number) =>
    shiftsSubject(post.parts[k]!, drone, catalog) || foreignAt(post, k, drone, catalog);
  for (let k = index; k < index + sentences; k++) if (shifts(k)) return "subject_shift";
  for (let k = index - 1; k >= 0; k--) {
    if (shifts(k)) return "subject_shift";
    if (naming(post.parts[k]!, drone, catalog, ordinary).own) return undefined;
  }
  return "not_named_before";
}

type Naming = { own: boolean; other?: Drone };

/**
 * Catalog systems a passage names by a distinctive name, per catalog and passage. The same
 * sentence or post is checked for every claim it carries, often across several systems, and the
 * scan over the whole catalog is the verifier's dominant cost. Bounded, since passages are
 * unique per post; the catalog key lets a changed catalog start fresh.
 */
const scans = new WeakMap<readonly Drone[], Map<string, Drone[]>>();
const MAX_SCANS = 5000;

function distinctivelyNamed(passage: string, catalog: readonly Drone[]): Drone[] {
  let byPassage = scans.get(catalog);
  if (!byPassage) scans.set(catalog, (byPassage = new Map()));
  const hit = byPassage.get(passage);
  if (hit) return hit;
  const found = catalog.filter((d) =>
    catalogNames(d).some((name) => distinctive(name) && mentionsName(passage, name)),
  );
  if (byPassage.size >= MAX_SCANS) byPassage.clear();
  byPassage.set(passage, found);
  return found;
}

/**
 * What must follow a number that a space joins to a name, for the two to be one model: "Geran 3 has",
 * "Geran 3 drone can", "Geran 3 cruise speed is". Everything else is held, also the end of a clause,
 * because the number is as often the figure's ("the Geran 2,500 km range"), a count ("of the Geran 3
 * drones reached", "shot down: Geran 3, Lancet 5") or a date ("the Geran 3 May raid").
 */
const ENDS_A_MODEL =
  /^\s+(?:(?:is|was|has|uses|carries|flies|reaches|weighs|costs)|(?:drone|missile|munition|uav|interceptor|system|variant)\s+(?:is|was|has|had|can|could|will|would|uses|carries|flies|reaches|weighs|costs)|(?:(?:cruise|top|maximum)\s+)?(?:speed|range|wingspan|length|weight|payload|warhead|engine|altitude|endurance)\s+(?:is|was|reaches|weighs))(?![\p{L}\p{N}-])/iu;

const lettersOf = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const isCyrillic = (s: string) => /\p{Script=Cyrillic}/u.test(s);

/**
 * The text with every other spelling of the names blanked: "geran 3" for "Geran-3", "молнія-13" for
 * "Molniya-13", "apkws ii" for "APKWS-II", "locust® x3" for "LOCUST X3". Word by word, so only the
 * whole name counts. In the name's own script the letters must be the same ("Viper 2" is not
 * "Wiper-2"). A space before a number joins them only in Latin script and where `ENDS_A_MODEL` allows.
 */
function blankSpellings(text: string, names: readonly string[]): string {
  const keys = new Map<string, string[]>();
  for (const n of names) keys.set(phoneticText(n), [...(keys.get(phoneticText(n)) ?? []), n]);
  keys.delete("");
  const longest = Math.max(0, ...[...keys.keys()].map((k) => k.split(" ").length));
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)];
  let out = text;
  for (let i = 0; i < words.length; i++)
    for (let n = Math.min(longest, words.length - i); n >= 1; n--) {
      const from = words[i]!.index;
      const last = words[i + n - 1]!;
      const to = last.index + last[0].length;
      const span = text.slice(from, to);
      if (/[^\p{L}\p{N}\s®™‐‑-]/u.test(span)) continue;
      const same = (name: string) =>
        isCyrillic(name) !== isCyrillic(span) || lettersOf(name) === lettersOf(span);
      if (!keys.get(phoneticText(span))?.some(same)) continue;
      if (/\p{Script=Cyrillic}\s+\p{N}/u.test(span)) continue;
      if (/\p{L}[®™]?\s+\p{N}+$/u.test(span) && !ENDS_A_MODEL.test(text.slice(to, to + 60)))
        continue;
      out = out.slice(0, from) + " ".repeat(to - from) + out.slice(to);
      i += n - 1;
      break;
    }
  return out;
}

/**
 * Whether the only way a passage names `other` is inside a longer name of this system: "Viper"
 * inside "Viper Shield", "Geran" inside "Geran-5", "Scout" inside "K3 SCOUT". That sentence names
 * this system and nothing else; counting the shorter entry as a second system held 153 claims
 * uncertain for a doubt that was not there. The longer name counts in any of its spellings
 * (`blankSpellings`). An entry that answers to the same name as this one, or whose name is also found
 * outside every such occurrence, is still another system.
 */
function onlyInsideOwnName(passage: string, self: Drone, named: string[]): boolean {
  const lower = passage.toLowerCase();
  const own = catalogNames(self)
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  const containing = (n: string) => {
    const short = n.trim().toLowerCase();
    const said = phoneticText(short);
    return own.filter((o) => {
      if (o.length > short.length && o.includes(short)) return true;
      const whole = phoneticText(o);
      if (!said || whole === said || !` ${whole} `.includes(` ${said} `)) return false;
      // "Molnia" is in "Molniya-13"; "Viper" only sounds like the start of "Wiper-2".
      return isCyrillic(o) !== isCyrillic(short) || lettersOf(o)[0] === lettersOf(short)[0];
    });
  };
  if (!named.every((n) => containing(n).length)) return false;
  let masked = lower;
  const longer = [...new Set(named.flatMap(containing))];
  // The longer name in another case: "Герань" inside "Герани-5", which no stored spelling holds.
  const inflected = longer.flatMap((o) => inflectedNumbered(lower, o));
  for (const o of [...longer, ...inflected].sort((x, y) => y.length - x.length))
    masked = masked.split(o).join(" ");
  masked = blankSpellings(masked, longer);
  return !named.some((n) => mentionsName(masked, n));
}

/**
 * The catalogue entry a claim answers to. A claim stored on a merged-away entry, or on one that
 * took others in, answers to the whole group: the catalogue holds that group as one entry under
 * the kept id.
 */
const selfOf = (drone: Drone, catalog: readonly Drone[]) =>
  catalog.find((d) => d.id === drone.id || d.viewOf?.includes(drone.id)) ?? drone;

/** An entry for several models at once: "Shahed-131/136/238", "Kh-59/69". */
const GROUP_NAME = /\d\p{L}{0,2}(?:\/\d+\p{L}{0,2})+$/u;

/**
 * Whether `name` is one model of a group entry, and that model is this system: "Shahed-131" of
 * "Shahed-131/136/238". The group is no second system where the text names the model. Its other
 * models still are, by full name or by number alone: "the Shahed-136", "The Orlan-10 and 30".
 */
const ownModelOfGroup = (
  name: string,
  group: Drone,
  ownNames: readonly string[],
  passage: string,
) => {
  if (!GROUP_NAME.test(group.name) || name === group.name) return false;
  const models = group.name.split("/");
  if (!models.includes(name)) return false;
  if (!ownNames.some((o) => phoneticText(o) === phoneticText(name))) return false;
  const number = (model: string) => model.match(/\d+(?=\p{L}{0,2}$)/u)?.[0];
  return models.every((m) => {
    const other = number(m);
    if (m === name) return true;
    return !!other && !new RegExp(`(?<![\\d.,])${other}(?!\\d|[.,]\\d)`, "u").test(passage);
  });
};

/**
 * Whether a passage names this system, and which other distinctive catalog system it names.
 * `ordinary` are the names the post only uses as common words (verification-ordinary.ts).
 */
function naming(
  passage: string,
  drone: Drone,
  catalog: readonly Drone[],
  ordinary: OrdinaryNames,
): Naming {
  const self = selfOf(drone, catalog);
  const ownNames = catalogNames(self);
  const own = ownNames.some((n) => !ordinary.own.has(n) && mentionsName(passage, n));
  const other = distinctivelyNamed(passage, catalog).find((d) => {
    if (d.id === self.id) return false;
    const named = catalogNames(d).filter(
      (n) =>
        distinctive(n) &&
        !ordinary.other.has(n) &&
        !ownModelOfGroup(n, d, ownNames, passage) &&
        mentionsName(passage, n),
    );
    return named.length > 0 && !onlyInsideOwnName(passage, self, named);
  });
  return other ? { own, other } : { own };
}

function matchedSystemName(passage: string, drone: Drone, catalog: readonly Drone[]): string {
  const self = selfOf(drone, catalog);
  return catalogNames(self).find((name) => mentionsName(passage, name)) ?? self.name;
}

export interface IdentityDiagnosis {
  check: VerificationCheck;
  resolutionPath?: "direct" | "context_anchor" | "antecedent" | "post";
  resolvedSystem?: string;
  precedingContext?: string[];
  steps?: number;
  hasContextAnchor: boolean;
  blockReasons: AntecedentBlockReason[];
}

/**
 * Whose sentence it is, and then whether the figure in it is another thing's: that of a system which
 * only shares the name, something the system carries (both asked also of a figure already in doubt),
 * or the system it is compared with.
 */
function evaluateIdentity(
  drone: Drone,
  claim: SpecClaim,
  text: string | undefined,
  catalog: readonly Drone[],
  at: string,
  semantic?: string,
): IdentityDiagnosis {
  const found = resolveIdentity(drone, claim, text, catalog, at, semantic);
  if (found.check.verdict === "fail") return found;
  const self = selfOf(drone, catalog);
  // Before the rest: whose sentence it is does not matter when the name is another system's. Asked
  // also of a figure already in doubt, or a reader's vote would confirm it.
  const namesake = text ? namesakeIn(self, text, catalog) : undefined;
  if (namesake) {
    const { confidence: _pass, detail: _named, ...rest } = found.check;
    return {
      check: {
        ...rest,
        rule: "identity.namesake",
        verdict: "uncertain",
        confidence: 0.2,
        detail: namesake,
      },
      hasContextAnchor: found.hasContextAnchor,
      blockReasons: [],
    };
  }
  if (!semantic) return found;
  const passes = found.check.verdict === "pass";
  const quote = claim.evidence?.trim() || claim.raw?.trim() || "";
  const passages = text ? evidencePassagesWithContext(text, quote).map((p) => p.passage) : [];
  const read = passages.length ? passages : [fold(quote)];
  const figure = fold(claim.raw ?? String(claim.value));
  const names = catalogNames(self);
  // A figure already in doubt is read too, or a reader's vote would lift the doubt and confirm it.
  const things = read.map(
    (p) =>
      carriedFigure(self, semantic, figure, p, !passes || found.resolutionPath === "direct") ??
      munitionsOwnFigure(self, semantic, figure, p),
  );
  // A quote that stands in several places is the system's own where one of them says so.
  const [thing] = things;
  const carried = things.every((t) => t) ? thing : undefined;
  // First, because no reader's vote lifts it: a carried figure stays one where the sentence also compares.
  if (carried && (!carried.mayBeOwn || passes)) {
    const { confidence: _pass, detail: _named, ...rest } = found.check;
    return {
      check: {
        ...rest,
        rule: carried.mayBeOwn ? "identity.carried_or_own" : "identity.carried",
        verdict: "uncertain",
        confidence: 0.3,
        detail: `the sentence gives the figure to ${carried.what}${carried.mayBeOwn ? ", which is the system's own only if it is a launcher" : ", not to the system"}`,
      },
      hasContextAnchor: found.hasContextAnchor,
      blockReasons: [],
    };
  }
  if (
    passes &&
    (read.every((p) => figureOfAnother(p, figure, names)) ||
      (found.resolutionPath === "direct" && read.every((p) => onlyYardstick(p, figure, names))))
  ) {
    const { confidence: _pass, detail: _named, ...rest } = found.check;
    return {
      check: {
        ...rest,
        rule: "identity.subject_shift",
        verdict: "uncertain",
        confidence: 0.3,
        detail: "the sentence sets this system beside another, and the figure is the other's",
      },
      hasContextAnchor: found.hasContextAnchor,
      blockReasons: [],
    };
  }
  return found;
}

function resolveIdentity(
  drone: Drone,
  claim: SpecClaim,
  text: string | undefined,
  catalog: readonly Drone[],
  at: string,
  semantic?: string,
): IdentityDiagnosis {
  const quote = claim.evidence?.trim() || claim.raw?.trim() || "";
  const sourceId = claim.sourceId ? { sourceId: claim.sourceId } : {};
  const hasContextAnchor = Boolean(claim.contextAnchor?.trim());
  const ordinary = ordinaryNames(text, catalog);
  // Without the post, the quote is the only passage there is; a bare fragment then names nothing,
  // and the evidence check has already made the claim uncertain for want of a source.
  const found = text
    ? evidencePassagesWithContext(text, quote)
    : quote
      ? [{ passage: fold(quote) }]
      : [];
  const passages = found.map((p) => p.passage);
  if (!passages.length && !text)
    return {
      check: check({
        kind: "identity",
        rule: "identity.no_text",
        verdict: "uncertain",
        applicable: false,
        detail: "no evidence text to check identity against",
        at,
      }),
      hasContextAnchor,
      blockReasons: [],
    };

  // A sentence that names this system and another ("Unlike the Shahed-136, the Lancet-3 has a
  // range of 40 km") is ambiguous, not a pass: which of the two the figure belongs to is the
  // interpretation the AI judge exists for (plan §4.3 step 5).
  const named = passages.map((p) => naming(p, drone, catalog, ordinary));
  const own = named.some((n) => n.own);
  const other = named.find((n) => n.other)?.other;
  const evidence = passages.join(" … ");
  const sentences = text
    ? { parts: sentencesOf(text), written: rawSentencesOf(text), lowerCase: lowerCaseWords(text) }
    : undefined;

  // "The Zarnitsa, which outranges this system, has a range of 56 km": named, and not the subject.
  const beside =
    own &&
    !other &&
    found.every(
      (p, i) =>
        !named[i]!.own ||
        (p.at?.sentences === 1 &&
          namedOnlyBeside(
            sentences!.written[p.at.index]!,
            catalogNames(selfOf(drone, catalog)),
            sentences!.lowerCase,
          )),
    );
  if (beside)
    return {
      check: check({
        kind: "identity",
        rule: "identity.subject_shift",
        verdict: "uncertain",
        applicable: true,
        confidence: 0.3,
        detail: "the evidence sentence names this system only beside another subject",
        evidence,
        ...sourceId,
        at,
      }),
      hasContextAnchor,
      blockReasons: [],
    };
  if (own && !other) {
    const firstMatch =
      passages.find((p) => naming(p, drone, catalog, ordinary).own) ?? passages[0]!;
    return {
      check: check({
        kind: "identity",
        rule: "identity.direct",
        verdict: "pass",
        applicable: true,
        confidence: 0.8,
        detail: "the evidence sentence names this system",
        evidence,
        ...sourceId,
        at,
      }),
      resolutionPath: "direct",
      resolvedSystem: matchedSystemName(firstMatch, drone, catalog),
      hasContextAnchor,
      blockReasons: [],
    };
  }
  if (other && !own)
    return {
      check: check({
        kind: "identity",
        // In doubt, not refused: the other name is as often the target, the maker, what it is compared
        // with or an ordinary word. Of 60 such claims read on 2026-12-30, 53 were this system's own, and
        // no wording told the rest apart. The second reader never sees a refused claim.
        rule: "identity.other_named",
        verdict: "uncertain",
        applicable: true,
        confidence: 0.2,
        detail: `the evidence sentence names ${other.name}, not ${drone.name}`,
        evidence,
        ...sourceId,
        at,
      }),
      hasContextAnchor,
      blockReasons: [],
    };
  if (own && other)
    return {
      check: check({
        kind: "identity",
        rule: "identity.both_named",
        verdict: "uncertain",
        applicable: true,
        confidence: 0.3,
        detail: `the evidence names both ${drone.name} and ${other.name}`,
        evidence,
        ...sourceId,
        at,
      }),
      hasContextAnchor,
      blockReasons: [],
    };

  // None of the paths below may vouch for one column of several, whatever stands before the table.
  const columns = passages.some(severalColumns);

  // The sentence names no system. First check a verbatim context anchor carried by the claim: it
  // must occur in the post, name this system and no other, and stand before every passage that
  // carries the quote with nothing between that names another system or shifts the subject.
  const anchorText = claim.contextAnchor?.trim();
  const anchorNaming =
    anchorText && text && fold(text).includes(fold(anchorText))
      ? naming(fold(anchorText), drone, catalog, ordinary)
      : undefined;
  if (
    !columns &&
    anchorNaming?.own &&
    !anchorNaming.other &&
    anchorText &&
    found.length &&
    found.every((p) => anchorLeadsTo(p, fold(anchorText), drone, catalog, ordinary, sentences))
  )
    return {
      check: check({
        kind: "identity",
        rule: "identity.anchor",
        verdict: "pass",
        applicable: true,
        confidence: 0.75,
        detail: "the context anchor in the post names this system",
        evidence,
        ...sourceId,
        at,
      }),
      resolutionPath: "context_anchor",
      resolvedSystem: matchedSystemName(fold(anchorText), drone, catalog),
      precedingContext: [fold(anchorText)],
      hasContextAnchor,
      blockReasons: [],
    };

  // Otherwise, trace a continuation sentence (pronoun, passive/spec line, bullet/table item)
  // backwards to an antecedent sentence or heading that names this system and no other. Every
  // passage carrying the quote must resolve, and an explicit competitor anchor blocks passing.
  const resolutions =
    anchorNaming?.other && !anchorNaming.own
      ? []
      : found.map((p) => resolveAntecedent(p, drone, catalog, ordinary, sentences));
  const blockReasons = resolutions.flatMap((r) => (!r.resolved ? [r.reason] : []));
  if (
    !columns &&
    found.length &&
    resolutions.length === found.length &&
    resolutions.every((r) => r.resolved)
  ) {
    const resolved = resolutions as Extract<AntecedentResult, { resolved: true }>[];
    const maxSteps = Math.max(...resolved.map((r) => r.steps));
    const deepest = resolved.find((r) => r.steps === maxSteps) ?? resolved[0]!;
    return {
      check: check({
        kind: "identity",
        rule: "identity.antecedent",
        verdict: "pass",
        applicable: true,
        confidence: 0.6,
        detail:
          maxSteps === 1
            ? "the sentence before names this system and this one continues it"
            : `the antecedent sentence ${maxSteps} steps prior names this system`,
        evidence,
        ...sourceId,
        at,
      }),
      resolutionPath: "antecedent",
      resolvedSystem: deepest.matchedName,
      precedingContext: deepest.precedingContext,
      steps: maxSteps,
      hasContextAnchor,
      blockReasons: [],
    };
  }

  const blocked = resolutions.find(
    (
      r,
    ): r is Extract<AntecedentResult, { resolved: false }> & {
      blockedBy: { other: Drone; own: boolean; steps: number };
    } => !r.resolved && r.blockedBy !== undefined,
  )?.blockedBy;
  const post: Naming = text ? naming(fold(text), drone, catalog, ordinary) : { own: false };
  const competitorAnchor = !!anchorNaming?.other && !anchorNaming.own;

  // A post that names this system and no other catalogued one: the figure is this system's unless
  // the post talks about something it never names. Audited claims of exactly this kind were 25
  // right of 25 (2026-12-18), about the share a sentence naming the system directly earns, so it
  // passes at the lowest confidence of the passes. It stays uncertain when any other system is
  // named anywhere in the post, by a preceding sentence or by an anchor; when the quote is not in
  // the post; and when, for any occurrence of the quote, the system is not named before it, or a
  // subject the catalogue cannot see stands in the quote, between, or in the naming sentence
  // (postRefusal, verification-subject.ts, verification-foreign.ts). A price never passes so: the
  // money a post quotes beside one system is as often a fine, a barrel of oil or a contract (the two
  // wrong claims of 60 sampled were both of these).
  // Letting the nearest naming sentence vouch in a post that names several was tried on 2026-12-22:
  // about 95 of 100 stored claims it passed were right, but it also passed most constructed posts
  // where the text had moved on to something uncatalogued, and two narrower versions still did.
  const postOpen = post.own && !post.other && !blocked && !competitorAnchor;
  const mayPost = postOpen && !columns && semantic !== "cost.unit" && found.length > 0;
  // Why each occurrence of the quote was refused, read only where nothing else has closed the path.
  const refusals =
    mayPost && sentences
      ? found.map((p) => postRefusal(sentences, p, drone, catalog, ordinary))
      : [];
  if (mayPost && refusals.every((r) => r === undefined))
    return {
      check: check({
        kind: "identity",
        rule: "identity.post",
        verdict: "pass",
        applicable: true,
        confidence: 0.5,
        detail: "the evidence sentence names no system; the post names this one and no other",
        evidence,
        ...sourceId,
        at,
      }),
      resolutionPath: "post",
      resolvedSystem: matchedSystemName(fold(text!), drone, catalog),
      hasContextAnchor,
      blockReasons: [],
    };

  // Still uncertain, never a pass. Several reasons can hold at once; the first of these that holds
  // names the rule, and a test pins the order. `table_columns` (the quote is a table row with several
  // values) stands between 3 and 4. Reasons 1 and 2 come first because they are about
  // this claim's own context; 3 to 7 follow the order in which the post path tests its conditions
  // above:
  //  1. `blocked_by_other`: the antecedent walk met another system.
  //  2. `competitor_anchor`: the claim's own context anchor names another system and not this one.
  //  3. `post_names_other`: the post names another catalogued system anywhere (also when it names
  //     this one too: that other system is what closes the path). Or, when the post names no
  //     system at all, `no_name`.
  //  4. `price`: the attribute is a unit cost; the post path never passes one.
  //  5. `quote_not_located`: the quote is in no run of four sentences (evidence_span has its own
  //     verdict on that), so there is no place to read it at.
  //  6. `subject_shift`: for some occurrence of the quote a subject the catalogue cannot see, or a
  //     shift word, stands in the passage, between it and the naming sentence, or in that sentence.
  //  7. `post_names_this`: the post names this system and nothing above applies, for instance
  //     because it is named only after the quote.
  // 4 to 7 are only reached when the post names this system and no other, so each says what stopped
  // a path that was otherwise open. The pass paths sit above and are not part of this order. The
  // detail says why for 1, 2, 4 and 6; the others keep the wording they had.
  const rule: VerifierRule = blocked
    ? "identity.blocked_by_other"
    : competitorAnchor
      ? "identity.competitor_anchor"
      : post.other
        ? "identity.post_names_other"
        : !post.own
          ? "identity.no_name"
          : columns
            ? "identity.table_columns"
            : semantic === "cost.unit"
              ? "identity.price"
              : !found.length
                ? "identity.quote_not_located"
                : refusals.includes("subject_shift")
                  ? "identity.subject_shift"
                  : "identity.post_names_this";
  const blockedDetail = blocked
    ? blocked.steps === 1
      ? `the evidence sentence names no system; the sentence before it names ${
          blocked.own ? `${drone.name} and ${blocked.other.name}` : blocked.other.name
        }`
      : `the evidence sentence names no system; an antecedent sentence ${blocked.steps} steps prior names ${
          blocked.own ? `${drone.name} and ${blocked.other.name}` : blocked.other.name
        }`
    : undefined;
  return {
    check: check({
      kind: "identity",
      rule,
      verdict: "uncertain",
      applicable: true,
      confidence: post.own ? 0.5 : 0.2,
      detail:
        blockedDetail ??
        // The first three used to read as "names this one" or "names no system" and now say why.
        (rule === "identity.competitor_anchor"
          ? `the evidence sentence names no system; its context anchor names ${anchorNaming!.other!.name}`
          : rule === "identity.price"
            ? "the evidence sentence names no system; a price is not taken from the post as a whole"
            : rule === "identity.subject_shift"
              ? "the evidence sentence names no system; another subject comes in before the figure"
              : rule === "identity.table_columns"
                ? "the figure stands in a table row with several values, one for each column"
                : undefined) ??
        (post.own
          ? "the evidence sentence names no system; the post names this one"
          : post.other
            ? `the evidence sentence names no system; the post names ${post.other.name}`
            : "the evidence sentence names no system"),
      ...(evidence ? { evidence } : {}),
      ...sourceId,
      at,
    }),
    hasContextAnchor,
    blockReasons: competitorAnchor ? ["competitor"] : blockReasons,
  };
}

/**
 * Diagnostic counterpart to `identityCheck` for dry-run shadow evaluation: returns the check
 * plus resolution path, matched antecedent system, traversed context window, and block reasons.
 */
export function diagnoseIdentity(
  drone: Drone,
  claim: SpecClaim,
  text: string | undefined,
  catalog: readonly Drone[],
  at: string,
  semantic?: string,
): IdentityDiagnosis {
  return evaluateIdentity(drone, claim, text, catalog, at, semantic);
}

/**
 * Does the passage this figure came from name the system it is filed under (plan §4.6)?
 *
 * Anchored to the evidence sentence, not the post: in a post about several systems the drone's
 * own name appears somewhere almost by definition, so a whole-post match would pass exactly the
 * misattribution this check exists to catch. When the sentence names no system the verdict is
 * uncertain, with three exceptions, in this order: a context anchor from the extractor that leads
 * to the quote; an "It ..." sentence or continuation chain, which traces back to the sentence or
 * heading that names this system and no other; and a post that names this system and no other
 * catalogued one anywhere. None of the three crosses a sentence that brings in a subject the
 * catalogue cannot see (verification-subject.ts, verification-foreign.ts): that is how a post about
 * one system shows it is also talking about something else. A sentence that names this system only
 * beside such a subject ("the Zarnitsa, which outranges the Shahed-136, has ...") is uncertain too, and
 * so is one that gives the figure to something the system carries (carried-figure.ts), and every
 * figure of a post about another system of the same name (verification-namesake.ts).
 */
export function identityCheck(
  drone: Drone,
  claim: SpecClaim,
  text: string | undefined,
  catalog: readonly Drone[],
  at: string,
  semantic?: string,
): VerificationCheck {
  return evaluateIdentity(drone, claim, text, catalog, at, semantic).check;
}
