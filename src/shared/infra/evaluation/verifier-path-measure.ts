import {
  AUDIT_BUDGET,
  AUDIT_CONFIDENCE,
  binomialUpperTail,
  errorRateUpperBound,
} from "@/entities/drone/audit";
import { catalogNames } from "@/entities/drone/catalog-names";
import { mentionsName } from "@/entities/drone/name-key";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { verifyClaim } from "@/entities/drone/verification";
import { PATH_OF_RULE, type PassPathRule } from "@/entities/drone/verifier-paths";
import {
  PATH_MAX_POSTS,
  PATH_MIN_POSTS,
  type PathKindTally,
  type PathMeasurement,
  type PathVerdict,
} from "@/shared/contracts/verifier-paths";
import { fnv1a } from "@/shared/contracts/proposals";
import {
  MUTATIONS,
  shortNames,
  wrongCasesFor,
  type KnownAnswerCase,
  type MutationBase,
} from "./verifier-known-answers";
import { KNOWN_LEAK_KINDS } from "./verifier-known-leaks";

/**
 * The measurement of one pass path on real posts. Pure:
 * claims, their posts and the catalogue come in as arguments; no clock, no randomness (the draw is
 * a hash of the version, the rule and the post id), no I/O.
 *
 * What it counts is how often a constructed error passes: the step 1 mutations aimed at the path
 * are built on a real post (a sentence about another subject, its figure filed under the post's
 * own system) and judged by `verifyClaim`. It is the share of real posts on which a constructed
 * error passes, not the path's error rate on real claims: a wording the path cannot see leaks on
 * nearly every post, however rare that wording is in what people write. The real claim only
 * supplies the post, the system and the attribute; its own verdict is never taken as an answer,
 * which would be the verifier grading itself.
 */

export { PATH_MAX_POSTS, PATH_MIN_POSTS };

/** Fixed, so a measurement never depends on when it was computed. */
const AT = "2026-01-01T00:00:00.000Z";

/** The wrong mutation kinds aimed at a pass path, in MUTATIONS order. */
export const aimedKinds = (rule: PassPathRule): string[] =>
  MUTATIONS.filter((m) => m.kind === "wrong" && m.aimedAt === PATH_OF_RULE[rule]).map(
    (m) => m.name,
  );

/**
 * The kinds that count towards a hold for a path: those aimed at it that the known-answer baseline
 * does not know as a leak. A leak CI already knows is measured and shown, never counted: it would
 * hold `post`, `direct`, `antecedent` and `context_anchor` in the first four runs as the code
 * stands, every machine verdict uncertain until the second reader has read it, which is deleting
 * the four paths with more steps. What counts is a leak of a kind the git corpus says the path
 * catches: a fix fitted on 68 git posts that does not carry to real ones. Counting known leaks
 * towards a hold is the owner's decision (AGENTS.md, open item 1); it is this one function.
 */
export const countingKinds = (rule: PassPathRule): string[] =>
  aimedKinds(rule).filter((k) => !KNOWN_LEAK_KINDS[rule].includes(k));

/** The verdict of a measurement; `counting` says whether any kind counts for the path. */
export function pathVerdict(posts: number, leaks: number, counting: boolean): PathVerdict {
  if (!counting) return "nothing_counts";
  if (binomialUpperTail(posts, leaks, AUDIT_BUDGET) < 1 - AUDIT_CONFIDENCE) return "over";
  if (errorRateUpperBound(posts, leaks) <= AUDIT_BUDGET) return "within";
  return "unproven";
}

/** A real claim with its post and the entry it is filed under: what a mutation is built on. */
export interface PathClaim {
  claim: SpecClaim & { id: string; sourceId: string };
  spec: SpecAttribute;
  /** The stored entry, as the hourly run verifies the claim under. */
  drone: Drone;
  /** The post's own text. */
  text: string;
}

