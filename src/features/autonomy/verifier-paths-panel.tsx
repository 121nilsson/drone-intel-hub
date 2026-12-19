import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { VerifierPathRow, VerifierPathsStatus } from "@/shared/contracts/verifier-paths";
import { fetchVerifierPaths } from "@/shared/infra/verification/verifier-paths.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { dateTime, pct } from "@/shared/ui/format";
import { Panel, Tag } from "@/shared/ui/primitives";
import { Explain } from "./explain";
import { ReleasePathHold } from "./release-path-hold";
import {
  auditLine,
  kindLines,
  measurementSentence,
  pathStatus,
  statusExplanation,
  steersSentence,
  type KindLine,
} from "./verifier-paths-view";

/**
 * The four ways the verifier's identity check passes a claim, each measured on constructed errors
 * built on real posts (loop `verification:paths`), with what a measurement over budget does: the
 * path's claims turn unconfirmed and go to the second reader. The panel shows every number next to
 * the cases behind it and its bound, and says that a rate here is the share of real posts on which
 * a constructed error passes, not the path's error rate on real claims. The audit's answers sit
 * beside it as the only reading on real claims; they steer nothing.
 */

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function kindColumns(): readonly Column<KindLine>[] {
  return [
    { id: "kind", header: "Kind of constructed error", cell: (k) => k.label },
    {
      id: "built",
      header: "Built on",
      cell: (k) => (k.built === null ? "—" : `${k.built} posts`),
      align: "right",
      className: "font-mono",
    },
    {
      id: "leaked",
      header: "Passed on",
      cell: (k) => (k.leaked === null ? "—" : `${k.leaked} posts`),
      align: "right",
      className: "font-mono",
    },
    {
      id: "counts",
      header: "Counts towards a hold",
      cell: (k) =>
        k.counts ? (
          <Tag tone="success">counts</Tag>
        ) : (
          <span>
            <Tag tone="muted">already known</Tag>
            <span className="ml-1 text-[11px] text-muted-foreground">shown, does not count</span>
          </span>
        ),
    },
  ];
}

function Standing({
  row,
  status,
  onChanged,
}: {
  row: VerifierPathRow;
  status: VerifierPathsStatus;
  onChanged: () => void;
}) {
  const s = row.standing;
  if (s.kind !== "held")
    return (
      <p className="text-xs">
        <span className="font-medium">Passing.</span>{" "}
        <span className="text-muted-foreground">
          Its claims count as the verifier decided them.
          {row.ownerReleased
            ? ` The owner released it under ${status.version}, so it is not held again under this version.`
            : ""}
        </span>
      </p>
    );
  return (
    <div className="space-y-1 text-xs">
      <p>
        <span className="font-medium text-destructive">
          Held since {s.since ? dateTime(s.since) : "an unrecorded time"}
        </span>{" "}
        <span className="text-muted-foreground">
          under {s.version ?? "an earlier verifier version"}, by a measurement in which constructed
          errors passed on {s.leaks ?? "?"} of {s.posts ?? "?"} real posts
          {s.bound !== undefined ? ` (upper bound ${pct(s.bound)})` : ""}.
          {s.claimsAtHold !== undefined
            ? ` ${s.claimsAtHold} claim${s.claimsAtHold === 1 ? "" : "s"} turned uncertain when it was held and go to the second reader.`
            : ""}{" "}
          <Link
            to="/ledger"
            search={{ kind: "verifier_path_held" }}
            className="text-primary hover:underline"
          >
            In the ledger →
          </Link>
        </span>
      </p>
      {!status.switchOn && (
        <p className="text-muted-foreground">
          The switch is off, so no marker stands now. The hold stays in the ledger and applies again
          when the switch is on.
        </p>
      )}
      <ReleasePathHold rule={row.rule} version={status.version} onDone={onChanged} />
    </div>
  );
}

