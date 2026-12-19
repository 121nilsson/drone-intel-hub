import { useEffect, useState } from "react";
import { AUDIT_BUDGET } from "@/entities/drone/audit";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import {
  probeSentence,
  type ProbeReport,
  type ProbeStratum,
  type ProbeTally,
} from "@/shared/infra/evaluation/probe-strata";
import { fetchProbeReport } from "@/shared/infra/evaluation/probes.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { dateTime, pct, pctPrecise } from "@/shared/ui/format";
import { CardGrid, Panel, Tag, Eyebrow } from "@/shared/ui/primitives";
import { Explain } from "./explain";
import { Stat } from "./stat";

/**
 * Known answers through the chain: posts whose answer is known before the pipeline reads them,
 * run daily through the production chain without writing anything (evaluation:probes), graded
 * against the git corpus. The one measure on this page that the system does not grade itself.
 */

const budget = pct(AUDIT_BUDGET);

function statusTag(t: ProbeTally) {
  if (t.status === "too_few") return <Tag tone="muted">Too few to say</Tag>;
  if (t.status === "within") return <Tag tone="success">Within budget</Tag>;
  if (t.short) return <Tag tone="muted">Within so far</Tag>;
  return <Tag tone="danger">Over budget</Tag>;
}

/** "X wrong of Y", with the bound only where it means something (see probe-strata.ts). */
function wrongCell(t: ProbeTally) {
  if (t.checks === 0) return <span className="text-muted-foreground">none yet</span>;
  if (t.status === "too_few")
    return (
      <span>
        {t.wrong} of {t.checks}
        <span className="text-muted-foreground"> · {t.stillNeeded} more needed</span>
      </span>
    );
  if (t.short)
    return (
      <span title={`bound ${pctPrecise(t.bound)}`}>
        {t.wrong} of {t.checks}
        <span className="text-muted-foreground"> · {t.stillNeeded} more needed to show it</span>
      </span>
    );
  return (
    <span>
      {t.wrong} of {t.checks}{" "}
      <span className="text-muted-foreground">(bound {pctPrecise(t.bound)})</span>
    </span>
  );
}

const found = (t: ProbeTally) =>
  t.figures ? `${t.figuresFound} of ${t.figures} (${pct(t.figuresFound / t.figures)})` : "—";

const strataColumns: readonly Column<ProbeStratum>[] = [
  { id: "family", header: "Family", cell: (s) => s.family },
  { id: "language", header: "Language", cell: (s) => s.language, className: "font-mono" },
  { id: "route", header: "Model route", cell: (s) => s.route, className: "font-mono text-xs" },
  {
    id: "checks",
    header: "Checks (independent)",
    cell: (s) => `${s.checks} (${s.units})`,
    align: "right",
    className: "font-mono",
  },
  { id: "wrong", header: "Wrong", cell: wrongCell, className: "font-mono" },
  { id: "missed", header: "Missed", cell: (s) => s.missed, align: "right", className: "font-mono" },
  { id: "found", header: "Figures found", cell: found, className: "font-mono" },
  { id: "status", header: "Status", cell: statusTag },
];

const RESULT_TONE = {
  wrong: "danger",
  missed: "warning",
  ok: "success",
  error: "muted",
} as const;
const KIND_LABEL = {
  identity: "system",
  figure: "figure",
  forbid: "must not yield",
  distractor: "not another system's",
  error: "the pipeline failed",
} as const;

/** A git fixture's id, shortened; a variant keeps its kind ("…~unit") visible. */
const postLabel = (id: string) => {
  const [base, variant] = id.split("~");
  return variant ? `${base!.slice(0, 8)}~${variant}` : id.slice(0, 12);
};

const problemColumns: readonly Column<ProbeRow>[] = [
  {
    id: "when",
    header: "Probed (UTC)",
    cell: (r) => dateTime(r.probedAt),
    className: "font-mono text-xs",
  },
  {
    id: "post",
    header: "Post",
    cell: (r) => (
      <span className="font-mono text-xs" title={r.fixtureId}>
        {postLabel(r.fixtureId)}
      </span>
    ),
  },
  { id: "kind", header: "Check", cell: (r) => KIND_LABEL[r.kind], className: "text-xs" },
  {
    id: "expected",
    header: "Known answer",
    cell: (r) => r.expected,
    className: "font-mono text-xs",
  },
  {
    id: "got",
    header: "Chain gave",
    cell: (r) => r.got ?? <span className="text-muted-foreground">nothing</span>,
    className: "font-mono text-xs",
  },
  {
    id: "result",
    header: "Result",
    cell: (r) => (
      <div className="space-y-0.5">
        <Tag tone={RESULT_TONE[r.result]}>{r.result}</Tag>
        {r.detail && <p className="text-[11px] text-muted-foreground">{r.detail}</p>}
      </div>
    ),
  },
  { id: "route", header: "Route", cell: (r) => r.route, className: "font-mono text-[11px]" },
];

function trend(now: ProbeTally, before?: ProbeTally): string | undefined {
  if (!before || !before.checks || !now.checks) return undefined;
  const a = now.wrong / now.checks;
  const b = before.wrong / before.checks;
  const d = (a - b) * 100;
  if (Math.abs(d) < 0.05) return "unchanged from a week ago";
  return `${d > 0 ? "up" : "down"} ${Math.abs(d).toFixed(1)} points from a week ago`;
}

