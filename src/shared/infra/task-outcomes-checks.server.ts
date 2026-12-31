/** How the runs of jobs that measure, verify and learn are summarised. */

import type { FigureKindRun } from "@/shared/contracts/figure-kind";
import type { SecondReaderRun, VerifierControlRun } from "@/shared/contracts/verification";
import {
  nothingDone,
  stoppedByBudget,
  workOutcome,
  type TaskOutcome,
} from "./task-run-record.server";

/**
 * A probe run is ok when it graded posts; wrong checks are the measurement, shown on the Autonomy
 * page, not a fault of the job. Every probe throwing is, and so is a run that graded none.
 */
export const probeOutcome = (r: {
  ran: boolean;
  reason: string;
  probed: number;
  checks: number;
  wrong: number;
  missed: number;
  failed: number;
}): TaskOutcome =>
  workOutcome(
    { ...r, cutShort: true, nightly: true },
    r.probed,
    `${r.probed} posts, ${r.checks} checks: ${r.wrong} wrong, ${r.missed} missed${r.failed ? `, ${r.failed} failed` : ""}; ${r.reason}`,
  );

export const challengerOutcome = (r: {
  ran: boolean;
  reason: string;
  posts: number;
  claims: number;
  contradicted: number;
  controls: number;
  cutShort?: boolean;
}): TaskOutcome =>
  workOutcome(
    r,
    r.claims,
    `${r.posts} posts, ${r.claims} claims challenged (${r.contradicted} contradicted), ${r.controls} controls; ${r.reason}`,
  );

export const figureKindOutcome = (r: FigureKindRun): TaskOutcome =>
  workOutcome(
    r,
    r.read + r.cases,
    `${r.read} figure(s) read, ${r.found} an occasion or a plan; ${r.held} held, ${r.released} released; ${r.cases} known case(s); ${r.reason}`,
  );

export const juryOutcome = (r: {
  ran: boolean;
  reason: string;
  checked: number;
  controls: number;
  withdrawn: string[];
  standing: Record<string, { decided: number; errors: number; bound: number; votes: boolean }>;
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.checked} decision(s) read, ${r.controls} control(s), ${r.withdrawn.length} withdrawn; ` +
      Object.entries(r.standing)
        .map(
          ([k, s]) =>
            `${k}: ${s.errors}/${s.decided} control errors, bound ${(s.bound * 100).toFixed(0)} %${s.votes ? ", votes" : ""}`,
        )
        .join("; ") +
      ` (${r.reason})`
    : r.reason,
});

export const routesOutcome = (r: {
  ran: boolean;
  reason: string;
  applied: string[];
  withdrawn: string[];
  held: string[];
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.applied.length} route(s) chosen, ${r.withdrawn.length} withdrawn, ${r.held.length} held (${r.reason})`
    : r.reason,
});

export const hintsOutcome = (r: {
  ran: boolean;
  reason: string;
  started: string[];
  applied: string[];
  withdrawn: string[];
  held: string[];
  setAside: string[];
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.started.length} trial(s) started, ${r.applied.length} hint(s) applied, ${r.withdrawn.length} withdrawn, ${r.held.length} held, ${r.setAside.length} trial(s) ended without a verdict (${r.reason})`
    : r.reason,
});

export const invariantsOutcome = (r: {
  ran: boolean;
  reason: string;
  violations: Record<string, number>;
  withdrawn: string[];
  reportOnly: number;
  paused: string[];
}): TaskOutcome => {
  if (!r.ran) return { status: "skipped", summary: r.reason };
  const findings = Object.entries(r.violations)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${count} ${kind}`);
  const breaker = r.paused.length
    ? `Reversal rate paused ${r.paused.join(", ")}.`
    : "No categories paused.";
  return {
    status: r.paused.length ? "alert" : "ok",
    summary: [
      findings.length ? `Invariants found ${findings.join(", ")}.` : "No invariant violations.",
      `${r.reportOnly} report-only. ${r.withdrawn.length} decisions withdrawn in total.`,
      breaker,
    ].join(" "),
  };
};

export const shadowOutcome = (r: {
  ran: boolean;
  reason: string;
  rules: number;
  evaluated: number;
  promoted: string[];
}): TaskOutcome => ({
  status: r.ran ? "ok" : "skipped",
  summary: r.ran
    ? `${r.rules} rule(s) on ${r.evaluated} new report(s), activated ${r.promoted.join(", ") || "none"}`
    : r.reason,
});

