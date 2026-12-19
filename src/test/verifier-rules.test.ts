import { describe, expect, it } from "vitest";
import type { ClaimVerification, Drone, VerificationCheck } from "@/entities/drone/types";
import { sameVerification, verifyClaim } from "@/entities/drone/verification";
import { check } from "@/entities/drone/verification-check";
import { conclude, recheckBounds } from "@/entities/drone/verification-claim";
import { diagnoseIdentity } from "@/entities/drone/verification-identity";
import { VERIFIER_RULES, type VerifierRule } from "@/entities/drone/verification-rules";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";
import {
  buildKnownAnswerCases,
  type KnownAnswerCase,
} from "@/shared/infra/evaluation/verifier-known-answers";
import { backfillDrones } from "@/shared/infra/verification/backfill";
import catalogJson from "./fixtures/eval-catalog.json";
import corpus from "./fixtures/eval-corpus.json";
import {
  AT,
  CATALOG,
  HAND_CASES,
  claim,
  drone,
  spec,
  type VerifyInput,
} from "./verifier-rule-cases";

const catalog = catalogJson as Drone[];
const cases = buildKnownAnswerCases(corpus as EvalFixture[], catalog);
const verdictOf = (c: KnownAnswerCase) =>
  verifyClaim({ drone: c.drone, spec: c.spec, claim: c.claim, text: c.text, catalog, at: AT })!;
const corpusVerdicts = cases.map(verdictOf);
const handVerdicts = HAND_CASES.map((h) => verifyClaim(h.input)!);
const all = [...corpusVerdicts, ...handVerdicts];

const rulesOf = (vs: readonly ClaimVerification[]) =>
  new Set(vs.flatMap((v) => v.checks.map((c) => c.rule)));

describe("the rule on every check", () => {
  it("is a closed list of <kind>.<branch> names, each once", () => {
    expect(new Set(VERIFIER_RULES).size).toBe(VERIFIER_RULES.length);
    for (const rule of VERIFIER_RULES) expect(rule).toMatch(/^[a-z_]+\.[a-z_]+$/);
  });

  it("is produced by at least one case for every rule: a rule nothing reaches is a dead id", () => {
    const reached = rulesOf(all);
    expect(VERIFIER_RULES.filter((r) => !reached.has(r))).toEqual([]);
  });

  it("is aimed at by each hand-built case, which produces it", () => {
    for (const [i, h] of HAND_CASES.entries())
      expect(
        handVerdicts[i]!.checks.map((c) => c.rule),
        h.rule,
      ).toContain(h.rule);
  });

  it("is on every check of every verdict, under the kind it belongs to, with the id as before", () => {
    for (const v of all)
      for (const c of v.checks) {
        expect(c.rule, `${c.kind} of a ${v.state} claim`).toBeDefined();
        expect(c.rule!.startsWith(`${c.kind}.`)).toBe(true);
        expect(c.id).toBe(c.kind);
      }
  });

  it("agrees with the path the identity diagnosis took", () => {
    const byPath = {
      direct: "identity.direct",
      context_anchor: "identity.anchor",
      antecedent: "identity.antecedent",
      post: "identity.post",
    } as const;
    const seen = new Set<string>();
    for (const c of cases) {
      const d = diagnoseIdentity(c.drone, c.claim, c.text, catalog, AT);
      if (d.resolutionPath) {
        expect(d.check.rule).toBe(byPath[d.resolutionPath]);
        expect(d.check.verdict).toBe("pass");
        seen.add(d.resolutionPath);
      } else expect(Object.values(byPath)).not.toContain(d.check.rule);
    }
    // Not vacuous: every pass path has a case in the corpus.
    expect([...seen].sort()).toEqual(["antecedent", "context_anchor", "direct", "post"]);
  });
});