/** The name the post uses for the system: the longest of its names the post mentions. */
function nameInPost(drone: Drone, text: string): string | undefined {
  return catalogNames(drone)
    .filter((n) => mentionsName(text, n))
    .sort((a, b) => b.length - a.length || (a < b ? -1 : 1))[0];
}

/** The mutation base of a real claim, or undefined when the claim has no figure to build on. */
function baseOf(pc: PathClaim): { base: MutationBase; own: string } | undefined {
  const { claim, spec, drone, text } = pc;
  const value = claim.value;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || !spec.unit)
    return undefined;
  const own = nameInPost(drone, text);
  if (!own) return undefined;
  const semantic = attributeSemantic(spec);
  return {
    own,
    base: {
      stem: `${claim.sourceId}:${claim.id}`,
      fixtureId: claim.sourceId,
      drone,
      semantic,
      unit: spec.unit,
      value,
      raw: claim.raw ?? `${value} ${spec.unit}`,
      text,
      expected: [],
    },
  };
}

/** The wrong cases that can be built on this claim's post, aimed at the rule's path. */
export function casesOnClaim(
  rule: PassPathRule,
  pc: PathClaim,
  catalog: readonly Drone[],
): KnownAnswerCase[] {
  const b = baseOf(pc);
  if (!b) return [];
  return wrongCasesFor(b.base, PATH_OF_RULE[rule], b.own, catalog, shortNames(catalog));
}

const order = (version: string, rule: string, id: string) =>
  fnv1a(`${version}|${rule}|${id}`).padStart(7, "0");

/**
 * Post ids in the order a path is drawn: by a stable hash of the version, the rule and the post id.
 * The order of one post does not depend on the others, so the first usable posts of the whole
 * archive are the first usable posts of any prefix of this order read in batches.
 */
