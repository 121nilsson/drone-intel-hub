import type { ClaimVerification } from "./types";
import type { IdentityDiagnosis } from "./verification-identity";
import type { VerifierRule } from "./verification-rules";

/**
 * The four ways the identity check passes a claim (docs/plans/verifier-paths.md): which rule of the
 * verifier says "this figure is about this system". The nightly `verification:paths` loop measures
 * each on constructed errors and can hold one; the words below are what the Autonomy page and the
 * dossier say about them, in one place so the two cannot disagree.
 */

export const PASS_PATH_RULES = [
  "identity.direct",
  "identity.anchor",
  "identity.antecedent",
  "identity.post",
] as const satisfies readonly VerifierRule[];
export type PassPathRule = (typeof PASS_PATH_RULES)[number];

export const isPassPathRule = (rule: string): rule is PassPathRule =>
  (PASS_PATH_RULES as readonly string[]).includes(rule);

/** `IdentityDiagnosis.resolutionPath` of each pass rule: the name the known answers use. */
export const PATH_OF_RULE: Readonly<
  Record<PassPathRule, NonNullable<IdentityDiagnosis["resolutionPath"]>>
> = {
  "identity.direct": "direct",
  "identity.anchor": "context_anchor",
  "identity.antecedent": "antecedent",
  "identity.post": "post",
};

export const RULE_OF_PATH: Readonly<
  Record<NonNullable<IdentityDiagnosis["resolutionPath"]>, PassPathRule>
> = {
  direct: "identity.direct",
  context_anchor: "identity.anchor",
  antecedent: "identity.antecedent",
  post: "identity.post",
};

export interface PassPathInfo {
  /** Short, plain: what a person reads in a column or a chip. */
  label: string;
  /** One sentence: what the path takes as proof that a figure belongs to the system. */
  meaning: string;
}

export const PASS_PATH_INFO: Readonly<Record<PassPathRule, PassPathInfo>> = {
  "identity.direct": {
    label: "Named in the quote",
    meaning: "The quoted sentence names the system itself, so the figure is filed under it.",
  },
  "identity.anchor": {
    label: "Named by an anchor sentence",
    meaning:
      "The extractor gave an earlier sentence that names the system, and nothing between it and the quote changes the subject.",
  },
  "identity.antecedent": {
    label: "Pronoun after a naming sentence",
    meaning:
      'The quote opens with "It" or "Its" and the sentences before it, back to one that names the system, keep the same subject.',
  },
  "identity.post": {
    label: "The only system the post names",
    meaning:
      "The quote names no system, and the post names this one and no other catalogued system.",
  },
};

/**
 * The pass path a stored verdict is on: its identity check has one of the four pass rules and the
 * verdict `pass`. The rule of the identity check itself, never `decidedBy`: for a claim another
 * check holds uncertain, `decidedBy` is that check's rule. A held marker does not matter here: a
 * claim is on its path passing or held.
 */
export function passPathOf(v: ClaimVerification | undefined): PassPathRule | undefined {
  const identity = v?.checks.find((c) => c.kind === "identity");
  return identity?.applicable && identity.verdict === "pass" && identity.rule
    ? isPassPathRule(identity.rule)
      ? identity.rule
      : undefined
    : undefined;
}

export const passPathLabel = (rule: string) =>
  isPassPathRule(rule) ? PASS_PATH_INFO[rule].label : rule;
