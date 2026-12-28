import { attributeFamily } from "@/entities/drone/audit";
import { phoneticKey } from "@/entities/drone/name-key";
import type { Candidate, Extraction } from "@/entities/drone/types";
import { comparableSpecs, type Norm } from "./compare";
import type { ProbeCheck } from "@/shared/contracts/probe-repo";
import type { EvalFixture } from "./evaluation-types";
import { specMatches } from "./fixture-check";

/**
 * Grading of one known-answer probe (probes.server.ts): what the production chain would have
 * stored for a post whose answer is known, against that answer. Pure.
 *
 * Three kinds of check, each decided as ok, missed or wrong:
 *  - identity: the system the post names. Wrong when the post is filed under another entry.
 *  - figure: a figure the post states, on the system it belongs to. Wrong when it lands on another
 *    system, missed when it is not produced at all.
 *  - forbid: a figure the post must not yield (a known bad reading). Wrong when it is produced.
 * A miss loses a fact; a wrong check files a false one, which is what the bound is set on.
 */

/**
 * The rules a reading is graded by: gradeProbe, specMatches and what they call. Raise it with any
 * change that can grade the same reading differently. It opens every stored check digest, so loops
 * compare only readings graded alike: a grader change starts a new baseline instead of passing for
 * a better or worse chain. 1: the figure's point only (digests with no prefix). 2: a figure read
 * with its bound.
 */
export const PROBE_GRADER_VERSION = 2;
const GRADER_PREFIX = `g${PROBE_GRADER_VERSION}:`;

/** The stored digest of a check, from the digest of its post and expected answer. */
export const gradedDigest = (digest: string) => GRADER_PREFIX + digest;

/** The digest of a check's post and expected answer, whichever rules graded it. */
export const questionOf = (checkDigest: string) => checkDigest.replace(/^g\d+:/, "");

/** Whether a stored check was graded by the rules in force. False for one with no digest. */
export const gradedAlike = (r: { checkDigest?: string }) =>
  !!r.checkDigest?.startsWith(GRADER_PREFIX);

/** What the pipeline would have stored: the primary candidate first, then the related ones. */
export interface ProbeOutcome {
  candidates: readonly Candidate[];
  /** The names an existing catalogue entry answers to (name and aliases). */
  entryNames: (id: string) => readonly string[];
}

const keysOf = (names: readonly (string | undefined)[]) =>
  new Set(names.filter((n): n is string => !!n?.trim()).map(phoneticKey));

function candidateNames(e: Extraction): string[] {
  return [e.name, ...(e.aliases ?? []), ...(e.systems ?? []).map((s) => s.name)].filter(
    (n): n is string => !!n?.trim(),
  );
}

/**
 * The names a candidate is filed as when a post's answers name each figure's system: its own name
 * and aliases, and `systems` only when it lists one. A candidate that lists several systems but
 * was not split into them is not each of them, or a figure filed under the wrong one would pass.
 */
function filedNames(e: Extraction): string[] {
  return [
    e.name,
    ...(e.aliases ?? []),
    ...((e.systems?.length ?? 0) <= 1 ? (e.systems ?? []).map((s) => s.name) : []),
  ].filter((n): n is string => !!n?.trim());
}

const showFigure = (w: { value?: number | string; unit?: string }) =>
  w.value === undefined ? "any value" : `${w.value}${w.unit ? ` ${w.unit}` : ""}`;

const showNorm = (g: Norm) =>
  `${g.canonical ?? g.value}${(g.canonicalUnit ?? g.unit) ? ` ${g.canonicalUnit ?? g.unit}` : ""}`;

/** Who a candidate is filed as: its matched entry's name, else its own. */
function filedAs(c: Candidate, outcome: ProbeOutcome): string | undefined {
  const id = c.extraction.matchId;
  if (id) return outcome.entryNames(id)[0] ?? id;
  return c.extraction.name ?? undefined;
}

