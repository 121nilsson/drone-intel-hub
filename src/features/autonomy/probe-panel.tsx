import { useState } from "react";
import { AUDIT_BUDGET } from "@/entities/drone/audit";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import {
  probeSentence,
  type ProbeReport,
  type ProbeStratum,
  type ProbeTally,
} from "@/shared/infra/evaluation/probe-strata";
import { STRATUM_MIN } from "@/entities/drone/verifier-controls";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { dateTime, pct, pctPrecise } from "@/shared/ui/format";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Panel, Tag } from "@/shared/ui/primitives";
import { Explain } from "@/shared/ui/explain";
import { Figures, Stat } from "@/shared/ui/stat";
import { useProbeReport } from "./use-autonomy-status";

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
  {
    id: "family",
    header: "Family",
    cell: (s) => s.family,
    cardCell: (s) => (
      <>
        {s.family} <span className="font-mono text-muted-foreground">{s.language}</span>
      </>
    ),
  },
  {
    id: "language",
    header: "Language",
    inCard: "none",
    cell: (s) => s.language,
    className: "font-mono",
  },
  {
    id: "route",
    header: "Model route",
    inCard: "line",
    cell: (s) => s.route,
    cardCell: (s) => <span className="font-mono text-xs text-muted-foreground">{s.route}</span>,
    className: "min-w-40 font-mono text-xs [overflow-wrap:anywhere]",
  },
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
  { id: "status", header: "Status", inCard: "aside", cell: statusTag },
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
    className: "whitespace-nowrap font-mono text-xs",
  },
  {
    id: "post",
    header: "Post",
    inCard: "title",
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
    inCard: "aside",
    cell: (r) => (
      <div className="space-y-0.5">
        <Tag tone={RESULT_TONE[r.result]}>{r.result}</Tag>
        {r.detail && <p className="text-[11px] text-muted-foreground">{r.detail}</p>}
      </div>
    ),
  },
  {
    id: "route",
    header: "Route",
    cell: (r) => r.route,
    className: "min-w-36 font-mono text-[11px] [overflow-wrap:anywhere]",
  },
];

/** The failed checks of one post and its variants, read together: one cause, one row. */
interface ProbeGroup {
  post: string;
  /** The post itself and its variants (…~unit, …~removal) that failed. */
  fixtures: string[];
  checks: ProbeRow[];
  /** The worst result among them: wrong before error before missed. */
  result: ProbeRow["result"];
}

const RANK: Record<ProbeRow["result"], number> = { wrong: 0, error: 1, missed: 2, ok: 3 };

function groupProblems(rows: readonly ProbeRow[]): ProbeGroup[] {
  const groups = new Map<string, ProbeGroup>();
  for (const r of rows) {
    const post = r.fixtureId.split("~")[0]!;
    const g = groups.get(post) ?? { post, fixtures: [], checks: [], result: r.result };
    if (!g.fixtures.includes(r.fixtureId)) g.fixtures.push(r.fixtureId);
    g.checks.push(r);
    if (RANK[r.result] < RANK[g.result]) g.result = r.result;
    groups.set(post, g);
  }
  return [...groups.values()].sort(
    (a, b) => RANK[a.result] - RANK[b.result] || b.checks.length - a.checks.length,
  );
}

const distinct = (xs: readonly (string | undefined)[]) => [
  ...new Set(xs.filter((x): x is string => !!x)),
];

