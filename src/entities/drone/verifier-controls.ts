/**
 * The verifier controls (migrations/025, 032): what the second reader's verdicts are measured
 * against when the answer is known by construction. Pure. Three kinds, all asked through the real
 * question builder:
 *  - altered: a verified claim whose figure was changed to one its post does not contain; a
 *    "supported" is a false support (it did not notice a wrong figure);
 *  - true: a verified claim shown unaltered; a "contradicted" is a false objection (it opposed a
 *    right claim), a "not_found" or "uncertain" is a miss and is not one;
 *  - wrong system: a verified claim asked about another system the post does not name; a
 *    "supported" is a false support of the identity kind.
 * Nothing here reads or writes the catalogue, and nothing here reads the audit.
 */
import { alteredReading, AUDIT_BUDGET, errorRateUpperBound, type AuditLanguage } from "./audit";
import { catalogNames } from "./catalog-names";
import { cleanReading } from "./claim-reading";
import { ANALYST_SOURCE } from "./claim-review";
import { textHash } from "./entailment";
import { readerOpposes } from "./entailment-verdict";
import { mentionsName } from "./name-key";
import type { Drone, SpecAttribute, SpecClaim, StoredEntailmentVerdict } from "./types";
import { figuresIn } from "./value-in-quote";
import { claimStratum } from "./reader-vote";

export type ControlKind = "altered" | "true" | "wrong_system";

/**
 * The altered value a control shows: the claim's clean reading (the value a real question carries)
 * with every figure scaled to one the post does not contain. Undefined when no factor works.
 */
export function alteredControlValue(
  spec: SpecAttribute,
  claim: SpecClaim,
  postText: string,
): string | undefined {
  return alteredReading(cleanReading(spec, claim), figuresIn(postText));
}

/** Fewer decided answers than this and a stratum's bound says nothing a person should act on. */
export const STRATUM_MIN = 20;

/** A verified claim the controls may draw, with what the server needs to ask about it. */
export interface ControlCandidate {
  drone: Drone;
  spec: SpecAttribute;
  claim: SpecClaim & { id: string; sourceId: string };
  family: string;
  language: AuditLanguage;
}

/**
 * Machine-verified claims a control may be built from: a stable id and a source post, verified
 * with a passing unit check (the same test the audit uses to draw its altered controls), not an
 * analyst's entry, not one an analyst rejected or a unit correction replaced (a right-as-asked
 * control rests on the claim being right as the post states it), and not already asked at the
 * current entailment version (a claim has at most one control per version, of whatever kind).
 *
 * Family and language are derived as the audit sampler derives them. The language reads the post
 * when `postTexts` has it, as the audit does; without it, the claim's own quote stands in.
 */
export function controlCandidates(
  drones: readonly Drone[],
  alreadyAsked: ReadonlySet<string>,
  postTexts: ReadonlyMap<string, string> = new Map(),
): ControlCandidate[] {
  return drones.flatMap((drone) =>
    drone.specs.flatMap((spec) =>
      spec.claims.flatMap((claim): ControlCandidate[] => {
        if (!claim.id || !claim.sourceId) return [];
        if (claim.source === ANALYST_SOURCE || claim.extractionEngine === "analyst") return [];
        if (alreadyAsked.has(claim.id)) return [];
        if (claim.review?.verdict === "rejected" || claim.autoCorrection?.applied) return [];
        const verification = claim.verification;
        if (verification?.state !== "verified") return [];
        if (!verification.checks.some((c) => c.kind === "unit_dimension" && c.verdict === "pass"))
          return [];
        // The same derivation the reader's vote is counted under (reader-vote.ts).
        const { family, language } = claimStratum(spec, claim, postTexts.get(claim.sourceId));
        return [
          {
            drone,
            spec,
            claim: claim as SpecClaim & { id: string; sourceId: string },
            family,
            language,
          },
        ];
      }),
    ),
  );
}

/** One answer of the second reader to a control, as stored. */
export interface ControlAnswer {
  verdict: StoredEntailmentVerdict;
  family?: string | null;
  language?: string | null;
  /** Absent on rows written before migration 032: the altered-figure kind. */
  kind?: ControlKind | null;
}

const kindOf = (r: ControlAnswer): ControlKind => r.kind ?? "altered";

export interface ControlSummary {
  asked: number;
  supported: number;
  /**
   * The reader opposed the control: contradicted, not found, or the legacy "unsupported". An
   * altered or wrong-system control is wrong by construction, so either of the first two is a
   * catch; they are not told apart.
   */
  unsupported: number;
  uncertain: number;
  /** One-sided 95 % upper bound on how often the reader's "supported" is a false support. */
  falseSupportBound: number;
}