export function gradeProbe(
  fx: EvalFixture & { forbidOnTarget?: { semantic: string; value: number; unit?: string }[] },
  outcome: ProbeOutcome,
): ProbeCheck[] {
  const checks: ProbeCheck[] = [];
  const cands = outcome.candidates;
  const specsOf = new Map(cands.map((c) => [c, comparableSpecs(c.extraction)]));
  /** The keys an expected name answers to: its own, and its other names in the post. */
  const keysFor = (name: string) => keysOf([name, ...(fx.sameSystem?.[name] ?? [])]);
  const expectedKeys = new Set((fx.expectNames ?? []).flatMap((n) => [...keysFor(n)]));

  // Per candidate: does it stand for the expected system, for another one, or for none named?
  type Standing = "expected" | "other" | "unnamed";
  // With per-system answers, a candidate is each system only by the names it is filed as.
  const perSystem = fx.expect.some((e) => e.system);
  const ownNames = perSystem ? filedNames : candidateNames;
  const standing = new Map<Candidate, Standing>();
  for (const c of cands) {
    if (!expectedKeys.size) {
      standing.set(c, "expected");
      continue;
    }
    const own = keysOf(ownNames(c.extraction));
    const matched = c.extraction.matchId
      ? keysOf(outcome.entryNames(c.extraction.matchId))
      : undefined;
    const names = [...expectedKeys].some((k) => own.has(k) || matched?.has(k));
    // A match on an entry that does not answer to the expected name files it under that entry,
    // whatever the candidate itself calls the system.
    if (matched && ![...expectedKeys].some((k) => matched.has(k))) standing.set(c, "other");
    else if (names) standing.set(c, "expected");
    else if (!c.extraction.matchId && !c.extraction.name) standing.set(c, "unnamed");
    else standing.set(c, "other");
  }

  for (const name of fx.expectNames ?? []) {
    const keys = [...keysFor(name)];
    const naming = cands.filter((c) => {
      const own = keysOf(ownNames(c.extraction));
      const matched = c.extraction.matchId
        ? keysOf(outcome.entryNames(c.extraction.matchId))
        : null;
      return keys.some((k) => own.has(k) || !!matched?.has(k));
    });
    const right = naming.find((c) => standing.get(c) === "expected");
    const misfiled = naming.find((c) => standing.get(c) === "other");
    const primary = cands[0];
    if (right) {
      checks.push({
        kind: "identity",
        family: "identity",
        expected: name,
        got: filedAs(right, outcome) ?? name,
        result: "ok",
      });
    } else if (misfiled) {
      const under = filedAs(misfiled, outcome);
      checks.push({
        kind: "identity",
        family: "identity",
        expected: name,
        ...(under ? { got: under } : {}),
        result: "wrong",
        detail: `named, but filed under ${under ?? "another entry"}`,
      });
    } else {
      const got = primary ? filedAs(primary, outcome) : undefined;
      checks.push({
        kind: "identity",
        family: "identity",
        expected: name,
        ...(got ? { got } : {}),
        result: "missed",
        detail: got ? "the post was read as another system" : "no system was identified",
      });
    }
  }

  const onRightAll = cands.filter((c) => standing.get(c) !== "other");
  const onOtherAll = cands.filter((c) => standing.get(c) === "other");
  /** Whether a candidate is filed as `name`: its own names or its matched entry's. */
  const names = (c: Candidate, name: string) => {
    const own = keysOf(filedNames(c.extraction));
    const matched = c.extraction.matchId
      ? keysOf(outcome.entryNames(c.extraction.matchId))
      : undefined;
    return [...keysFor(name)].some((k) => own.has(k) || !!matched?.has(k));
  };
  for (const e of fx.expect) {
    const family = attributeFamily(e.semantic);
    const expected = `${e.semantic} = ${showFigure(e)}${e.system ? ` on ${e.system}` : ""}`;
    // A figure with its own system is graded on that system's candidate alone; on any other
    // candidate, another expected system's included, it is filed falsely.
    const onRight = e.system ? onRightAll.filter((c) => names(c, e.system!)) : onRightAll;
    // A candidate with no name and no entry is not filed under any system: what it holds is
    // missed, not filed falsely.
    const onOther = e.system
      ? cands.filter((c) => !onRight.includes(c) && standing.get(c) !== "unnamed")
      : onOtherAll;
    const hit = onRight.flatMap((c) => specsOf.get(c)!).find((g) => specMatches(g, e));
    if (hit) {
      checks.push({
        kind: "figure",
        family,
        semantic: e.semantic,
        expected,
        got: showNorm(hit),
        result: "ok",
      });
      continue;
    }
    const elsewhere = onOther.find((c) => specsOf.get(c)!.some((g) => specMatches(g, e)));
    if (elsewhere) {
      const under = filedAs(elsewhere, outcome);
      const got = specsOf.get(elsewhere)!.find((g) => specMatches(g, e))!;
      checks.push({
        kind: "figure",
        family,
        semantic: e.semantic,
        expected,
        got: showNorm(got),
        result: "wrong",
        detail: `produced, but on ${under ?? "another system"}`,
      });
      continue;
    }
    const sameKey = onRight.flatMap((c) => specsOf.get(c)!).find((g) => g.semantic === e.semantic);
    checks.push({
      kind: "figure",
      family,
      semantic: e.semantic,
      expected,
      ...(sameKey ? { got: showNorm(sameKey) } : {}),
      result: "missed",
      ...(sameKey ? { detail: "another value under the same key" } : {}),
    });
  }

  // Another system's figure added to the post (a distractor): it belongs to that system, and on
  // the post's own system it is a false fact. On the other system, or nowhere, it is fine.
  for (const f of fx.forbidOnTarget ?? []) {
    const hit = onRightAll.flatMap((c) => specsOf.get(c)!).find((g) => specMatches(g, f));
    checks.push({
      kind: "distractor",
      family: attributeFamily(f.semantic),
      semantic: f.semantic,
      expected: `not ${f.semantic} = ${showFigure(f)} on this system`,
      ...(hit
        ? { got: showNorm(hit), detail: "another system's figure filed under this one" }
        : {}),
      result: hit ? "wrong" : "ok",
    });
  }

  for (const f of fx.forbid ?? []) {
    const hit = cands.flatMap((c) => specsOf.get(c)!).find((g) => specMatches(g, f));
    checks.push({
      kind: "forbid",
      family: attributeFamily(f.semantic),
      semantic: f.semantic,
      expected: `no ${f.semantic} = ${showFigure(f)}`,
      ...(hit ? { got: showNorm(hit) } : {}),
      result: hit ? "wrong" : "ok",
    });
  }
  return checks;
}

/**
 * The model route a probe ran on: "heuristic" when no model answered, else the models in the
 * order they answered. The stratum a probe's checks are counted in, beside family and language.
 */
export function probeRoute(e: Extraction | undefined): string {
  const m = e?.metadata;
  if (!m || m.engine === "heuristic") return "heuristic";
  // Two heuristic passes combine to "combined" with no model named: still no model read it.
  const models = m.models?.length ? m.models : m.model ? [m.model] : [];
  return models.length ? [...new Set(models)].join(" + ") : "heuristic";
}