/** The identity check of a quote filed under Shahed-136, the first entry of the catalogue. */
const identity = (
  text: string,
  evidence: string,
  over: Partial<Parameters<typeof claim>[0]> = {},
  semantic = "range.max",
) => diagnoseIdentity(CATALOG[0]!, claim({ evidence, ...over }), text, CATALOG, AT, semantic).check;

describe("the rule of an identity check that ends uncertain", () => {
  // The order is a precedence: the first of these that holds names the rule. It is the order in
  // which evaluateIdentity tests what closes the post path (docs in its comment).
  const own = "Shahed-136 launches continue.";
  const other = "The Lancet-3 is a loitering munition.";
  const quote = "The airframe has a range of 40 km.";

  it("names a blocked antecedent first, though the post names another system as well", () => {
    const c = identity(
      "The Lancet-3 was shown. It has a range of 40 km. Shahed-136 is also in service.",
      "It has a range of 40 km.",
    );
    expect(c.rule).toBe("identity.blocked_by_other");
    expect(c.detail).toContain("the sentence before it names Lancet-3");
  });

  it("names a competitor anchor before what the post says, and says so", () => {
    const c = identity(`${own} ${other} ${quote}`, quote, { contextAnchor: other });
    expect(c.rule).toBe("identity.competitor_anchor");
    expect(c.detail).toBe(
      "the evidence sentence names no system; its context anchor names Lancet-3",
    );
    expect(c.confidence).toBe(0.5);
  });

  it("names the other system the post names before a price, a shift or a missing mention", () => {
    expect(identity(`${own} ${other} ${quote}`, quote).rule).toBe("identity.post_names_other");
    // Also when the post names this system too: the other one is what closes the path.
    expect(identity(`${own} ${other} ${quote}`, quote, {}, "cost.unit").rule).toBe(
      "identity.post_names_other",
    );
    expect(identity(`${other} ${quote}`, quote).rule).toBe("identity.post_names_other");
    expect(identity(`${other} ${quote}`, quote).confidence).toBe(0.2);
  });

  it("names a post that names no system at all", () => {
    const c = identity(quote, quote);
    expect(c.rule).toBe("identity.no_name");
    expect(c.detail).toBe("the evidence sentence names no system");
  });

  it("names a price before a quote that cannot be placed, and says so", () => {
    const c = identity(`${own} ${quote}`, quote, {}, "cost.unit");
    expect(c.rule).toBe("identity.price");
    expect(c.detail).toBe(
      "the evidence sentence names no system; a price is not taken from the post as a whole",
    );
    const long = "Alpha one. Beta two. Gamma three. Delta four. Epsilon five.";
    expect(identity(`${own} ${long}`, long, {}, "cost.unit").rule).toBe("identity.price");
    expect(identity(`${own} ${long}`, long).rule).toBe("identity.quote_not_located");
  });

  it("names a subject shift before the plain 'the post names this one', and says so", () => {
    const shifted = identity(
      `${own} Meanwhile, ${quote.toLowerCase()}`,
      `Meanwhile, ${quote.toLowerCase()}`,
    );
    expect(shifted.rule).toBe("identity.subject_shift");
    expect(shifted.detail).toBe(
      "the evidence sentence names no system; another subject comes in before the figure",
    );
    expect(shifted.confidence).toBe(0.5);
    // System named only after the quote: nothing shifted, nothing leads to it.
    const after = identity(`${quote} ${own}`, quote);
    expect(after.rule).toBe("identity.post_names_this");
    expect(after.detail).toBe("the evidence sentence names no system; the post names this one");
  });

  it("names a subject shift when any occurrence of the quote has one", () => {
    // The first occurrence stands before any mention of the system, the second after a shift.
    const text = `${quote} ${own} Meanwhile, something else. ${quote}`;
    expect(identity(text, quote).rule).toBe("identity.subject_shift");
  });
});