/** The reader on controls that are right as asked: how often it objects to a right claim. */
export interface TrueControlSummary {
  asked: number;
  supported: number;
  /** "contradicted": the reader opposed a claim the post states. */
  falseObjections: number;
  /** "not_found", the legacy "unsupported" and "uncertain": a miss, never a false objection. */
  missed: number;
  /** One-sided 95 % upper bound on how often the reader's "contradicted" is a false objection. */
  falseObjectionBound: number;
}

export type StratumStatus = "within" | "over" | "too_few";

/** Which votes a stratum holds today and, when it does not hold one, why not. */
export interface StratumVotes {
  support: boolean;
  supportWhy: string;
  objection: boolean;
  objectionWhy: string;
}

export interface ControlStratum extends ControlSummary {
  family: string;
  language: string;
  /** The altered-figure controls' status, the support vote's first condition. */
  status: StratumStatus;
  /** Controls about a system the post does not name; a "supported" here is a false support. */
  wrongSystem: ControlSummary & { status: StratumStatus };
  trueControls: TrueControlSummary & { status: StratumStatus };
  votes: StratumVotes;
}

function summarize(rows: readonly ControlAnswer[]): ControlSummary {
  const supported = rows.filter((r) => r.verdict === "supported").length;
  const unsupported = rows.filter((r) => readerOpposes(r.verdict)).length;
  return {
    asked: rows.length,
    supported,
    unsupported,
    uncertain: rows.length - supported - unsupported,
    falseSupportBound: errorRateUpperBound(supported + unsupported, supported),
  };
}

/**
 * The reader's record on the altered-figure controls. Uncertain answers are not decided, so the
 * bound is over supported + unsupported, with the supported ones as the errors.
 */
export function summarizeControls(rows: readonly ControlAnswer[]): ControlSummary {
  return summarize(rows.filter((r) => kindOf(r) === "altered"));
}

/** The record on controls asked about a system the post does not name. */
export function summarizeWrongSystemControls(rows: readonly ControlAnswer[]): ControlSummary {
  return summarize(rows.filter((r) => kindOf(r) === "wrong_system"));
}

/**
 * The record on right claims shown unaltered. Decided answers are "supported" and "contradicted";
 * a "not_found" is a miss, because a figure the reader could not find is not one it denied.
 */
export function summarizeTrueControls(rows: readonly ControlAnswer[]): TrueControlSummary {
  const mine = rows.filter((r) => kindOf(r) === "true");
  const supported = mine.filter((r) => r.verdict === "supported").length;
  const falseObjections = mine.filter((r) => r.verdict === "contradicted").length;
  return {
    asked: mine.length,
    supported,
    falseObjections,
    missed: mine.length - supported - falseObjections,
    falseObjectionBound: errorRateUpperBound(supported + falseObjections, falseObjections),
  };
}

const statusOf = (decided: number, bound: number): StratumStatus =>
  decided < STRATUM_MIN ? "too_few" : bound > AUDIT_BUDGET ? "over" : "within";

const percent = (n: number) => `${(n * 100).toFixed(1)} %`;

/**
 * Which votes a stratum holds. Support needs the altered-figure bound within budget and, once the
 * stratum has STRATUM_MIN decided wrong-system controls, theirs too; before that the support vote
 * is not held back for lack of that data. Objection needs STRATUM_MIN decided true controls with
 * the false-objection bound within budget.
 */
function votesOf(
  altered: ControlSummary & { status: StratumStatus },
  wrong: ControlSummary & { status: StratumStatus },
  right: TrueControlSummary & { status: StratumStatus },
): StratumVotes {
  const decidedAltered = altered.supported + altered.unsupported;
  const decidedWrong = wrong.supported + wrong.unsupported;
  const decidedRight = right.supported + right.falseObjections;
  let supportWhy: string;
  if (altered.status === "too_few")
    supportWhy = `only ${decidedAltered} decided altered-figure controls, ${STRATUM_MIN} needed`;
  else if (altered.status === "over")
    supportWhy = `altered-figure false-support bound ${percent(altered.falseSupportBound)} is over budget`;
  else if (wrong.status === "over")
    supportWhy = `wrong-system false-support bound ${percent(wrong.falseSupportBound)} is over budget`;
  else if (wrong.status === "too_few")
    supportWhy = `altered-figure bound within budget; ${decidedWrong} of ${STRATUM_MIN} wrong-system controls decided, so the vote is not held back yet`;
  else supportWhy = "altered-figure and wrong-system bounds within budget";
  const objectionWhy =
    right.status === "too_few"
      ? `only ${decidedRight} decided true controls, ${STRATUM_MIN} needed`
      : right.status === "over"
        ? `false-objection bound ${percent(right.falseObjectionBound)} is over budget`
        : "false-objection bound within budget";
  return {
    support: altered.status === "within" && wrong.status !== "over",
    supportWhy,
    objection: right.status === "within",
    objectionWhy,
  };
}

