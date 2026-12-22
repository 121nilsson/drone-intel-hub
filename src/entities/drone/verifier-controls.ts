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
import { qualifierBeforeFigure } from "@/entities/normalization/numeric";
import { alteredReading, AUDIT_BUDGET, errorRateUpperBound, type AuditLanguage } from "./audit";
import { catalogNames } from "./catalog-names";
import { cleanReading } from "./claim-reading";
import { ANALYST_SOURCE, claimGrade } from "./claim-review";
import { suspectVoice } from "@/entities/dispatch/injection-scan";
import { ENTAILMENT_VERSION, textHash } from "./entailment";
import { readerOpposes } from "./entailment-verdict";
import { mentionsName } from "./name-key";
import type { Drone, SpecAttribute, SpecClaim, StoredEntailmentVerdict } from "./types";
import { figuresIn } from "./value-in-quote";
import { claimStratum } from "./reader-vote";

export type ControlKind = "altered" | "true" | "wrong_system";

/**
 * The altered value a control shows: the claim's clean reading (the value a real question carries)
 * with every figure scaled to one the post does not contain. Undefined when no factor works, and for
 * a "less than": a larger bound is still true ("less than 5 kg" is also less than 15), so a reader
 * that rightly supported it was counted as wrong.
 */
export function alteredControlValue(
  spec: SpecAttribute,
  claim: SpecClaim,
  postText: string,
): string | undefined {
  const reading = cleanReading(spec, claim);
  if (qualifierBeforeFigure(reading) === "less_than") return undefined;
  return alteredReading(reading, figuresIn(postText));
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
  /** The one kind this claim may be asked as (`supportedCandidates`); absent, any of the three. */
  only?: ControlKind;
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
  return candidatesWhere(
    drones,
    alreadyAsked,
    postTexts,
    (c) => c.verification?.state === "verified",
  );
}

/**
 * Uncertain claims the reader itself called "supported", which may be asked with an altered figure
 * and as nothing else. A figure the post does not contain is wrong whatever the checks made of the
 * claim it was built from, so that answer needs no verified claim; a control that is right as asked
 * does, and is never drawn here.
 *
 * Without these the vote waited for the very claims whose absence it exists to make up for: a
 * stratum most of whose claims the checks leave uncertain ran out of verified ones before its bound
 * could close, and the reader's answers there never counted. The reader's own "supported" is
 * required because those are the claims a vote confirms, and because a claim it refused as it stands
 * would be refused again for that reason and not for the figure, which would flatter the reader.
 */
export function supportedCandidates(
  drones: readonly Drone[],
  alreadyAsked: ReadonlySet<string>,
  postTexts: ReadonlyMap<string, string> = new Map(),
): ControlCandidate[] {
  return candidatesWhere(
    drones,
    alreadyAsked,
    postTexts,
    (c) =>
      c.verification?.state === "uncertain" &&
      c.entailment?.verdict === "supported" &&
      c.entailment.independence === "checked" &&
      c.entailment.version === ENTAILMENT_VERSION,
  ).map((c) => ({ ...c, only: "altered" as const }));
}