describe("what decided a verdict", () => {
  const at = AT;
  const pass = (kind: VerificationCheck["kind"], rule: VerifierRule, confidence?: number) =>
    check({
      kind,
      rule,
      verdict: "pass",
      applicable: true,
      ...(confidence ? { confidence } : {}),
      at,
    });
  const uncertain = (kind: VerificationCheck["kind"], rule: VerifierRule, applicable = true) =>
    check({ kind, rule, verdict: "uncertain", applicable, confidence: 0.3, at });
  const fail = (kind: VerificationCheck["kind"], rule: VerifierRule) =>
    check({ kind, rule, verdict: "fail", applicable: true, confidence: 1, at });

  it("is the first failed check, before any uncertain one, whatever their order", () => {
    const v = conclude([
      uncertain("evidence_span", "evidence_span.post_gone"),
      fail("bounds", "bounds.outside"),
      fail("target", "target.other_target"),
      pass("identity", "identity.direct"),
    ]);
    expect(v.state).toBe("rejected");
    expect(v.decidedBy).toBe("bounds.outside");
  });

  it("is the first applicable uncertain check, in check order, before the identity check", () => {
    const v = conclude([
      pass("evidence_span", "evidence_span.found"),
      uncertain("unit_dimension", "unit_dimension.unit_missing", false),
      uncertain("bounds", "bounds.slip_proposed"),
      pass("identity", "identity.direct"),
      uncertain("value_in_quote", "value_in_quote.figure_missing"),
    ]);
    expect(v.state).toBe("uncertain");
    expect(v.decidedBy).toBe("bounds.slip_proposed");
  });

  it("is the identity check's rule for a verified claim, on each of the four pass paths", () => {
    for (const rule of [
      "identity.direct",
      "identity.anchor",
      "identity.antecedent",
      "identity.post",
    ] as const) {
      const v = conclude([
        pass("evidence_span", "evidence_span.found"),
        pass("unit_dimension", "unit_dimension.match"),
        pass("identity", rule),
        pass("value_in_quote", "value_in_quote.figure_stated"),
      ]);
      expect(v.state).toBe("verified");
      expect(v.decidedBy).toBe(rule);
    }
  });

  it("is the first applicable check's when identity is not applicable", () => {
    const v = conclude([
      check({
        kind: "evidence_span",
        rule: "evidence_span.no_quote",
        verdict: "uncertain",
        applicable: false,
        at,
      }),
      pass("unit_dimension", "unit_dimension.match"),
      check({
        kind: "identity",
        rule: "identity.no_text",
        verdict: "uncertain",
        applicable: false,
        at,
      }),
      pass("bounds", "bounds.within"),
    ]);
    expect(v.state).toBe("verified");
    expect(v.decidedBy).toBe("unit_dimension.match");
  });

  it("does not read the confidences", () => {
    // The identity check is the weakest pass in one, the strongest in the other.
    const weak = conclude([
      pass("unit_dimension", "unit_dimension.match", 1),
      pass("bounds", "bounds.within", 0.9),
      pass("identity", "identity.post", 0.5),
    ]);
    const strong = conclude([
      pass("unit_dimension", "unit_dimension.match", 0.5),
      pass("bounds", "bounds.within", 0.6),
      pass("identity", "identity.post", 1),
    ]);
    expect(weak.decidedBy).toBe("identity.post");
    expect(strong.decidedBy).toBe("identity.post");
    // And the first uncertain one is not the one that is least sure.
    const first = check({
      kind: "bounds",
      rule: "bounds.slip_proposed",
      verdict: "uncertain",
      applicable: true,
      confidence: 0.49,
      at,
    });
    const later = check({
      kind: "identity",
      rule: "identity.no_name",
      verdict: "uncertain",
      applicable: true,
      confidence: 0.01,
      at,
    });
    expect(conclude([first, later]).decidedBy).toBe("bounds.slip_proposed");
  });

  it("is absent when the check that decides carries no rule", () => {
    const { rule: _rule, ...bare } = pass("identity", "identity.direct");
    const v = conclude([pass("evidence_span", "evidence_span.found"), bare]);
    expect(v.state).toBe("verified");
    expect(v).not.toHaveProperty("decidedBy");
  });

  it("is carried by a bounds recheck, and a stale one does not survive it", () => {
    const s = spec("range.max", "km", []);
    const home = drone("shahed-136", "Shahed-136", [s]);
    const stored = verifyClaim({
      drone: home,
      spec: s,
      claim: claim({ value: 40, raw: "40 km" }),
      text: "Shahed-136 has a range of 40 km.",
      catalog: [home],
      at,
    })!;
    expect(stored.state).toBe("verified");
    expect(stored.decidedBy).toBe("identity.direct");
    // The figure is now out of bounds (its reading changed): the recheck decides on bounds.outside.
    const wild = { value: 4_000_000, raw: "4000000 km" };
    const rechecked = recheckBounds(home, s, claim({ ...wild, verification: stored }), at)!;
    expect(rechecked.state).toBe("rejected");
    expect(rechecked.decidedBy).toBe("bounds.outside");

    // A verdict from before the rules, rejected by its evidence check: nothing decides by name
    // after the recheck either, and the `decidedBy` it had is not kept (it is not what decides now).
    const missing = verifyClaim({
      drone: home,
      spec: s,
      claim: claim(),
      text: "No.",
      catalog: [home],
      at,
    })!;
    const old: ClaimVerification = {
      ...missing,
      decidedBy: "evidence_span.not_found",
      checks: missing.checks.map(({ rule: _rule, ...rest }) => rest),
    };
    const again = recheckBounds(home, s, claim({ ...wild, verification: old }), at)!;
    expect(again.state).toBe("rejected");
    expect(again).not.toHaveProperty("decidedBy");
  });
});