/**
 * The same record per family and language, worst first: an over-budget stratum before one that
 * is too small to judge, and within each group the higher bound first (by the altered-figure
 * controls, as before).
 */
export function controlStrata(rows: readonly ControlAnswer[]): ControlStratum[] {
  const groups = new Map<string, { family: string; language: string; rows: ControlAnswer[] }>();
  for (const r of rows) {
    const family = r.family ?? "";
    const language = r.language ?? "";
    const key = `${family}\u0000${language}`;
    const g = groups.get(key) ?? { family, language, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  const rank = { over: 0, too_few: 1, within: 2 } as const;
  return [...groups.values()]
    .map((g): ControlStratum => {
      const s = summarizeControls(g.rows);
      const status = statusOf(s.supported + s.unsupported, s.falseSupportBound);
      const w = summarizeWrongSystemControls(g.rows);
      const wrongSystem = {
        ...w,
        status: statusOf(w.supported + w.unsupported, w.falseSupportBound),
      };
      const t = summarizeTrueControls(g.rows);
      const trueControls = {
        ...t,
        status: statusOf(t.supported + t.falseObjections, t.falseObjectionBound),
      };
      return {
        ...s,
        family: g.family,
        language: g.language,
        status,
        wrongSystem,
        trueControls,
        votes: votesOf({ ...s, status }, wrongSystem, trueControls),
      };
    })
    .sort(
      (a, b) =>
        rank[a.status] - rank[b.status] ||
        b.falseSupportBound - a.falseSupportBound ||
        a.family.localeCompare(b.family) ||
        a.language.localeCompare(b.language),
    );
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether the post names the system. A wrong-system control needs a stricter test than the matcher
 * the extractor and verifier share (name-key.ts), because that matcher refuses a case ending
 * before a digit ("Орлана-10"), which keeps "Lancet-3" apart from "Lancet-3M" but would let a
 * post that names the system through. So any name as a bare substring counts, and so does a name
 * with up to three letters inserted before its number.
 */
export function postNamesSystem(text: string, system: Drone): boolean {
  const lower = text.toLowerCase();
  return catalogNames(system).some((n) => {
    const name = n.trim().toLowerCase();
    if (mentionsName(text, n) || lower.includes(name)) return true;
    const split = /^(.*\p{L})([\s-]*\d.*)$/u.exec(name);
    return (
      !!split &&
      new RegExp(`${escapeRe(split[1]!)}\\p{L}{1,3}${escapeRe(split[2]!)}`, "u").test(lower)
    );
  });
}

/** One system, a variant, a merge or a name apart: not "another system" for a wrong-system control. */
function related(a: Drone, b: Drone): boolean {
  if (a.id === b.id || a.mergedInto === b.id || b.mergedInto === a.id) return true;
  if (a.mergedInto && a.mergedInto === b.mergedInto) return true;
  if (a.variantOfId === b.id || b.variantOfId === a.id) return true;
  if (a.variantIds?.includes(b.id) || b.variantIds?.includes(a.id)) return true;
  if (a.relations?.some((r) => r.targetSystemId === b.id)) return true;
  if (b.relations?.some((r) => r.targetSystemId === a.id)) return true;
  const theirs = catalogNames(b).map((n) => n.trim().toLowerCase());
  return catalogNames(a).some((n) => {
    const mine = n.trim().toLowerCase();
    return theirs.some((m) => mine.includes(m) || m.includes(mine));
  });
}

/**
 * The system a wrong-system control asks about: another entry the post names neither by name nor
 * by any alias, and not a variant, merge or name neighbour of the claim's own. A sibling is
 * preferred: the same domain, then one that carries the same attribute. Stable for a claim, so a
 * run repeats itself. Undefined when no entry qualifies.
 */
export function wrongSystemFor(
  c: ControlCandidate,
  drones: readonly Drone[],
  postText: string,
): Drone | undefined {
  const rank = (d: Drone) =>
    (d.domain === c.drone.domain ? 0 : 2) + (d.specs.some((s) => s.key === c.spec.key) ? 0 : 1);
  return drones
    .filter(
      (d) => catalogNames(d).length > 0 && !related(c.drone, d) && !postNamesSystem(postText, d),
    )
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        textHash(`${c.claim.id}|${a.id}`).localeCompare(textHash(`${c.claim.id}|${b.id}`)),
    )[0];
}
