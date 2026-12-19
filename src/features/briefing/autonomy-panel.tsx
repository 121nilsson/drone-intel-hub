import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { summarizeAutonomy, type AutonomyCell } from "@/features/briefing/autonomy-row";
import { fetchLedgerWindowCounts } from "@/shared/infra/autonomy/ledger-window.functions";
import { ArrowRight, CircleCheck, Undo2, Workflow } from "lucide-react";
import { Tag } from "@/shared/ui/primitives";

type Read =
  | { status: "loading" }
  | { status: "absent" }
  | { status: "error"; message: string }
  | { status: "ok"; counts: Record<string, number> };

/** A count that opens the ledger on the kind behind it; a zero is plain text. */
function Count({ cell, word }: { cell: AutonomyCell; word: string }) {
  const text = (
    <>
      {cell.count}
      <span className="sr-only"> {word}</span>
    </>
  );
  if (!cell.count || !cell.kind) return <span>{text}</span>;
  return (
    <Link
      to="/ledger"
      search={{ kind: cell.kind }}
      className="hover:text-primary hover:underline"
      title={cell.count + " " + word}
    >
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
    <section>
      <header className="-mx-4 -mt-4 flex min-h-14 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <h2 className="flex flex-wrap items-center gap-2 font-semibold tracking-tight">
          <Workflow className="size-[1.125rem] text-primary" aria-hidden />
          Autonomous changes{" "}
          <span className="text-xs font-normal tracking-normal text-muted-foreground">
            Last 7 days
          </span>
        </h2>
        <Link
          to="/ledger"
          className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-primary hover:underline"
        >
          <Tag tone="success" caps={false} mono={false} className="bg-success/10 text-xs">
            <CircleCheck aria-hidden className="size-3.5" />
            {summary.applied} applied
          </Tag>
          <Tag tone="warning" caps={false} mono={false} className="bg-warning/10 text-xs">
            <Undo2 aria-hidden className="size-3.5" />
            {summary.takenBack} taken back
          </Tag>
          <span className="inline-flex items-center gap-1">
            Breakdown <ArrowRight className="size-3.5" aria-hidden />
          </span>
        </Link>
      </header>
      <ul className="-mx-4 grid grid-cols-2 gap-y-4 pt-4 sm:grid-cols-3 lg:grid-cols-6">
        {summary.rows.map((r) => (
          <li
            key={r.id}
            className="flex min-w-0 flex-col justify-between px-4 [overflow-wrap:anywhere] max-sm:even:border-l sm:max-lg:[&:not(:nth-child(3n+1))]:border-l lg:not-first:border-l"
          >
            <p className="text-[13px] text-muted-foreground">{r.label}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[1.375rem] leading-tight font-medium">
              <Count cell={r.applied} word="applied" />
              {r.takenBack.count > 0 && (
                <span className="inline-flex items-center gap-1 text-[13px] text-warning">
                  <Undo2 className="size-3.5" aria-hidden />
                  <Count cell={r.takenBack} word="taken back" />
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