function PathBlock({
  row,
  status,
  onChanged,
}: {
  row: VerifierPathRow;
  status: VerifierPathsStatus;
  onChanged: () => void;
}) {
  const tag = pathStatus(row);
  const m = row.look.measurement;
  const audit = auditLine(row, status.auditAvailable);
  const lines = kindLines(row);
  const held = row.standing.kind === "held";
  return (
    <li className="space-y-3 border border-border p-4" aria-label={row.label}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">{row.label}</h3>
        <Tag tone={held ? "danger" : "success"}>{held ? "Held" : "Passing"}</Tag>
        <Tag tone={tag.tone}>{tag.label}</Tag>
        <span className="font-mono text-[11px] text-muted-foreground">{row.rule}</span>
      </div>
      <p className="text-xs text-muted-foreground">{row.meaning}</p>

      <Standing row={row} status={status} onChanged={onChanged} />

      <div className="space-y-1 text-xs">
        <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          Latest measurement
        </p>
        <p className="text-muted-foreground">{statusExplanation(row, status)}</p>
        {m && (
          <p>
            {row.look.current ? "" : `Earlier measurement, under ${m.version}: `}
            {measurementSentence(m, status)}
            {row.look.measuredAt ? (
              <span className="text-muted-foreground">
                {" "}
                Measured {dateTime(row.look.measuredAt)} under {m.version}.
              </span>
            ) : null}
          </p>
        )}
        <p className="text-muted-foreground">{steersSentence(row)}</p>
      </div>

      <DataTable
        bare
        label={`Kinds of constructed error aimed at “${row.label}”`}
        columns={kindColumns()}
        rows={lines}
        rowKey={(k) => k.name}
      />

      <p className="text-xs text-muted-foreground">
        Decides {row.claims.verified} claim{row.claims.verified === 1 ? "" : "s"} now (verified).{" "}
        {row.claims.onPath} claim{row.claims.onPath === 1 ? "" : "s"} pass the identity check by
        this path, {row.claims.held} of them held.
      </p>
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Audit, real claims: </span>
        {audit.text}
      </p>
    </li>
  );
}

function Body({ status, onChanged }: { status: VerifierPathsStatus; onChanged: () => void }) {
  const nothingYet = status.lastRunAt === null && status.paths.every((p) => !p.look.measurement);
  const withoutRuleAudit = status.paths.find((p) => p.audit.drawnWithoutRule)?.audit
    .drawnWithoutRule;
  return (
    <>
      {!status.switchOn && (
        <p role="status" className="mt-3 text-sm text-destructive">
          The switch verifier_path_brake is off. Nothing is measured, held or released, and no held
          marker stands: every claim counts as the verifier decided it. What is shown is what the
          ledger last recorded.
        </p>
      )}
      {nothingYet && (
        <p className="mt-3 text-sm text-muted-foreground">
          Nothing measured yet: the nightly run (02:53) has not looked at a path. Each path is
          looked at once per verifier version ({status.version}).
        </p>
      )}
      <ul className="mt-4 space-y-4">
        {status.paths.map((row) => (
          <PathBlock key={row.rule} row={row} status={status} onChanged={onChanged} />
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        {status.claimsWithoutRule} of {status.claimsWithVerdict} machine claims with a verdict carry
        no rule: verdicts older than deterministic-28 whose post has left the archive, and, right
        after a verifier upgrade, claims the hourly run has not reached yet. A hold cannot reach
        them.
        {withoutRuleAudit
          ? ` ${withoutRuleAudit} audited claims were drawn before the rule was recorded and belong to no path above.`
          : ""}{" "}
        {status.lastRunAt ? `Last run ${dateTime(status.lastRunAt)}.` : "No run recorded yet."}
      </p>
    </>
  );
}

export function VerifierPathsPanel() {
  const [status, setStatus] = useState<VerifierPathsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keeps what is shown while it reloads, so a release does not blank the panel.
  const load = useCallback(() => {
    let cancelled = false;
    fetchVerifierPaths().then(
      (s) => {
        if (!cancelled) {
          setStatus(s);
          setError(null);
        }
      },
      (e: unknown) => {
        if (!cancelled) setError(message(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => load(), [load]);

  return (
    <Panel
      title="Verifier paths"
      right={
        <Tag tone="muted" mono>
          brakes paths
        </Tag>
      }
    >
      <p className="text-xs text-muted-foreground">
        The verifier&apos;s identity check passes a claim in one of four ways. Each is tried on
        constructed errors built on real posts, once per verifier version. A rate here is the share
        of real posts on which a constructed error passes, not the path&apos;s error rate on real
        claims. A path over budget is held: its claims turn unconfirmed and go to the second reader.
      </p>
      {status && (
        <div className="mt-2">
          <Explain>
            <p>{status.measuredAgainst}</p>
            <p>{status.steers}</p>
            <p>
              The audit line is a person&apos;s sample of real claims, drawn by the verifier rule
              that decided them. It is shown beside each path and steers nothing: the loop never
              reads it.
            </p>
          </Explain>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Could not load the verifier paths ({error}).
        </p>
      )}
      {!status && !error ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
      ) : status && !status.available ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          The ledger and the catalogue cannot be read here
          {status.reason ? ` (${status.reason})` : ""}, so no path can be shown.
        </p>
      ) : status ? (
        <Body status={status} onChanged={() => void load()} />
      ) : null}
    </Panel>
  );
}
