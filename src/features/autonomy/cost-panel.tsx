import { useEffect, useState } from "react";
import { COST_WINDOWS, type CostReport, type CostRow } from "@/shared/contracts/cost-report";
import { fetchCostReport } from "@/shared/infra/autonomy/cost-report.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Btn, CardGrid, Panel, Tag } from "@/shared/ui/primitives";
import { Stat } from "./stat";

/**
 * What each AI loop spent and what it bought. It measures: the owner sizes the daily ceilings from
 * it, and the model-route loop reads the same usage to pick a cheaper model that verifies as often.
 * Rows are sorted by outcomes per 1,000 tokens; a purpose with no countable product says so.
 */

const k = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : `${n}`);
const usd = (n: number) => `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}`;

function costCell(r: CostRow, pricesSet: number) {
  if (r.costUsd === null)
    return (
      <span className="text-xs text-muted-foreground">
        {pricesSet === 0 ? "no prices set" : `no price set for ${r.unpriced.join(", ")}`}
      </span>
    );
  return (
    <>
      {usd(r.costUsd)}
      {r.unpriced.length > 0 && (
        <span className="block text-xs text-muted-foreground">
          excludes {r.unpriced.join(", ")} (no price set)
        </span>
      )}
    </>
  );
}

export function CostPanel() {
  const [report, setReport] = useState<CostReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<(typeof COST_WINDOWS)[number]>(1);

  useEffect(() => {
    let cancelled = false;
    fetchCostReport().then(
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

  const rows = report?.windows[days] ?? [];
  const tokens = rows.reduce((n, r) => n + r.input + r.output, 0);
  const priced = rows.reduce((n, r) => n + (r.costUsd ?? 0), 0);
  const anyPriced = rows.some((r) => r.costUsd !== null);
  const pricesSet = report?.pricesSet ?? 0;

  const columns: readonly Column<CostRow>[] = [
    {
      id: "purpose",
      header: "Purpose",
      cell: (r) => <span className="font-mono">{r.purpose}</span>,
    },
    {
      id: "calls",
      header: "Calls",
      align: "right",
      className: "font-mono",
      cell: (r) => (
        <>
          {r.calls}
          {r.unmetered > 0 && (
            <span className="block text-xs text-muted-foreground">
              {r.unmetered} with tokens unknown
            </span>
          )}
        </>
      ),
    },
    {
      id: "tokens",
      header: "Tokens in / out",
      align: "right",
      className: "font-mono",
      cell: (r) => `${k(r.input)} / ${k(r.output)}`,
    },
    { id: "cost", header: "Cost", align: "right", cell: (r) => costCell(r, pricesSet) },
    {
      id: "outcome",
      header: "Bought",
      cell: (r) =>
        r.outcome ? (
          <>
            <span className="font-mono">{r.outcome.count}</span> {r.outcome.label}
          </>
        ) : (
          <span className="text-xs text-muted-foreground">no outcome counted</span>
        ),
    },
    {
      id: "yield",
      header: "Per 1k tokens",
      align: "right",
      className: "font-mono",
      cell: (r) => (r.per1kTokens === null ? "—" : r.per1kTokens.toFixed(2)),
    },
  ];

  return (
    <Panel
      title="Cost and yield"
      right={
        <div className="flex items-center gap-1.5">
          {COST_WINDOWS.map((d) => (
            <Btn
              key={d}
              size="sm"
              variant={days === d ? "primary" : "ghost"}
              onClick={() => setDays(d)}
            >
              {d === 1 ? "Today" : `${d} days`}
            </Btn>
          ))}
        </div>
      }
    >
      <p className="text-xs text-muted-foreground">
        Every completed call through the server proxy, counted by purpose, next to what that purpose
        produced, taken from records the system already keeps. It measures only: the numbers are for
        sizing the daily token ceilings, and for the model-route loop that will read the same usage
        to choose a cheaper model that verifies as often. Outcomes are not comparable across
        purposes, so there is no combined score. Calls whose provider reported no token count are
        counted as calls and kept out of the token totals. Failed calls are not counted.
      </p>
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      {report && (
        <>
          <CardGrid cols={3} className="mt-4">
            <Stat
              label="Ceiling input today"
              value={
                report.today ? `${k(report.today.input)} / ${k(report.today.ceiling.input)}` : "—"
              }
              hint="reader, controls, identity review and jury share it"
            />
            <Stat
              label={`Tokens, ${days === 1 ? "today" : `${days} days`}`}
              value={k(tokens)}
              hint="input plus output, all purposes"
            />
            <Stat
              label="Cost"
              value={anyPriced ? usd(priced) : "—"}
              hint={
                pricesSet === 0
                  ? "set AI_PRICES to see cost"
                  : "priced models only; see the rows for the rest"
              }
            />
          </CardGrid>
          <div className="mt-4">
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No AI calls recorded in this window.</p>
            ) : (
              <DataTable
                bare
                label="Cost and yield per purpose"
                columns={columns}
                rows={rows}
                rowKey={(r) => r.purpose}
              />
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {report.windows[days].some((r) => r.purpose === "unlabelled") && (
              <Tag tone="muted" mono>
                unlabelled: a caller states no purpose
              </Tag>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