/**
 * The second reader: how much it read, what it said, and what it spent. A run that left more posts
 * for want of an answer than it read is an alert: from 2026-12-23 it read 0 to 2 posts in most hours
 * with over 25 waiting, and every run said "ok". One the day's allowance stopped before its first
 * answer is a skip.
 */
export const entailmentOutcome = (r: SecondReaderRun): TaskOutcome => {
  if (!r.ran) return { status: "skipped", summary: r.reason };
  const verified = r.verifiedPosts ? ` and ${r.verifiedPosts} for verified claims` : "";
  const summary = `${r.posts} post(s)${verified}, ${r.claims} claim(s): ${r.supported} supported, ${r.unsupported} unsupported, ${r.uncertain} uncertain; ${r.deferred} post(s) deferred (${r.reason}); ${r.tokens.input} in / ${r.tokens.output} out tokens`;
  if (r.unanswered + r.noReader > r.posts)
    return { status: "alert", summary: r.posts ? summary : nothingDone(r.reason, summary) };
  return { status: !r.posts && stoppedByBudget(r.reason) ? "skipped" : "ok", summary };
};

/**
 * The verifier controls: what was asked by kind, and how many answers were wrong. A "supported" is
 * right on a true claim, so the errors are counted by kind and not read off the verdicts. With no
 * control due the run did what there was to do.
 */
export const controlsOutcome = (r: VerifierControlRun): TaskOutcome => ({
  status:
    r.ran && (r.nothingDue || r.asked + r.realErrors.asked + r.knownAnswers.asked > 0)
      ? "ok"
      : "skipped",
  summary:
    r.ran && r.asked + r.realErrors.asked + r.knownAnswers.asked > 0
      ? `${r.asked} control(s): ${r.byKind.altered} altered, ${r.byKind.true} true, ${r.byKind.wrong_system} wrong system; ${r.falseSupports} false support(s), ${r.falseObjections} false objection(s); ${r.realErrors.supported} of ${r.realErrors.asked} real-error control(s) supported; ${r.knownAnswers.contradicted} of ${r.knownAnswers.asked} known answer(s) contradicted; answers: ${r.supported} supported, ${r.unsupported} unsupported, ${r.uncertain} uncertain; ${r.tokens.input} in / ${r.tokens.output} out tokens (${r.reason})`
      : r.reason,
});

/** Supervision and mining run as one job; a tripped breaker is what a person must see first. */
export const rulesOutcome = (r: {
  supervise: {
    ran: boolean;
    reason: string;
    breaker: { tripped: boolean; reasons: string[] };
    quarantined: string[];
  };
  mine: {
    ran: boolean;
    reason: string;
    proposed: number;
    passed: number;
    sandboxed: number;
    waiting?: number;
  };
  probation?: string[];
  /** The git corpus import the job starts with; `error` when it failed. */
  corpus?: { imported: number; updated: number; removed: string[] } | { error: string };
}): TaskOutcome => {
  const { supervise: s, mine: m, corpus: c } = r;
  const failed = c && "error" in c;
  const taken = !c
    ? ""
    : "error" in c
      ? `git corpus import failed: ${c.error} · `
      : c.imported || c.updated || c.removed.length
        ? `git corpus: ${c.imported} new, ${c.updated} corrected, ${c.removed.length} gone from git · `
        : "";
  const probed = r.probation?.length ? `, ${r.probation.length} on probation` : "";
  const sup = s.breaker.tripped
    ? `breaker TRIPPED (${s.breaker.reasons.join("; ")})`
    : s.ran
      ? `supervision ok, ${s.quarantined.length} quarantined${probed}`
      : `supervision skipped: ${s.reason}`;
  const mined = m.ran
    ? `${m.proposed} proposed, ${m.passed}/${m.sandboxed} passed sandbox${m.waiting ? `, ${m.waiting} waiting for it` : ""}`
    : `mining skipped: ${m.reason}`;
  return {
    status:
      failed || s.breaker.tripped || s.quarantined.length
        ? "alert"
        : s.ran || m.ran
          ? "ok"
          : "skipped",
    summary: `${taken}${sup} · ${mined}`,
  };
};