const groupColumns: readonly Column<ProbeGroup>[] = [
  {
    id: "post",
    header: "Post",
    cell: (g) => (
      <>
        <span className="font-mono text-xs whitespace-nowrap" title={g.fixtures.join(", ")}>
          {postLabel(g.post)}
        </span>
        {g.fixtures.length > 1 && (
          <div className="text-xs text-muted-foreground">{g.fixtures.length} versions of it</div>
        )}
      </>
    ),
  },
  {
    id: "what",
    header: "What went wrong",
    inCard: "line",
    cell: (g) => (
      <span className="text-sm">
        <span
          className={
            g.result === "wrong"
              ? "text-destructive"
              : g.result === "missed"
                ? "text-warning"
                : "text-muted-foreground"
          }
        >
          {g.result === "wrong" ? "Wrong" : g.result === "missed" ? "Missed" : "Failed"}
        </span>
        {distinct(g.checks.map((c) => c.detail)).length > 0 && (
          <span className="text-muted-foreground">
            {" "}
            · {distinct(g.checks.map((c) => c.detail)).join("; ")}
          </span>
        )}
      </span>
    ),
  },
  {
    id: "checks",
    header: "Checks",
    inCard: "aside",
    cell: (g) => g.checks.length,
    cardCell: (g) => (
      <span className="font-mono text-muted-foreground">
        {g.checks.length} check{g.checks.length === 1 ? "" : "s"}
      </span>
    ),
    align: "right",
    className: "font-mono",
  },
  {
    id: "expected",
    header: "Known answers",
    cell: (g) => distinct(g.checks.map((c) => c.expected)).join(" · "),
    className: "font-mono text-xs",
  },
  {
    id: "route",
    header: "Route",
    cell: (g) => distinct(g.checks.map((c) => c.route)).join(", "),
    className: "min-w-36 font-mono text-[11px] [overflow-wrap:anywhere]",
  },
];

/** What the strata say at a glance: how many can be told apart from too few, and the worst. */
function strataNote(strata: readonly ProbeStratum[]): string {
  const told = strata.filter((x) => x.status !== "too_few");
  const over = told.filter((x) => x.status === "over" && !x.short);
  if (!told.length) return `Each under ${STRATUM_MIN} independent posts, too few to say on its own`;
  return over.length
    ? `${over.length} over budget, ${told.length - over.length} within; the rest too few to say`
    : `${told.length} within budget; the rest too few to say`;
}

function trend(now: ProbeTally, before?: ProbeTally): string | undefined {
  if (!before || !before.checks || !now.checks) return undefined;
  const a = now.wrong / now.checks;
  const b = before.wrong / before.checks;
  const d = (a - b) * 100;
  if (Math.abs(d) < 0.05) return "unchanged from a week ago";
  return `${d > 0 ? "up" : "down"} ${Math.abs(d).toFixed(1)} points from a week ago`;
}

