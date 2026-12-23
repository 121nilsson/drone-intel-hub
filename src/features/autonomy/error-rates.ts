import { AUDIT_BUDGET } from "@/entities/drone/audit";
import { overBudgetReason, STRATUM_MIN } from "@/entities/drone/verifier-controls";
import type {
  AnswerPeriod,
  AuditStatus,
  VerifierControlsStatus,
} from "@/shared/contracts/verification";
import type { VerifierPathRow, VerifierPathsStatus } from "@/shared/contracts/verifier-paths";
import type { ProbeTally } from "@/shared/infra/evaluation/probe-strata";
import { pct, pctPrecise } from "@/shared/ui/format";
import {
  auditLine,
  measurementSentence,
  pathStatus,
  statusExplanation,
} from "./verifier-paths-view";

/**
 * Every error rate the system measures of itself, in one shape: what was checked, on how many
 * cases, how many were wrong, the bound, and what the number steers. The Engine health page and the
 * Autonomy page both draw from here, so a rate cannot read differently on the two. Pure.
 */

export type RateState = "over" | "short" | "within" | "open";

export interface ErrorRate {
  id: string;
  group: "result" | "reader" | "paths";
  what: string;
  /** What the cases are. */
  measuredOn: string;
  errors: number;
  of: number;
  /** What one case is, after the count: "claims", "posts". */
  unit: string;
  /** Errors over cases; null with no case. */
  rate: number | null;
  /** The upper 95 % bound; null where there is none to give yet. */
  bound: number | null;
  budget: number;
  state: RateState;
  /** The state in words. */
  verdict: string;
  /** What the number decides, in a few words. */
  steers: string;
  /** The rest, for the opened row. */
  explain: string[];
  /** The section of the Autonomy page, or the page, that holds the detail. */
  detail?: "audit" | "second-reader" | "controls" | "verifier-paths" | "known-answers";
}

const WORDS: Record<RateState, string> = {
  over: "over budget",
  short: "too few to show it",
  within: "within budget",
  open: "no bound yet",
};

/**
 * Over budget only when the rate itself is over: a low rate whose bound is still high lacks cases
 * (overBudgetReason), and saying "over budget" of it would read as a check that errs.
 */
function stateOf(errors: number, of: number, bound: number | null, budget: number): RateState {
  if (bound === null) return "open";
  if (bound > budget && overBudgetReason(of, errors).kind === "rate" && of > 0) return "over";
  return bound > budget || of < STRATUM_MIN ? "short" : "within";
}

type Given = Omit<ErrorRate, "rate" | "state" | "verdict" | "budget"> & {
  budget?: number;
  state?: RateState;
  verdict?: string;
};

function rateOf(g: Given): ErrorRate {
  const budget = g.budget ?? AUDIT_BUDGET;
  const state = g.state ?? stateOf(g.errors, g.of, g.bound, budget);
  return {
    ...g,
    budget,
    rate: g.of ? g.errors / g.of : null,
    state,
    verdict: g.verdict ?? WORDS[state],
  };
}

/** "1 Nov to 6 Dec 2026", or one day; UTC, so the server and the browser write the same. */
export function periodText(p: AnswerPeriod): string {
  const day = (iso: string, year: boolean) =>
    new Date(iso).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
      ...(year ? { year: "numeric" } : {}),
    });
  if (p.from.slice(0, 10) === p.to.slice(0, 10)) return day(p.to, true);
  return `${day(p.from, p.from.slice(0, 4) !== p.to.slice(0, 4))} to ${day(p.to, true)}`;
}

const answered = (p: AnswerPeriod | undefined) => (p ? `, answered ${periodText(p)}` : "");