describe("comparing verdicts", () => {
  const input: VerifyInput = HAND_CASES.find((h) => h.rule === "evidence_span.not_found")!.input;
  const a = verifyClaim(input)!;

  it("sees a different rule on a check, or a different decidedBy, as a change", () => {
    expect(sameVerification(a, { ...a })).toBe(true);
    expect(
      sameVerification(a, { ...a, checks: a.checks.map((c) => ({ ...c, rule: "bounds.within" })) }),
    ).toBe(false);
    expect(sameVerification(a, { ...a, decidedBy: "bounds.outside" })).toBe(false);
    const { decidedBy: _decidedBy, ...without } = a;
    expect(sameVerification(a, without)).toBe(false);
  });
});

describe("a verdict written before the rules", () => {
  const s = spec("range.max", "km", []);
  const c = claim({ id: "old" });
  const d = drone("shahed-136", "Shahed-136", [{ ...s, claims: [c] }]);

  it("keeps its older verdict, without rules, when its post has left the archive", () => {
    const stored = verifyClaim({
      drone: d,
      spec: s,
      claim: c,
      text: "Shahed-136 has a range of 40 km.",
      catalog: [d],
      at: AT,
    })!;
    const old: ClaimVerification = {
      ...stored,
      verifierVersion: "deterministic-27",
      checks: stored.checks.map(({ rule: _rule, ...rest }) => ({
        ...rest,
        verifierVersion: "deterministic-27",
      })),
    };
    delete (old as { decidedBy?: unknown }).decidedBy;
    const holder = { ...d, specs: [{ ...s, claims: [{ ...c, verification: old }] }] };
    const gone = backfillDrones([holder], () => undefined);
    expect(gone.drones[0]!.specs[0]!.claims[0]!.verification).toBe(old);
    expect(gone.checked).toBe(0);
    // With its post back, it is verified again and the checks carry rules.
    const back = backfillDrones([holder], () => "Shahed-136 has a range of 40 km.", [holder]);
    const now = back.drones[0]!.specs[0]!.claims[0]!.verification!;
    expect(now.verifierVersion).not.toBe("deterministic-27");
    expect(now.checks.every((x) => x.rule)).toBe(true);
    expect(now.decidedBy).toBe("identity.direct");
  });
});