export function ProbePanel() {
  const { data: report, error } = useProbeReport();
  const [strataOpen, setStrataOpen] = useState(false);
  const [checksOpen, setChecksOpen] = useState(false);

  const s = report?.summary;
  return (
    <Panel
      title="Known answers through the chain"
      right={
        s ? (
          <span className="text-xs text-muted-foreground">
            {s.lastProbedAt ? `Last probed ${dateTime(s.lastProbedAt)}` : "Never probed"} ·{" "}
            {s.posts} posts, last {s.windowDays} days
          </span>
        ) : undefined
      }
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load the known answers ({error}).
        </p>
      )}
      {!report && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {s && report && (
        <>
          <p className="text-sm">{probeSentence(s)}</p>
          {report.outdated > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              Left out: {report.outdated} check{report.outdated === 1 ? "" : "s"} of the git corpus,
              right or wrong, whose post or known answer was changed after the reading, or that were
              stored before 17 Dec 2026 without a mark of which answer they were read against. A
              post still in the corpus is read again before the others.
            </p>
          )}
          {s.total.checks > 0 && (
            <>
              <Figures cols={3} className="mt-4">
                <Stat
                  flat
                  label="Wrong: a false figure, or the wrong system"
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
                  flat
                  label="Figures found on the right system"
                  value={found(s.total)}
                  hint={`${s.total.missed} checks missed; a miss loses a fact and files nothing false`}
                />
                <Stat
                  flat
                  label="Probe output tokens today"
                  value={
                    report.output
                      ? `${report.output.used.toLocaleString("en-US")} of ${report.output.ceiling.toLocaleString("en-US")}`
                      : "—"
                  }
                  hint={
                    report.output
                      ? report.output.percent === undefined
                        ? "a ceiling of their own"
                        : `${report.output.percent}% of the provider account's day, theirs alone`
                      : "no ceiling without a database"
                  }
                />
              </Figures>
              {report.problems.length > 0 && (
                <div className="mt-5">
                  <h3 className="mb-1 text-xs text-muted-foreground">
                    Checks that did not come out right, grouped by post, wrong first
                  </h3>
                  <DataTable
                    bare
                    cardLayout="stacked"
                    tableFrom="4xl"
                    label="Known-answer checks that failed, by post"
                    columns={groupColumns}
                    rows={groupProblems(report.problems)}
                    rowKey={(g) => g.post}
                  />
                </div>
              )}
              <DisclosureRow
                as="div"
                className="mt-4"
                title={`${s.strata.length} attribute, language and route groups`}
                description={strataNote(s.strata)}
                open={strataOpen}
                onToggle={() => setStrataOpen((o) => !o)}
              >
                <DataTable
                  bare
                  cardLayout="grid"
                  tableFrom="5xl"
                  label="Known-answer strata"
                  columns={strataColumns}
                  rows={s.strata}
                  rowKey={(x) => `${x.family}|${x.language}|${x.route}`}
                />
              </DisclosureRow>
              {report.problems.length > 0 && (
                <DisclosureRow
                  as="div"
                  className="mt-2"
                  title="Each check that did not come out right"
                  count={report.problems.length}
                  open={checksOpen}
                  onToggle={() => setChecksOpen((o) => !o)}
                >
                  <DataTable
                    bare
                    cardLayout="grid"
                    tableFrom="4xl"
                    label="Known-answer checks that failed"
                    columns={problemColumns}
                    rows={report.problems}
                    rowKey={(r) => `${r.fixtureId}|${r.kind}|${r.semantic ?? ""}|${r.expected}`}
                  />
                </DisclosureRow>
              )}
            </>
          )}
        </>
      )}
      <div className="mt-4">
        <Explain>
          <p>
            What is measured: posts whose answer is known before the pipeline reads them are run
            every night (job evaluation:probes, 02:50 UTC, up to 30 posts, the ones whose answer was
            corrected since and then the ones probed longest ago first) through the same chain as a
            real post: the same extractors and model route, the same prompt, normalization with the
            stored taxonomy, the evidence brake and matching against the catalogue. Nothing is
            written; what would have been stored is graded.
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
            catalogued system&apos;s name and once with a made-up one no catalogue holds; and the
            known answers from Wikidata (shown below): a figure Wikidata states, on a post whose
            claim quotes it, with a name both sides answer to. Fixtures the system harvested from
            its own agreeing readers are left out, since they are not an independent answer, and the
            corpus export (scripts/eval-export.mjs) leaves them out too. No loop reads a seed-set
            result: the two that act on the probes read the git posts, their variants and the
            answers from Wikidata.
          </p>
          <p>
            Results: ok; missed (not produced, which loses a fact); wrong (a forbidden figure
            produced, a figure filed under another system, or the post filed under another entry,
            which files a false fact). The bound is the one-sided 95 % upper bound on the wrong
            rate, against the same {budget} budget as the second reader&apos;s controls. Each check
            counts once, at its latest reading in the last 30 days: probing the same post again with
            the same model mostly repeats the answer. A reading of an answer that was corrected
            since is not counted, right or wrong. Under 20 checks a stratum is too few to say.
          </p>
          <p>
            What the system does with it (switch PROBE_BRAKE): a model route is withdrawn when the
            posts probed before and after it was applied read worse, and after a new pipeline
            version the re-read of the archive waits for the probes (36 hours at most) and is held
            while they read worse than under the version the archive is in (7 days at most). Both
            compare a post with its own earlier reading, a post and its variants counting once, and
            act at 1 % in a one-sided sign test over at least 20 posts. Not yet: a family over
            budget pausing its own autonomous steps. The probes have their own output tokens for the
            day, apart from the readers&apos;.
          </p>
        </Explain>
      </div>
    </Panel>
  );
}