/** What a person's audit of verified claims found: the formal sample, and every answer so far. */
export function auditRates(s: AuditStatus | null): ErrorRate[] {
  if (!s?.available) return [];
  const out: ErrorRate[] = [];
  const f = s.formal;
  if (f)
    out.push(
      rateOf({
        id: "formal",
        group: "result",
        what: "Verified claims that are wrong",
        measuredOn: `A random sample of ${f.units} verified claims${answered(f.answeredBetween)}`,
        errors: f.errors,
        of: f.valid,
        unit: "claims",
        bound: f.upper ?? null,
        budget: s.budget,
        steers: "Nothing on its own: it says whether verified can be trusted",
        explain: [
          `A person read each claim against its post. "Cannot tell" counts as an error (${f.cannotTell} of them), so this is the worst case.`,
          ...(f.upper === undefined
            ? [
                `The bound is computed once every claim has an answer: ${f.valid} of ${f.units} have.`,
              ]
            : []),
          "The sample was drawn once and is analysed once, so the bound holds as stated.",
        ],
        detail: "audit",
      }),
    );
  if (s.overall.answered)
    out.push(
      rateOf({
        id: "audit",
        group: "result",
        what: "Every audited claim so far",
        measuredOn: `Random draws and the sample above together${answered(s.answeredBetween)}`,
        errors: s.overall.errors,
        of: s.overall.answered,
        unit: "claims",
        bound: s.overall.upperBound,
        budget: s.budget,
        steers: "Nothing: information beside the sample",
        explain: [
          `${s.overall.cannotTell} more could not be told and are left out.`,
          "The earlier draws were not one probability sample, so this figure is information and the sample above is the measurement.",
        ],
        detail: "audit",
      }),
    );
  return out;
}

/** The whole chain on posts whose answer is known. */
export function chainRates(p: ProbeTally | undefined): ErrorRate[] {
  if (!p?.checks) return [];
  return [
    rateOf({
      id: "known-answers",
      group: "result",
      what: "The chain files a false figure or the wrong system",
      measuredOn: "Posts whose answer is known, read again every night",
      errors: p.wrongUnits,
      of: p.units,
      unit: "posts",
      bound: p.bound,
      state:
        p.status === "over" && !p.short
          ? "over"
          : p.short || p.status === "too_few"
            ? "short"
            : "within",
      steers: "Withdraws a model route, or holds the re-read, when posts read worse",
      explain: [
        `${p.wrong} wrong of ${p.checks} checks. A post and its variants count once, so the bound is over independent posts.`,
        "The one measure here that the system does not grade itself: the answers are fixed before the chain reads the post.",
      ],
      detail: "known-answers",
    }),
  ];
}

/** The second reader on claims whose answer is known. */
export function readerRates(c: VerifierControlsStatus | null): ErrorRate[] {
  if (!c) return [];
  const asked = (n: number, what: string) => `${n.toLocaleString("en-US")} ${what} left out.`;
  return [
    rateOf({
      id: "altered",
      group: "reader",
      what: "Second reader supports an altered figure",
      measuredOn: "Claims whose figure was changed to one the post does not state",
      errors: c.summary.supported,
      of: c.summary.supported + c.summary.unsupported,
      unit: "decided",
      bound: c.summary.falseSupportBound,
      steers: 'Where its "supported" confirms a claim',
      explain: [
        asked(c.summary.uncertain, "uncertain answers"),
        "The vote is earned per attribute family and language, not on this total: the strata and their reasons are in the controls.",
      ],
      detail: "controls",
    }),
    rateOf({
      id: "wrong-system",
      group: "reader",
      what: "Second reader supports a wrong system",
      measuredOn: "Claims asked about a system the post does not name",
      errors: c.wrongSystem.supported,
      of: c.wrongSystem.supported + c.wrongSystem.unsupported,
      unit: "decided",
      bound: c.wrongSystem.falseSupportBound,
      steers: "Takes a support vote away where it errs",
      explain: [
        asked(c.wrongSystem.uncertain, "uncertain answers"),
        "It can only take a vote away, and only with enough decided answers and its own rate over the budget.",
      ],
      detail: "controls",
    }),
    rateOf({
      id: "true-claim",
      group: "reader",
      what: "Second reader objects to a true claim",
      measuredOn: "Right claims asked as they are",
      errors: c.trueControls.falseObjections,
      of: c.trueControls.supported + c.trueControls.falseObjections,
      unit: "decided",
      bound: c.trueControls.falseObjectionBound,
      steers: 'Where its "contradicted" takes a claim out of the count',
      explain: [
        `${c.trueControls.missed.toLocaleString("en-US")} answered "not found": a miss, not an objection, and left out.`,
      ],
      detail: "controls",
    }),
  ];
}

