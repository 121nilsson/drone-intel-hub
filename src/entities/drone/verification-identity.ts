import { catalogNames } from "./catalog-names";
import { mentionsName } from "./name-key";
import type { Drone, SpecClaim, VerificationCheck } from "./types";
import { check } from "./verification-check";
import {
  evidencePassagesWithContext,
  fold,
  sentencesOf,
  type PassageWithContext,
} from "./verification-evidence";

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

const SPEC_SUBHEADER =
  /^(?:#+\s*)?(?:technical\s+)?(?:specs|specifications|parameters|characteristics|performance|dimensions|data|overview|key\s+specs|технічні\s+характеристики|технические\s+характеристики|характеристики|ттх|параметри|параметры)\s*:?$/u;

const DISQUALIFYING_SHIFT =
  /(?:^|\s)(?:another|other|second|unknown|unidentified|enemy|rival|інш\p{L}*|друг\p{L}*)(?:\s+[\p{L}\p{N}-]+){0,2}\s+(?:drone|uav|system|missile|aircraft|munition|дрон|бпла|система|беспилотник|ракета)(?![\p{L}\p{N}_-])|^(?:meanwhile|separately|elsewhere|тим часом|между тем)(?![\p{L}\p{N}_-])/u;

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
  if (DISQUALIFYING_SHIFT.test(sentence)) return false;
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
): AntecedentResult {
  if (!isContinuation(p.passage)) return { resolved: false, reason: "not_continuation" };
  const preceding = p.precedingSentences ?? (p.before !== undefined ? [p.before] : []);
  if (!preceding.length) return { resolved: false, reason: "no_preceding" };

  let listMode = isListOrTableLine(p.passage);
  for (let idx = preceding.length - 1, steps = 1; idx >= 0; idx--, steps++) {
    const prev = preceding[idx]!;
    if (isListOrTableLine(prev)) listMode = true;
    const maxSteps = listMode ? MAX_LIST_STEPS : MAX_PROSE_STEPS;
    if (steps > maxSteps) return { resolved: false, reason: "distance_limit" };

    const n = naming(prev, drone, catalog);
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
    if (DISQUALIFYING_SHIFT.test(prev)) return { resolved: false, reason: "disqualifying_shift" };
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
): boolean {
  const preceding = p.precedingSentences ?? (p.before !== undefined ? [p.before] : []);
  for (let idx = preceding.length - 1; idx >= 0; idx--) {
    const s = preceding[idx]!;
    // An anchor quoted across a line break holds this sentence whole; a short fragment does not
    // count as the anchor.
    if (s.includes(anchor) || (s.length >= 8 && anchor.includes(s))) return true;
    if (naming(s, drone, catalog).other || DISQUALIFYING_SHIFT.test(s)) return false;
  }
  return false;
}

/**
 * Whether the post names this system before the passage, with no subject shift ("Another drone
 * was tested", "Meanwhile ...") between that mention and the passage or in the passage itself.
 * The whole post, not the bounded window the antecedent walk reads: what it vouches for is a post
 * about one system, so a mention in its headline counts. Sentences are folded, like the passage.
 */
function postLeadsTo(
  parts: readonly string[],
  passage: string,
  drone: Drone,
  catalog: readonly Drone[],
): boolean {
  if (DISQUALIFYING_SHIFT.test(passage)) return false;
  const start = parts.findIndex((_, i) => {
    let window = "";
    for (let j = i; j < parts.length && window.length < passage.length; j++)
      window = window ? `${window} ${parts[j]}` : parts[j]!;
    return window === passage;
  });
  for (let k = start - 1; k >= 0; k--) {
    const s = parts[k]!;
    if (naming(s, drone, catalog).own) return true;
    if (DISQUALIFYING_SHIFT.test(s)) return false;
  }
  return false;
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
 * Whether the only way a passage names `other` is inside a longer name of this system: "Viper"
 * inside "Viper Shield", "Geran" inside "Geran-5", "Scout" inside "K3 SCOUT". That sentence names
 * this system and nothing else; counting the shorter entry as a second system held 153 claims
 * uncertain for a doubt that was not there. An entry that answers to the same name as this one,
 * or whose name is also found outside every such occurrence, is still another system.
 */
function onlyInsideOwnName(passage: string, other: Drone, self: Drone): boolean {
  const lower = passage.toLowerCase();
  const own = catalogNames(self)
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  const named = catalogNames(other).filter((n) => distinctive(n) && mentionsName(passage, n));
  if (!named.length) return false;
  const containing = (n: string) => {
    const short = n.trim().toLowerCase();
    return own.filter((o) => o.length > short.length && o.includes(short));
  };
  if (!named.every((n) => containing(n).length)) return false;
  let masked = lower;
  for (const o of [...new Set(named.flatMap(containing))].sort((x, y) => y.length - x.length))
    masked = masked.split(o).join(" ");
  return !named.some((n) => mentionsName(masked, n));
}

/** Whether a passage names this system, and which other distinctive catalog system it names. */
function naming(passage: string, drone: Drone, catalog: readonly Drone[]): Naming {
  // A claim stored on a merged-away entry, or on one that took others in, answers to the whole
  // group: the catalogue holds that group as one entry under the kept id.
  const self = catalog.find((d) => d.id === drone.id || d.viewOf?.includes(drone.id)) ?? drone;
  const own = catalogNames(self).some((name) => mentionsName(passage, name));
  const other = distinctivelyNamed(passage, catalog).find(
    (d) => d.id !== self.id && !onlyInsideOwnName(passage, d, self),
  );
  return other ? { own, other } : { own };
}

function matchedSystemName(passage: string, drone: Drone, catalog: readonly Drone[]): string {
  const self = catalog.find((d) => d.id === drone.id || d.viewOf?.includes(drone.id)) ?? drone;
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

function evaluateIdentity(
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
  const named = passages.map((p) => naming(p, drone, catalog));
  const own = named.some((n) => n.own);
  const other = named.find((n) => n.other)?.other;
  const evidence = passages.join(" … ");
  if (own && !other) {
    const firstMatch = passages.find((p) => naming(p, drone, catalog).own) ?? passages[0]!;
    return {
      check: check({
        kind: "identity",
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
        verdict: "fail",
        applicable: true,
        confidence: 0.7,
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

  // The sentence names no system. First check a verbatim context anchor carried by the claim: it
  // must occur in the post, name this system and no other, and stand before every passage that
  // carries the quote with nothing between that names another system or shifts the subject.
  const anchorText = claim.contextAnchor?.trim();
  const anchorNaming =
    anchorText && text && fold(text).includes(fold(anchorText))
      ? naming(fold(anchorText), drone, catalog)
      : undefined;
  if (
    anchorNaming?.own &&
    !anchorNaming.other &&
    anchorText &&
    found.length &&
    found.every((p) => anchorLeadsTo(p, fold(anchorText), drone, catalog))
  )
    return {
      check: check({
        kind: "identity",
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
      : found.map((p) => resolveAntecedent(p, drone, catalog));
  const blockReasons = resolutions.flatMap((r) => (!r.resolved ? [r.reason] : []));
  if (found.length && resolutions.length === found.length && resolutions.every((r) => r.resolved)) {
    const resolved = resolutions as Extract<AntecedentResult, { resolved: true }>[];
    const maxSteps = Math.max(...resolved.map((r) => r.steps));
    const deepest = resolved.find((r) => r.steps === maxSteps) ?? resolved[0]!;
    return {
      check: check({
        kind: "identity",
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
  const post: Naming = text ? naming(fold(text), drone, catalog) : { own: false };
  const competitorAnchor = !!anchorNaming?.other && !anchorNaming.own;

  // A post that names this system and no other catalogued one: the figure is this system's unless
  // the post talks about something it never names. Audited claims of exactly this kind were 25
  // right of 25 (2026-12-18), about the share a sentence naming the system directly earns, so it
  // passes at the lowest confidence of the passes. It stays uncertain when any other system is
  // named anywhere in the post, by a preceding sentence or by an anchor; when the quote is not in
  // the post; and when the system is not named before the quote, or a subject shift stands between
  // (postLeadsTo). A price never passes so: the money a post quotes beside one system is as often
  // a fine, a barrel of oil or a contract (the two wrong claims of 60 sampled were both of these).
  const parts = post.own && !post.other ? sentencesOf(text!) : [];
  if (
    post.own &&
    !post.other &&
    !blocked &&
    !competitorAnchor &&
    semantic !== "cost.unit" &&
    found.length &&
    found.every((p) => postLeadsTo(parts, p.passage, drone, catalog))
  )
    return {
      check: check({
        kind: "identity",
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

  // Still uncertain, never a pass: an antecedent, a context anchor or the post names another system.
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
      verdict: "uncertain",
      applicable: true,
      confidence: post.own ? 0.5 : 0.2,
      detail:
        blockedDetail ??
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
 * catalogued one anywhere. Such a post can still carry a sentence about something it never names,
 * which is why that pass has the lowest confidence; audited, those claims were as often right as
 * claims whose own sentence names the system.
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