export function ProbePanel() {
  const [report, setReport] = useState<ProbeReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchProbeReport().then(
      (r) => {
        if (!cancelled) setReport(r);
      },
      (e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const s = report?.summary;
  return (
    <Panel title="Known answers through the chain">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {s && report && (
        <>
          <p className="text-sm">{probeSentence(s)}</p>
          {s.total.checks > 0 && (
            <>
              <CardGrid cols={2} className="mt-4">
                <Stat
                  label="Wrong (a false figure, or filed under the wrong system)"
                  value={`${s.total.wrong} of ${s.total.checks}`}
                  hint={
                    s.total.status === "too_few"
                      ? `too few to bound; ${s.total.stillNeeded} more independent checks needed`
                      : s.total.short
                        ? `within ${budget} so far; ${s.total.stillNeeded} more independent checks needed to show it`
                        : `${s.total.units} independent (a post and its variants count once); 95 % upper bound ${pctPrecise(s.total.bound)}, budget ${budget}${trend(s.total, s.previous) ? ` · ${trend(s.total, s.previous)}` : ""}`
                  }
                />
                <Stat
                  label="Figures found on the right system"
                  value={found(s.total)}
                  hint={`${s.total.missed} checks missed; a miss loses a fact and files nothing false`}
                />
                <Stat
                  label="Posts behind the checks"
                  value={String(s.posts)}
                  hint={`latest reading of each check, last ${s.windowDays} days`}
                />
                <Stat
                  label="Last probed"
                  value={s.lastProbedAt ? dateTime(s.lastProbedAt) : "never"}
                  hint={
                    report.tokens
                      ? `tokens today ${report.tokens.used.input.toLocaleString("en-US")} of ${report.tokens.ceiling.input.toLocaleString("en-US")} in, ${report.tokens.used.output.toLocaleString("en-US")} of ${report.tokens.ceiling.output.toLocaleString("en-US")} out`
                      : undefined
                  }
                />
              </CardGrid>
              <div className="mt-6">
                <Eyebrow as="h3" className="mb-1">
                  Per attribute family, language and model route
                </Eyebrow>
                <DataTable
                  bare
                  cards={false}
                  label="Known-answer strata"
                  columns={strataColumns}
                  rows={s.strata}
                  rowKey={(x) => `${x.family}|${x.language}|${x.route}`}
                />
              </div>
              {report.problems.length > 0 && (
                <div className="mt-6">
                  <Eyebrow as="h3" className="mb-1">
                    Checks that did not come out right (latest reading, wrong first)
                  </Eyebrow>
                  <DataTable
                    bare
                    cards={false}
                    label="Known-answer checks that failed"
                    columns={problemColumns}
                    rows={report.problems}
                    rowKey={(r) => `${r.fixtureId}|${r.kind}|${r.semantic ?? ""}|${r.expected}`}
                  />
                </div>
              )}
            </>
          )}
        </>
      )}
      <div className="mt-4">
        <Explain>
          <p>
            What is measured: posts whose answer is known before the pipeline reads them are run
            every night (job evaluation:probes, 02:50 UTC, up to 30 posts, the ones probed longest
            ago first) through the same chain as a real post: the same extractors and model route,
            the same prompt, normalization with the stored taxonomy, the evidence brake and matching
            against the catalogue. Nothing is written; what would have been stored is graded.
          </p>
          <p>
            Against what: the git corpus (eval-corpus.json and eval-mismatches.json), written and
            checked by hand; real posts that name several systems (eval-multi.json), each figure
            answered with the system it belongs to, kept where two annotating agents that worked
            apart agreed; the posts of the audit seed set, with the figures a person said each post
            states (expected) or does not state (must not be produced), shown as seed-…; and
            variants of the git posts whose answer follows from the change alone, with no model
            asked (shown as post~kind): a figure rewritten in another unit (km to miles, kg to lb,
            km/h to mph, m to ft; English posts), the sentence carrying a figure cut (that figure
            must then not be produced), and a sentence added that gives another system&apos;s figure
            for the same attribute (it must not land on the post&apos;s system), once with a
            catalogued system&apos;s name and once with a made-up one no catalogue holds. Fixtures
            the system harvested from its own agreeing readers are left out, since they are not an
            independent answer, and the corpus export (scripts/eval-export.mjs) leaves them out too.
            No loop reads a seed-set result: the two that act on the probes read the git posts only.
          </p>
          <p>
            Results: ok; missed (not produced, which loses a fact); wrong (a forbidden figure
            produced, a figure filed under another system, or the post filed under another entry,
            which files a false fact). The bound is the one-sided 95 % upper bound on the wrong
            rate, against the same {budget} budget as the second reader&apos;s controls. Each check
            counts once, at its latest reading in the last 30 days: probing the same post again with
            the same model mostly repeats the answer. Under 20 checks a stratum is too few to say.
          </p>
          <p>
            What the system does with it (switch PROBE_BRAKE): a model route is withdrawn when the
            posts probed before and after it was applied read worse, and after a new pipeline
            version the re-read of the archive waits for the probes (36 hours at most) and is held
            while they read worse than under the version the archive is in (7 days at most). Both
            compare a post with its own earlier reading, a post and its variants counting once, and
            act at 1 % in a one-sided sign test over at least 20 posts. Not yet: a family over
            budget pausing its own autonomous steps. The probes have their own daily token ceiling
            (PROBE_DAILY_INPUT_TOKENS, PROBE_DAILY_OUTPUT_TOKENS) apart from the readers&apos;.
          </p>
        </Explain>
      </div>
    </Panel>
  );
}