export function orderPostIds(version: string, rule: string, ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort((a, b) => {
    const [x, y] = [order(version, rule, a), order(version, rule, b)];
    return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
}

/**
 * The one claim of a post a path is measured on: the first, by a hash of the claim id, that a
 * mutation can be built on; undefined when none can (no figure, no wording for its attribute or
 * language, no name of the system in the post), which makes the post not usable.
 */
export function drawOnePost(
  version: string,
  rule: PassPathRule,
  claimsOfPost: readonly PathClaim[],
  catalog: readonly Drone[],
): DrawnPost | undefined {
  const mine = [...claimsOfPost].sort((a, b) => {
    const [x, y] = [order(version, rule, a.claim.id), order(version, rule, b.claim.id)];
    return x < y ? -1 : x > y ? 1 : 0;
  });
  for (const pc of mine) {
    const cases = casesOnClaim(rule, pc, catalog);
    if (cases.length) return { postId: pc.claim.sourceId, claimId: pc.claim.id, cases };
  }
  return undefined;
}

export interface DrawnPost {
  postId: string;
  claimId: string;
  cases: KnownAnswerCase[];
}

/**
 * The posts a path is measured on: its usable posts ordered by a stable hash of the version, the
 * rule and the post id, the first `max` of them, one claim each (the first, by a hash of its id,
 * that a mutation can be built on). `usable` is how many posts had such a claim, up to `max`. A post
 * with no claim a mutation can be built on (no figure, no wording for its attribute or language,
 * no name of the system in it) is not usable and is skipped.
 */
export function drawPathPosts(args: {
  version: string;
  rule: PassPathRule;
  claims: readonly PathClaim[];
  catalog: readonly Drone[];
  max?: number;
}): { drawn: DrawnPost[]; usable: number } {
  const { version, rule, claims, catalog, max = PATH_MAX_POSTS } = args;
  const byPost = new Map<string, PathClaim[]>();
  for (const pc of claims) {
    const list = byPost.get(pc.claim.sourceId);
    if (list) list.push(pc);
    else byPost.set(pc.claim.sourceId, [pc]);
  }
  const drawn: DrawnPost[] = [];
  for (const postId of orderPostIds(version, rule, byPost.keys())) {
    if (drawn.length >= max) break;
    const one = drawOnePost(version, rule, byPost.get(postId)!, catalog);
    if (one) drawn.push(one);
  }
  return { drawn, usable: drawn.length };
}

/** The drawn posts judged: every case run through `verifyClaim`, leaks counted per kind. */
export function measureDrawn(args: {
  version: string;
  rule: PassPathRule;
  drawn: readonly DrawnPost[];
  catalog: readonly Drone[];
  /** The kinds that count; for a held path, the ones that counted when it was held. */
  counted: readonly string[];
  verify?: typeof verifyClaim;
}): PathMeasurement {
  const { version, rule, drawn, catalog, counted, verify = verifyClaim } = args;
  const kinds: Record<string, PathKindTally> = Object.fromEntries(
    aimedKinds(rule).map((k) => [
      k,
      {
        built: 0,
        leaked: 0,
        counts: counted.includes(k),
        knownLeak: KNOWN_LEAK_KINDS[rule].includes(k),
      },
    ]),
  );
  let leaks = 0;
  for (const d of drawn) {
    let leakedCounting = false;
    for (const c of d.cases) {
      const tally = kinds[c.mutation!];
      if (!tally) continue;
      tally.built++;
      const verdict = verify({
        drone: c.drone,
        spec: c.spec,
        claim: c.claim,
        text: c.text,
        catalog,
        at: AT,
      });
      if (verdict?.state !== "verified") continue;
      tally.leaked++;
      if (tally.counts) leakedCounting = true;
    }
    if (leakedCounting) leaks++;
  }
  const posts = drawn.length;
  const countedSorted = Object.entries(kinds)
    .filter(([, t]) => t.counts)
    .map(([k]) => k)
    .sort();
  return {
    version,
    rule,
    posts,
    leaks,
    rate: posts ? leaks / posts : 0,
    bound: errorRateUpperBound(posts, leaks),
    verdict: pathVerdict(posts, leaks, countedSorted.length > 0),
    kinds,
    counted: countedSorted,
  };
}

export type PathLook =
  | { kind: "too_few"; usable: number }
  | { kind: "measured"; usable: number; measurement: PathMeasurement };

/**
 * The look at a path once its posts are drawn. Under `minPosts` usable posts it is "too few to
 * tell" and returns no measurement. `counted` overrides which kinds count (a held path keeps
 * counting the kinds that counted when it was held, whatever the known-leak file says by then).
 */
export function judgePath(args: {
  version: string;
  rule: PassPathRule;
  drawn: readonly DrawnPost[];
  catalog: readonly Drone[];
  counted?: readonly string[];
  minPosts?: number;
  verify?: typeof verifyClaim;
}): PathLook {
  const { version, rule, drawn, catalog, minPosts = PATH_MIN_POSTS } = args;
  if (drawn.length < minPosts) return { kind: "too_few", usable: drawn.length };
  return {
    kind: "measured",
    usable: drawn.length,
    measurement: measureDrawn({
      version,
      rule,
      drawn,
      catalog,
      counted: args.counted ?? countingKinds(rule),
      ...(args.verify ? { verify: args.verify } : {}),
    }),
  };
}

/** One look at one path on claims already loaded with their posts: draw, build, judge. */
export function lookAtPath(args: {
  version: string;
  rule: PassPathRule;
  claims: readonly PathClaim[];
  catalog: readonly Drone[];
  counted?: readonly string[];
  minPosts?: number;
  max?: number;
  verify?: typeof verifyClaim;
}): PathLook {
  const { version, rule, claims, catalog } = args;
  const { drawn } = drawPathPosts({
    version,
    rule,
    claims,
    catalog,
    ...(args.max !== undefined ? { max: args.max } : {}),
  });
  return judgePath({
    version,
    rule,
    drawn,
    catalog,
    ...(args.counted ? { counted: args.counted } : {}),
    ...(args.minPosts !== undefined ? { minPosts: args.minPosts } : {}),
    ...(args.verify ? { verify: args.verify } : {}),
  });
}
