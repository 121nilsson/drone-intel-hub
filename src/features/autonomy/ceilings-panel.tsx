import type { CostCeiling } from "@/shared/contracts/cost-report";
import { cn } from "@/lib/utils";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct, shortCount } from "@/shared/ui/format";
import { Panel } from "@/shared/ui/primitives";
import {
  ceilingSentence,
  ceilingUses,
  NEAR_CEILING,
  nearCeilings,
  unreadCeilings,
} from "./ceilings";
import { useCostReport } from "./use-operations-status";

/** Use against a ceiling: the numbers, and a bar that turns amber near it and red at it. */
function Use({ used, ceiling, unit }: { used: number; ceiling: number; unit?: string }) {
  if (ceiling <= 0)
    return (
      <span className="text-xs text-muted-foreground">{shortCount(used)} used, no ceiling set</span>
    );
  const share = used / ceiling;
  return (
    <div className="min-w-0">
      <span className="font-mono text-xs tabular-nums">
        {shortCount(used)} of {shortCount(ceiling)}
        {unit && ` ${unit}`} <span className="text-muted-foreground">({pct(share)})</span>
      </span>
      <span className="mt-1 block h-1 w-full max-w-40 rounded-full bg-muted">
        <span
          className={cn(
            "block h-full rounded-full",
            share >= 1 ? "bg-destructive" : share >= NEAR_CEILING ? "bg-warning" : "bg-primary",
          )}
          style={{ width: `${Math.min(100, share * 100)}%` }}
        />
      </span>
    </div>
  );
}

const columns: readonly Column<CostCeiling>[] = [
  { id: "name", header: "Ceiling", cell: (c) => <span className="font-medium">{c.name}</span> },
  {
    id: "use",
    header: "Output today, or searches in 24 h",
    cell: (c) =>
      c.unavailable ? (
        <span className="text-xs text-destructive">could not be read: {c.unavailable}</span>
      ) : c.searches ? (
        <Use used={c.searches.used} ceiling={c.searches.ceiling} unit="searches" />
      ) : c.output ? (
        <Use used={c.output.used} ceiling={c.output.ceiling} />
      ) : (
        "—"
      ),
  },
  {
    id: "share",
    header: "Share of the day",
    cell: (c) => (
      <span className="font-mono text-xs tabular-nums">
        {c.output?.percent === undefined ? "—" : `${c.output.percent}%`}
      </span>
    ),
  },
  {
    id: "stops",
    header: "What stops at the ceiling",
    cell: (c) => <span className="text-xs text-muted-foreground">{c.stops}</span>,
  },
  {
    id: "counted",
    header: "How it is counted",
    cell: (c) => <span className="text-xs text-muted-foreground">{c.counted}</span>,
  },
];

/** The daily ceilings, the most used first. The page puts it on top once one is nearly used up. */
export function CeilingsPanel({ id }: { id?: string }) {
  const { data: report, error } = useCostReport();
  const ceilings = report?.ceilings ?? [];
  const uses = ceilingUses(ceilings);
  const near = nearCeilings(ceilings);
  const unread = unreadCeilings(ceilings);
  // The first share says when they all start again; without one the ceilings are the loops' own.
  const resets = ceilings.find((c) => c.output?.resets)?.output?.resets;
  // One without a use goes last.
  const place = (c: CostCeiling) => {
    const i = uses.findIndex((u) => u.id.startsWith(`${c.id}:`));
    return i < 0 ? uses.length : i;
  };
  const rows = [...ceilings].sort((a, b) => place(a) - place(b));
  return (
    <Panel
      id={id}
      title="Daily ceilings"
      right={
        <span className="text-xs text-muted-foreground">
          {uses[0] ? `Most used: ${uses[0].name}, ${pct(uses[0].share)}` : ""}
          {unread ? `${uses[0] ? "; " : ""}${unread} could not be read` : ""}
        </span>
      }
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          The ceilings could not be read: {error}
        </p>
      )}
      {!report && !error && <p className="text-sm text-muted-foreground">Loading the ceilings…</p>}
      {near.length > 0 && (
        <ul className="mb-3 space-y-1 text-sm">
          {near.map((u) => (
            <li key={u.id} className={u.share >= 1 ? "text-destructive" : "text-warning"}>
              {ceilingSentence(u)}.
            </li>
          ))}
        </ul>
      )}
      {report && (
        <>
          <DataTable
            bare
            tableFrom="4xl"
            cardLayout="stacked"
            label="Daily ceilings"
            columns={columns}
            rows={rows}
            rowKey={(c) => c.id}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            {resets
              ? `The day's output on the provider account with a weekly quota is divided between the loops by these shares, weighted as the quota is. They start again at ${resets.slice(11, 16)} UTC. A call that timed out counts at what was set aside for it. Input has no ceiling.`
              : "No provider account has a weekly output quota, so these loops have a ceiling of their own and the rest run until a provider refuses them. They start again at midnight UTC. Input has no ceiling."}{" "}
            The searches are counted over the last 24 hours. The work that stopped goes on by itself
            then.
          </p>
        </>
      )}
    </Panel>
  );
}