function candidatesWhere(
  drones: readonly Drone[],
  alreadyAsked: ReadonlySet<string>,
  postTexts: ReadonlyMap<string, string>,
  eligible: (claim: SpecClaim) => boolean,
): ControlCandidate[] {
  return drones.flatMap((drone) =>
    drone.specs.flatMap((spec) =>
      spec.claims.flatMap((claim): ControlCandidate[] => {
        if (!claim.id || !claim.sourceId) return [];
        if (claim.source === ANALYST_SOURCE || claim.extractionEngine === "analyst") return [];
        if (alreadyAsked.has(claim.id)) return [];
        if (claim.review?.verdict === "rejected" || claim.autoCorrection?.applied) return [];
        if (!eligible(claim)) return [];
        const checks = claim.verification?.checks ?? [];
        if (!checks.some((c) => c.kind === "unit_dimension" && c.verdict === "pass")) return [];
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

/**
 * Claims per stratum (`needKey`) that a support vote there would confirm on the next run: the
 * reader has already found them in their post, independently, and only the vote is missing. An
 * uncertain claim it has not read, or did not support, gains nothing from a vote.
 */
export function waitingByStratum(
  drones: readonly Drone[],
  postTexts: ReadonlyMap<string, string> = new Map(),
): Map<string, number> {
  const out = new Map<string, number>();
  for (const drone of drones)
    for (const spec of drone.specs)
      for (const claim of spec.claims) {
        const e = claim.entailment;
        if (e?.verdict !== "supported" || e.independence !== "checked" || suspectVoice(claim))
          continue;
        const wouldConfirm =
          claimGrade(claim) === "unconfirmed" &&
          claimGrade({ ...claim, entailment: { ...e, vote: true } }) === "confirmed";
        if (!wouldConfirm) continue;
        // Counted where the vote is: the stratum the reading was stamped with (reader-vote.ts).
        const { family, language } =
          e.stratum ?? claimStratum(spec, claim, postTexts.get(claim.sourceId ?? ""));
        const key = needKey(family, language);
        out.set(key, (out.get(key) ?? 0) + 1);
      }
  return out;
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
 * Why a stratum's bound is over the budget. "rate": its own error rate is over the budget, so the
 * reader errs too often. "short": the rate is within the budget but the stratum has too few
 * decided answers for the bound to show it - 0 of 22 is a reader that has not erred, not one that
 * errs - and `more` clean answers would bring it there (decidedStillNeeded). The status and the
 * vote are the same either way; only what the page and the reason say differs.
 */
export function overBudgetReason(
  decided: number,
  errors: number,
): { kind: "rate" } | { kind: "short"; more: number } {
  if (decided === 0 || errors / decided > AUDIT_BUDGET) return { kind: "rate" };
  return { kind: "short", more: decidedStillNeeded(decided, errors) };
}

const overWhy = (what: string, decided: number, errors: number, bound: number): string => {
  const reason = overBudgetReason(decided, errors);
  return reason.kind === "short"
    ? `${errors} ${what}s in ${decided} decided controls, within budget so far, but ${reason.more} more are needed before the bound (${percent(bound)}) is under ${percent(AUDIT_BUDGET)}`
    : `${what} bound ${percent(bound)} is over budget`;
};

/**
 * Which votes a stratum holds. Support needs the altered-figure bound within budget. The
 * wrong-system controls are a second test that can only take the vote away, and they do so when
 * they show the reader erring: STRATUM_MIN decided answers with their own error rate over the
 * budget. A record that is within the budget so far but too short for its bound takes nothing
 * away, as a record of fewer than STRATUM_MIN never did: until 2026-12-14 it did, so a stratum
 * with no error at all lost its vote between its 20th and its 59th clean answer, and more
 * evidence of the same kind counted against the reader. Objection needs STRATUM_MIN decided true
 * controls with the false-objection bound within budget.
 */
function votesOf(
  altered: ControlSummary & { status: StratumStatus },
  wrong: ControlSummary & { status: StratumStatus },
  right: TrueControlSummary & { status: StratumStatus },
): StratumVotes {
  const decidedAltered = altered.supported + altered.unsupported;
  const decidedWrong = wrong.supported + wrong.unsupported;
  const decidedRight = right.supported + right.falseObjections;
  const wrongErrs =
    wrong.status === "over" && overBudgetReason(decidedWrong, wrong.supported).kind === "rate";
  let supportWhy: string;
  if (altered.status === "too_few")
    supportWhy = `only ${decidedAltered} decided altered-figure controls, ${STRATUM_MIN} needed`;
  else if (altered.status === "over")
    supportWhy = overWhy(
      "altered-figure false support",
      decidedAltered,
      altered.supported,
      altered.falseSupportBound,
    );
  else if (wrongErrs)
    supportWhy = overWhy(
      "wrong-system false support",
      decidedWrong,
      wrong.supported,
      wrong.falseSupportBound,
    );
  else if (wrong.status === "over")
    supportWhy = `altered-figure bound within budget; ${wrong.supported} wrong-system false supports in ${decidedWrong} decided controls, within budget so far, so the vote is not held back (${decidedStillNeeded(decidedWrong, wrong.supported)} more until that bound is under ${percent(AUDIT_BUDGET)} too)`;
  else if (wrong.status === "too_few")
    supportWhy = `altered-figure bound within budget; ${decidedWrong} of ${STRATUM_MIN} wrong-system controls decided, so the vote is not held back yet`;
  else supportWhy = "altered-figure and wrong-system bounds within budget";
  const objectionWhy =
    right.status === "too_few"
      ? `only ${decidedRight} decided true controls, ${STRATUM_MIN} needed`
      : right.status === "over"
        ? overWhy("false objection", decidedRight, right.falseObjections, right.falseObjectionBound)
        : "false-objection bound within budget";
  return {
    support: altered.status === "within" && !wrongErrs,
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

/** The tie order when two kinds have been asked equally often in a stratum. */
export const CONTROL_KIND_ORDER: readonly ControlKind[] = ["altered", "wrong_system", "true"];

/** The kinds a claim may still be asked as: those it allows and has not been asked. */
export const kindsLeft = (
  c: Pick<ControlCandidate, "claim" | "only">,
  asked: Readonly<Record<ControlKind, ReadonlySet<string>>>,
): ControlKind[] =>
  CONTROL_KIND_ORDER.filter((k) => (!c.only || c.only === k) && !asked[k].has(c.claim.id));

/** The most decided answers a stratum is ever said to lack: a rate that never gets there stops here. */
const NEED_CAP = 400;

/**
 * How many more decided answers a stratum needs before its bound is within the budget, if none of
 * them is an error: at least STRATUM_MIN decided in all, and the one-sided bound at or under
 * AUDIT_BUDGET. 0 once it is there. The bound only falls as answers are added, so it is searched
 * for, not counted up to.
 */
export function decidedStillNeeded(decided: number, errors: number): number {
  const there = (n: number) =>
    decided + n >= STRATUM_MIN && errorRateUpperBound(decided + n, errors) <= AUDIT_BUDGET;
  if (there(0)) return 0;
  if (!there(NEED_CAP)) return NEED_CAP;
  let lo = 0;
  let hi = NEED_CAP;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (there(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Decided answers still lacking per kind, for each stratum that has any control. */
export type ControlNeeds = ReadonlyMap<string, Record<ControlKind, number>>;

/** The key a stratum has in ControlNeeds. */
export const needKey = (family: string, language: string) => `${family}|${language}`;

/**
 * Per family and language, how far each kind's record is from a decision (decidedStillNeeded),
 * measured as the strata themselves are: altered and wrong-system answers by their false supports,
 * true answers by their false objections. A stratum with no control yet is not in the map; the
 * caller treats it as needing the most (`decidedStillNeeded(0, 0)`).
 */
export function controlNeeds(rows: readonly ControlAnswer[]): ControlNeeds {
  return new Map(
    controlStrata(rows).map((s) => [
      needKey(s.family, s.language),
      {
        altered: decidedStillNeeded(s.supported + s.unsupported, s.supported),
        wrong_system: decidedStillNeeded(
          s.wrongSystem.supported + s.wrongSystem.unsupported,
          s.wrongSystem.supported,
        ),
        true: decidedStillNeeded(
          s.trueControls.supported + s.trueControls.falseObjections,
          s.trueControls.falseObjections,
        ),
      },
    ]),
  );
}

/** One control to ask: a claim, and the kind of question it is asked as. */
export interface ControlDraw<C extends ControlCandidate = ControlCandidate> {
  candidate: C;
  kind: ControlKind;
}

/**
 * Which controls to ask in one run. A verified claim may be asked once per kind (an altered
 * figure, as it is, about another system), never twice as the same kind: each kind's record counts
 * a claim at most once, so no rate is made of one claim read twice, and the three kinds are three
 * different questions whose answers feed different tests. At most one control per post per run,
 * and each pick takes the kind a claim's stratum has the fewest answers for among those it has
 * not been asked, as before. What changes is the order: posts whose stratum is furthest from a
 * decision on the kind they would be asked come first, provided the claims it has left can carry
 * it there (a stratum with 3 verified claims cannot reach 59 answers and is drawn after one that
 * can), and a stratum that already holds a decision (need 0) comes after every one that does not,
 * so a run's slots go where an answer can still move a vote.
 *
 * Before all of that come the strata where a support vote would confirm claims now (`waiting`)
 * and which their remaining claims can still carry to one, the most claims per missing answer
 * first. Such a stratum is asked the two kinds its support vote rests on, in step: whichever has
 * the fewer answers, until the wrong-system record is itself within the budget, as the kinds take
 * turns everywhere else. In step because that record can only take the
 * vote away, and the shorter it is the less it catches: a reader that supports 2 % of the altered
 * figures and 8 % of the wrong systems has its vote in 10 % of strata when the altered figures
 * first allow it, against 58 % if the wrong-system answers stop at STRATUM_MIN.
 *
 * This order does not bias a stratum's error rate. It decides how soon a stratum is asked. Which of
 * its claims is asked is still the newest post's, and never depends on an answer or on what the
 * reader is likely to say. An error makes a stratum's vote further off and so moves it back in the
 * order, which delays a vote and never grants one.
 *
 * What does bias the rate, in any order, is that the vote rule looks after every answer. A reader
 * that supports exactly 5 % of the altered figures passes at some point in 7.5 % of strata of 100
 * answers and 14.8 % of 300, against 4.8 % at the first look (59 answers); one that supports 8 %,
 * in 1.0 % and 1.1 %. Every answer counts at every look, so later errors take a lucky vote back;
 * but a stratum with a vote is asked last, so they come late.
 *
 * The vote rule itself is not this function's and does not change. `feasible` is asked lazily, in
 * order, because it reads the whole catalogue.
 */
export function planControls<C extends ControlCandidate>(input: {
  candidates: readonly C[];
  /** The claim ids already asked, per kind, for the current entailment version. */
  asked: Readonly<Record<ControlKind, ReadonlySet<string>>>;
  /** Answers per `family|language|kind` already stored. */
  answered: ReadonlyMap<string, number>;
  needs: ControlNeeds;
  /** Claims a vote would confirm, per stratum (`waitingByStratum`); absent means none waits. */
  waiting?: ReadonlyMap<string, number>;
  postAt: (sourceId: string) => number;
  feasible: (c: C, kind: ControlKind) => boolean;
  limit: number;
}): ControlDraw<C>[] {
  const { candidates, needs, postAt, feasible, limit } = input;
  const waitingOf = (c: C) => input.waiting?.get(needKey(c.family, c.language)) ?? 0;
  // Copies: the plan counts its own picks, and the caller's record is not its to change.
  const asked: Record<ControlKind, Set<string>> = {
    altered: new Set(input.asked.altered),
    wrong_system: new Set(input.asked.wrong_system),
    true: new Set(input.asked.true),
  };
  const answered = new Map(input.answered);
  const count = (c: C, kind: ControlKind) => answered.get(`${c.family}|${c.language}|${kind}`) ?? 0;
  const lacking = (c: C) => kindsLeft(c, asked);
  const nothing = decidedStillNeeded(0, 0);
  const needOf = (c: C, kind: ControlKind) =>
    needs.get(needKey(c.family, c.language))?.[kind] ?? nothing;
  const byPost = new Map<string, C[]>();
  for (const c of candidates)
    if (lacking(c).length)
      byPost.set(c.claim.sourceId, [...(byPost.get(c.claim.sourceId) ?? []), c]);

  const memo = new Map<string, boolean>();
  const can = (c: C, kind: ControlKind) => {
    const key = `${c.claim.id}|${kind}`;
    let v = memo.get(key);
    if (v === undefined) memo.set(key, (v = feasible(c, kind)));
    return v;
  };
  const used = new Set<string>();
  const drawn = new Map<string, number>();
  const picks: ControlDraw<C>[] = [];
  const slot = (c: C, kind: ControlKind) => `${c.family}|${c.language}|${kind}`;
  const take = (post: string, c: C, kind: ControlKind) => {
    used.add(post);
    picks.push({ candidate: c, kind });
    asked[kind].add(c.claim.id);
    answered.set(slot(c, kind), count(c, kind) + 1);
    drawn.set(slot(c, kind), (drawn.get(slot(c, kind)) ?? 0) + 1);
  };
  while (picks.length < limit) {
    // How many claims each stratum has left to draw as each kind, this run's posts included:
    // a post drawn now is drawn again, as another kind, in a later run.
    const supply = new Map<string, number>();
    for (const list of byPost.values())
      for (const c of list)
        for (const k of lacking(c)) supply.set(slot(c, k), (supply.get(slot(c, k)) ?? 0) + 1);
    // What each stratum with claims waiting for a vote is asked next, this run's draws counted.
    const gaps = new Map<string, { kinds: ControlKind[]; worth: number }>();
    const asOf = (stratum: string, kind: ControlKind) => answered.get(`${stratum}|${kind}`) ?? 0;
    for (const [stratum, claims] of input.waiting ?? []) {
      const left = (kind: ControlKind) =>
        Math.max(
          0,
          (needs.get(stratum)?.[kind] ?? nothing) - (drawn.get(`${stratum}|${kind}`) ?? 0),
        );
      const altered = left("altered");
      if (!claims || !altered || (supply.get(`${stratum}|altered`) ?? 0) < altered) continue;
      const behind = asOf(stratum, "altered") - asOf(stratum, "wrong_system");
      const wrong = Math.min(
        left("wrong_system"),
        Math.max(0, behind + altered),
        supply.get(`${stratum}|wrong_system`) ?? 0,
      );
      gaps.set(stratum, {
        kinds: !wrong
          ? ["altered"]
          : behind > 0
            ? ["wrong_system", "altered"]
            : ["altered", "wrong_system"],
        worth: claims / (altered + wrong),
      });
    }
    const forVote = [...byPost.entries()]
      .filter(([post]) => !used.has(post))
      .flatMap(([post, list]) =>
        list.flatMap((c) => {
          const gap = gaps.get(needKey(c.family, c.language));
          return (gap?.kinds ?? []).flatMap((kind, turn) =>
            lacking(c).includes(kind) ? [{ post, c, kind, turn, worth: gap!.worth }] : [],
          );
        }),
      )
      .sort((a, b) => b.worth - a.worth || a.turn - b.turn || postAt(b.post) - postAt(a.post))
      .find(({ c, kind }) => can(c, kind));
    if (forVote) {
      take(forVote.post, forVote.c, forVote.kind);
      continue;
    }
    // Every unused post's best claim by what it would be asked now; no catalogue reads yet. A
    // stratum with nothing left to decide comes last; among the rest, one whose remaining claims
    // can still carry it to a decision comes before one they cannot reach, and then the furthest
    // first, counting what this run has already drawn for it.
    const ranked = [...byPost.entries()]
      .filter(([post]) => !used.has(post))
      .flatMap(([post, list]) =>
        list.map((c) => {
          const kind = lacking(c).sort((a, b) => count(c, a) - count(c, b))[0]!;
          const need = Math.max(0, needOf(c, kind) - (drawn.get(slot(c, kind)) ?? 0));
          const reach = need > 0 && (supply.get(slot(c, kind)) ?? 0) >= need ? 2 : need > 0 ? 1 : 0;
          return { post, c, need, reach };
        }),
      )
      .sort(
        (a, b) =>
          b.reach - a.reach ||
          waitingOf(b.c) - waitingOf(a.c) ||
          b.need - a.need ||
          postAt(b.post) - postAt(a.post),
      );
    let picked = false;
    for (const { post, c } of ranked) {
      if (used.has(post)) continue;
      const kind = lacking(c)
        .sort((a, b) => count(c, a) - count(c, b))
        .find((k) => k === "true" || can(c, k));
      if (!kind) continue;
      take(post, c, kind);
      picked = true;
      break;
    }
    if (!picked) break;
  }
  return picks;
}
