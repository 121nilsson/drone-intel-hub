import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { summarizeAutonomy, type AutonomyCell } from "@/features/briefing/autonomy-row";
import { fetchLedgerWindowCounts } from "@/shared/infra/autonomy/ledger-window.functions";
import { Panel } from "@/shared/ui/primitives";

type Read =
  | { status: "loading" }
  | { status: "absent" }
  | { status: "error"; message: string }
  | { status: "ok"; counts: Record<string, number> };

/** A count that opens the ledger on the kind behind it; a zero is plain text. */
function Count({ cell, word }: { cell: AutonomyCell; word: string }) {
  const text = `${cell.count} ${word}`;
  if (!cell.count || !cell.kind) return <span>{text}</span>;
  return (
    <Link to="/ledger" search={{ kind: cell.kind }} className="text-primary hover:underline">
      {text}
    </Link>
  );
}

/**
 * What the system did on its own in the briefing's window, read from the decision ledger. With no
 * database there is no ledger and the panel is not drawn; a failed read says so.
 */
export function AutonomyPanel({ since }: { since: number }) {
  const [read, setRead] = useState<Read>({ status: "loading" });
  useEffect(() => {
    let live = true;
    fetchLedgerWindowCounts({ data: { since: new Date(since).toISOString() } })
      .then((r) => {
        if (live)
          setRead(r.status === "ok" ? { status: "ok", counts: r.counts } : { status: "absent" });
      })
      .catch((e) => {
        if (live) setRead({ status: "error", message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      live = false;
    };
  }, [since]);
  const summary = useMemo(
    () => (read.status === "ok" ? summarizeAutonomy(read.counts) : null),
    [read],
  );
  if (read.status === "absent" || read.status === "loading") return null;
  if (read.status === "error")
    return (
      <p className="font-mono text-xs text-muted-foreground" role="status">
        The system&apos;s own decisions could not be read from the ledger: {read.message}
      </p>
    );
  if (!summary) return null;
  return (
    <Panel
      title="What the system did on its own"
      right={
        <Link to="/ledger" className="font-mono text-xs text-primary hover:underline">
          {summary.applied} applied · {summary.takenBack} taken back, last 7 days →
        </Link>
      }
    >
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {summary.rows.map((r) => (
          <li key={r.id} className="min-w-0">
            <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
              {r.label}
            </p>
            <p className="mt-1 font-mono text-sm">
              <Count cell={r.applied} word="applied" />
            </p>
            {(r.takenBack.kind || r.takenBack.count > 0) && (
              <p className="font-mono text-xs text-muted-foreground">
                <Count cell={r.takenBack} word="taken back" />
              </p>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
