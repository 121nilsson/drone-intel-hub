import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AUDIT_BUDGET, errorRateUpperBound } from "@/entities/drone/audit";
import type {
  ExternalAnswersStatus,
  ExternalAnswerView,
} from "@/shared/contracts/external-answers";
import { fetchExternalAnswers } from "@/shared/infra/evaluation/external-answers.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { dateTime, pct, pctPrecise } from "@/shared/ui/format";
import { CardGrid, Eyebrow, Panel, Tag } from "@/shared/ui/primitives";
import { Explain } from "@/shared/ui/explain";
import { ShownName } from "@/shared/ui/links";
import { Stat } from "@/shared/ui/stat";
import { TakeBackExternalAnswer } from "./take-back-external-answer";

/**
 * Known answers from outside the system (loop evaluation:external): figures Wikidata states that a
 * catalogue claim also gives, kept with the post the claim quotes. The probes grade the chain on
 * them beside the git corpus. Shows how many there are, where they come from, what the probes made
 * of them, and a way back for each.
 */

/** Below this many checks no bound is read: "too few to tell". */
const MIN_CHECKS = 20;

const figureText = (a: ExternalAnswerView) =>
  a.figures
    .map(
      (f) =>
        `${f.semantic} = ${f.value} ${f.unit}` +
        (f.statedUnit !== f.unit || f.amount !== f.value ? ` (${f.amount} ${f.statedUnit})` : ""),
    )
    .join("; ");

export function ExternalAnswersPanel() {
  const [status, setStatus] = useState<ExternalAnswersStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    fetchExternalAnswers().then(
      (s) => {
        if (!cancelled) setStatus(s);
      },
      (e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(load, [load]);

  const columns: readonly Column<ExternalAnswerView>[] = [
    {
      id: "system",
      header: "System",
      cell: (a) => (
        <Link to="/systems/$id" params={{ id: a.droneId }} className="text-primary hover:underline">
          <ShownName id={a.droneId} name={a.droneName} />
        </Link>
      ),
    },
    {
      id: "item",
      header: "Wikidata item",
      className: "min-w-40",
      cell: (a) => (
        <a
          href={a.itemUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="text-primary hover:underline"
        >
          {a.itemLabel} <span className="font-mono text-xs">{a.item}</span>
        </a>
      ),
    },
    {
      id: "figures",
      header: "Known answer",
      className: "min-w-40",
      cell: (a) => (
        <span className="font-mono text-xs">
          {figureText(a)}
          {a.figures.some((f) => f.referenced) && (
            <Tag tone="muted" className="ml-1">
              referenced
            </Tag>
          )}
        </span>
      ),
    },
    {
      id: "post",
      header: "Post",
      cell: (a) => (
        <span className="text-xs">
          <span className="font-mono" title={a.postId}>
            {a.postId.slice(0, 12)}
          </span>
          <span className="block text-muted-foreground">
            {a.source} · names “{a.name}”
          </span>
        </span>
      ),
    },
    {
      id: "added",
      header: "Added (UTC)",
      cell: (a) => dateTime(a.addedAt),
      className: "font-mono text-xs whitespace-nowrap",
    },
    {
      id: "undo",
      header: <span className="sr-only">Take back</span>,
      inCard: "line",
      cell: (a) => <TakeBackExternalAnswer id={a.id} onDone={load} />,
    },
  ];

  const p = status?.probes;
  const bound = p && p.checks >= MIN_CHECKS ? errorRateUpperBound(p.checks, p.wrong) : undefined;
  return (
    <Panel title="Known answers from Wikidata">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {status && p && (
        <>
          <p className="text-sm">
            {status.active === 0
              ? `No known answer from ${status.source} yet.`
              : `${status.active} post${status.active === 1 ? "" : "s"} with ${status.figures} figure${status.figures === 1 ? "" : "s"} on ${status.systems} system${status.systems === 1 ? "" : "s"} are known answers from ${status.source}, beside the git corpus.`}{" "}
            {!status.enabled && (
              <Tag tone="warning">
                Switch external_answers is off: nothing is added and the probes leave these out
              </Tag>
            )}
          </p>
          <CardGrid cols={2} className="mt-4">
            <Stat
              label="Answers in force"
              value={`${status.active} posts · ${status.figures} figures`}
              hint={`source ${status.source}; ${status.referenced} of ${status.figures} figures cite a reference there; ${status.systems} systems`}
            />
            <Stat
              label="Withdrawn"
              value={`${status.superseded + status.rejected}`}
              hint={`${status.superseded} because Wikidata stopped stating the figure or the item stopped matching, ${status.rejected} taken back by the owner`}
            />
            <Stat
              label="Probes on these answers: wrong"
              value={p.checks ? `${p.wrong} of ${p.checks}` : "none yet"}
              hint={
                !p.checks
                  ? "the nightly probes pick them up, oldest-probed first"
                  : bound === undefined
                    ? `too few to tell (under ${MIN_CHECKS} checks); ${p.posts} posts`
                    : `95 % upper bound ${pctPrecise(bound)}, budget ${pct(AUDIT_BUDGET)}; ${p.posts} posts`
              }
            />
            <Stat
              label="Probes on these answers: figures found"
              value={p.checks ? `${p.ok} of ${p.checks}` : "none yet"}
              hint={`${p.missed} missed; latest reading of each check, steering the probe brake with the rest of the probes`}
            />
          </CardGrid>
          {status.byProperty.length > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              By Wikidata property:{" "}
              {status.byProperty.map((b) => `${b.label} (${b.property}) ${b.figures}`).join(" · ")}
            </p>
          )}
          {status.answers.length > 0 && (
            <div className="mt-6">
              <Eyebrow as="h3" className="mb-1">
                Answers in force, newest first
              </Eyebrow>
              <DataTable
                bare
                cardLayout="stacked"
                tableFrom="4xl"
                label="Known answers from Wikidata"
                columns={columns}
                rows={status.answers}
                rowKey={(a) => a.id}
              />
            </div>
          )}
        </>
      )}
      <div className="mt-4">
        <Explain>
          <p>
            Where they come from: every night (job evaluation:external, 02:17 UTC) the names of
            every catalogue entry are looked up on Wikidata. An item counts as the entry when it is
            a drone or counter-drone class, a label or alias shares a name of at least four
            characters with that entry and no other, and, when both name a manufacturer, the two
            agree. A figure it states once, without qualifiers (range, speed, ceiling, payload,
            wingspan, length, height, width, diameter), is converted to the catalogue&apos;s unit.
            Where a catalogue claim gives the same figure and its quote is in its post, that post
            becomes a known answer: Wikidata&apos;s value, a name both sides answer to as the post
            writes it, at most three posts per item.
          </p>
          <p>
            What it is not: the catalogue grading itself. The value and the name are
            Wikidata&apos;s; the claim only points at a post, and a claim an analyst rejected points
            at nothing. The posts are ones the chain once read right, so these answers catch the
            chain getting worse on them, not how often it was wrong to begin with.
          </p>
          <p>
            Brakes: a run adds at most its cap (one, growing by one per ten answers that stood a
            day, at most 40, and falling when answers are taken back). Each answer is checked
            against Wikidata again every night and withdrawn when the item no longer states the
            figure or no longer matches. Each addition and withdrawal is on the Ledger, where the
            owner can take an answer back too. Switch external_answers off: nothing is fetched or
            added, and the probes leave these answers out.
          </p>
        </Explain>
      </div>
    </Panel>
  );
}