/** The second reader against a person's answers on the same claims. */
export function agreementRates(s: AuditStatus | null): ErrorRate[] {
  const r = s?.reader;
  if (!s || !r) return [];
  const { yes, no } = r.agreement.supported;
  if (!(yes + no)) return [];
  return [
    rateOf({
      id: "agreement",
      group: "reader",
      what: "Second reader supports a claim a person found wrong",
      measuredOn: "Audited claims it had read when they were drawn",
      errors: no,
      of: yes + no,
      unit: "claims",
      bound: r.supportedErrorBound,
      budget: s.budget,
      steers: "Nothing: a cross-check of the controls above",
      explain: [
        "Real errors are harder than constructed ones, so this is higher than the controls. The vote still comes from the controls, never from a person's answers.",
        ...(r.independenceUnknown
          ? [
              `${r.independenceUnknown} of the claims do not record the model that extracted them, so the reader may have been that model.`,
            ]
          : []),
      ],
      detail: "second-reader",
    }),
  ];
}

const PATH_STATE: Record<ReturnType<typeof pathStatus>["key"], RateState> = {
  within: "within",
  over: "over",
  unproven: "short",
  nothing_counts: "open",
  too_few: "short",
  not_measured: "open",
};

function pathRate(row: VerifierPathRow, status: VerifierPathsStatus): ErrorRate {
  const m = row.look.measurement;
  const tag = pathStatus(row);
  const held = row.standing.kind === "held";
  return rateOf({
    id: `path:${row.rule}`,
    group: "paths",
    what: `Verifier path: ${row.label}`,
    measuredOn: "Constructed errors built on real posts",
    errors: m?.leaks ?? 0,
    of: m?.posts ?? 0,
    unit: "posts",
    bound: m && m.posts >= STRATUM_MIN ? m.bound : null,
    budget: status.budget,
    state: PATH_STATE[tag.key],
    verdict: `${held ? "held, " : ""}${tag.label.toLowerCase()}`,
    steers: held
      ? "Held: its claims are unconfirmed and go to the second reader"
      : row.nothingCounts
        ? "Nothing until an error aimed at it counts"
        : "Holds the path when it is over budget",
    explain: [
      row.meaning,
      statusExplanation(row, status),
      ...(m
        ? [
            `${row.look.current ? "" : `Earlier measurement, under ${m.version}. `}${measurementSentence(m, status)}`,
          ]
        : []),
      `Decides ${row.claims.verified.toLocaleString("en-US")} claims now. On real claims, a person's audit: ${auditLine(row, status.auditAvailable).text}`,
    ],
    detail: "verifier-paths",
  });
}

export const pathRates = (s: VerifierPathsStatus | null): ErrorRate[] =>
  s?.available ? s.paths.map((p) => pathRate(p, s)) : [];

/**
 * The end of the axis meters share when they stand above each other, rounded up to 5 %. A rate with
 * no case has a bound of 100 % and would squash every other meter.
 */
export function meterMax(rates: readonly ErrorRate[]): number {
  const top = Math.max(
    AUDIT_BUDGET * 2,
    ...rates.filter((r) => r.rate !== null).map((r) => r.bound ?? r.rate ?? 0),
  );
  return Math.min(1, Math.ceil(Math.round(top * 1000) / 50) / 20);
}

/** What a screen reader hears of a meter, and the sentence under it on a narrow screen. */
export const rateText = (r: ErrorRate): string =>
  r.rate === null
    ? `${r.what}: nothing decided yet`
    : `${r.what}: ${r.errors} of ${r.of} ${r.unit}${
        r.bound === null ? "" : `, at most ${pctPrecise(r.bound)}`
      }, budget ${pct(r.budget)}`;
