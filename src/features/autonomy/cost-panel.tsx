import { useState } from "react";
import {
  COST_WINDOWS,
  type CostDayRow,
  type CostModelRow,
  type CostReport,
  type CostRow,
} from "@/shared/contracts/cost-report";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { shortCount } from "@/shared/ui/format";
import { Btn, Panel, Segmented, Tag } from "@/shared/ui/primitives";
import { Explain } from "@/shared/ui/explain";
import { Figures, Stat } from "@/shared/ui/stat";
import { useCostReport } from "./use-operations-status";

/**
 * What each AI loop spent and what it bought. It measures: the owner sizes the daily ceilings from
 * it, and the model-route loop reads the same usage to pick a cheaper model that verifies as often.
 * Rows are sorted by outcomes per 1,000 tokens; a purpose with no countable product says so.
 */

const usd = (n: number) => `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}`;

/** Dollars for the priced models of a purpose; which models lack a price is said once, under it. */
function costCell(r: CostRow) {
  if (r.costUsd === null) return <span className="text-muted-foreground">no price</span>;
  return (
    <>
      {usd(r.costUsd)}
      {r.unpriced.length > 0 && (
        <span className="block text-xs text-muted-foreground">priced models only</span>
      )}
    </>
  );
}

const shortDay = (d: string) => d.slice(5);

const mono = "font-mono text-xs";
const modelColumns = (priced: boolean): readonly Column<CostModelRow>[] => [
  {
    id: "model",
    header: "Provider / model",
    className: mono,
    cell: (m) => `${m.provider} / ${m.model}`,
  },
  {
    id: "calls",
    header: "Calls",
    align: "right",
    className: mono,
    cell: (m) => (
      <>
        {m.calls}
        {m.unmetered > 0 && <span className="block">{m.unmetered} tokens unknown</span>}
      </>
    ),
  },
  { id: "in", header: "In", align: "right", className: mono, cell: (m) => shortCount(m.input) },
  { id: "out", header: "Out", align: "right", className: mono, cell: (m) => shortCount(m.output) },
  ...(priced
    ? [
        {
          id: "cost",
          header: "Cost",
          align: "right" as const,
          className: mono,
          cell: (m: CostModelRow) =>
            m.costUsd === null ? (
              <span className="text-muted-foreground">no price</span>
            ) : (
              usd(m.costUsd)
            ),
        },
      ]
    : []),
];

/** The model split of one purpose, opened under its row so it has the table's whole width. */
function ModelSplit({
  row,
  priced,
  open,
  onToggle,
}: {
  row: CostRow;
  priced: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <DisclosureRow
      as="div"
      size="sm"
      title={row.models.length === 1 ? "Model" : "Models"}
      count={row.models.length}
      open={open}
      onToggle={onToggle}
    >
      <DataTable
        bare
        tableFrom="xl"
        label={`Models used for ${row.purpose}`}
        columns={modelColumns(priced)}
        rows={row.models}
        rowKey={(m) => `${m.provider}:${m.model}`}
      />
    </DisclosureRow>
  );
}

function DailyFold({ report }: { report: CostReport }) {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      as="div"
      className="mt-4"
      title="Tokens per day and purpose"
      meta={`last ${report.days.length} days`}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <DailyTable report={report} />
    </DisclosureRow>
  );
}

interface DayRow {
  key: string;
  label: string;
  cell: (day: string) => CostDayRow | undefined;
  total: boolean;
}

/** Tokens per day and purpose. A dash is a day without calls; "?" is calls with no token count. */
function DailyTable({ report }: { report: CostReport }) {
  const [wide, setWide] = useState(false);
  const days = wide ? report.days : report.days.slice(-7);
  const cells = new Map(report.daily.map((d) => [`${d.day}|${d.purpose}`, d]));
  const purposes = [...new Set(report.daily.map((d) => d.purpose))].sort();
  const today = report.days[report.days.length - 1];
  const rows: DayRow[] = [
    ...purposes.map((p) => ({
      key: p,
      label: p,
      cell: (d: string) => cells.get(`${d}|${p}`),
      total: false,
    })),
    {
      key: "__total",
      label: "Total",
      cell: (d: string) => {
        const of = report.daily.filter((c) => c.day === d);
        return of.length
          ? {
              day: d,
              purpose: "",
              calls: 0,
              unmetered: 0,
              input: of.reduce((n, c) => n + c.input, 0),
              output: of.reduce((n, c) => n + c.output, 0),
              costUsd: null,
            }
          : undefined;
      },
      total: true,
    },
  ];
  const sum = (r: DayRow) =>
    days.reduce((n, d) => {
      const c = r.cell(d);
      return n + (c ? c.input + c.output : 0);
    }, 0);
  const num = "font-mono text-xs tabular-nums";
  const columns: readonly Column<DayRow>[] = [
    {
      id: "purpose",
      header: "Purpose",
      className: "font-mono text-xs",
      cell: (r) => (r.total ? <strong>{r.label}</strong> : r.label),
    },
    ...days.map((d): Column<DayRow> => ({
      id: d,
      header: (
        <>
          {shortDay(d)}
          {d === today && <span className="block text-primary">today</span>}
        </>
      ),
      align: "right",
      className: num,
      cell: (r) => {
        const c = r.cell(d);
        if (!c) return <span className="text-muted-foreground">—</span>;
        const tokens = c.input + c.output;
        return (
          <span
            title={`${c.calls} calls, ${c.input} in, ${c.output} out${
              c.costUsd !== null ? `, ${usd(c.costUsd)}` : ""
            }`}
          >
            {tokens === 0 && c.unmetered > 0 ? "?" : shortCount(tokens)}
            {c.unmetered > 0 && (
              <span className="block text-muted-foreground">{c.unmetered} unknown</span>
            )}
          </span>
        );
      },
    })),
    {
      id: "total",
      header: "Total",
      align: "right",
      className: `${num} font-semibold`,
      cell: (r) => shortCount(sum(r)),
    },
  ];

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Tokens, input plus output, UTC days</span>
        <Btn size="sm" variant="ghost" onClick={() => setWide((w) => !w)}>
          {wide ? "7 days" : "14 days"}
        </Btn>
      </div>
      {purposes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No AI calls in the last 14 days.</p>
      ) : (
        <DataTable
          bare
          cards={false}
          pinned
          minWidth="40rem"
          label="Tokens per day and purpose"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.key}
        />
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        A dash means no calls that day. "unknown" counts calls whose provider reported no tokens; a
        "?" is a day where every call was like that. Totals leave those calls out.
      </p>
    </div>
  );
}

export function CostPanel({ id }: { id?: string }) {
  const { data: report, error } = useCostReport();
  const [days, setDays] = useState<(typeof COST_WINDOWS)[number]>(1);
  // Kept here, not in the row: a row is drawn anew when the table turns into cards.
  const [splits, setSplits] = useState<string[]>([]);

  const rows = report?.windows[days] ?? [];
  const tokens = rows.reduce((n, r) => n + r.input + r.output, 0);
  const priced = rows.reduce((n, r) => n + (r.costUsd ?? 0), 0);
  const anyPriced = rows.some((r) => r.costUsd !== null);
  const pricesSet = report?.pricesSet ?? 0;
  // One sentence says what has no price; repeated on every row it hid the figures.
  const unpriced = [...new Set(rows.flatMap((r) => r.unpriced))].sort();
  const span = days === 1 ? "today" : `${days} days`;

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
      className: "font-mono whitespace-nowrap",
      cell: (r) => `${shortCount(r.input)} / ${shortCount(r.output)}`,
    },
    ...(pricesSet
      ? [{ id: "cost", header: "Cost", align: "right" as const, cell: (r: CostRow) => costCell(r) }]
      : []),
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
      id={id}
      title="Tokens and cost"
      right={
        <Segmented
          label="Window"
          value={String(days)}
          options={COST_WINDOWS.map((d) => ({
            value: String(d),
            label: d === 1 ? "Today" : `${d} days`,
          }))}
          onChange={(v) => setDays(Number(v) as (typeof COST_WINDOWS)[number])}
        />
      }
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!report && !error && <p className="text-sm text-muted-foreground">Loading the calls…</p>}
      {report?.today === null && (
        <p className="text-sm text-muted-foreground">
          No database is configured, so no call is recorded and nothing can be counted.
        </p>
      )}
      {report && report.today !== null && (
        <>
          <Figures cols={2} className="-mt-(--panel-pad) border-t-0">
            <Stat
              flat
              label={`Tokens, ${span}`}
              value={shortCount(tokens)}
              hint="input plus output, all purposes"
            />
            <Stat
              flat
              label={`Cost, ${span}`}
              value={anyPriced ? usd(priced) : "not known"}
              hint={
                pricesSet === 0
                  ? "no model has a price set (AI_PRICES), so only tokens are shown"
                  : unpriced.length
                    ? `without ${unpriced.join(", ")}, which have no price set`
                    : "every model used has a price"
              }
            />
          </Figures>
          <div className="mt-4">
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No AI calls recorded in this window.</p>
            ) : (
              <DataTable
                bare
                cardLayout="grid"
                tableFrom="3xl"
                label="Cost and yield per purpose"
                columns={columns}
                rows={rows}
                rowKey={(r) => r.purpose}
                below={(r) => (
                  <ModelSplit
                    row={r}
                    priced={pricesSet > 0}
                    open={splits.includes(r.purpose)}
                    onToggle={() =>
                      setSplits((o) =>
                        o.includes(r.purpose)
                          ? o.filter((p) => p !== r.purpose)
                          : [...o, r.purpose],
                      )
                    }
                  />
                )}
              />
            )}
          </div>
          {report.windows[days].some((r) => r.purpose === "unlabelled") && (
            <div className="mt-2">
              <Tag tone="muted" mono>
                unlabelled: a caller states no purpose
              </Tag>
            </div>
          )}
          <DailyFold report={report} />
        </>
      )}
      <div className="mt-3">
        <Explain>
          <p>
            Every completed call through the server proxy, counted by purpose, next to what that
            purpose produced, taken from records the system already keeps. It measures only: the
            numbers are for sizing the loops&apos; output shares, and for the model-route loop that
            reads the same usage to choose a cheaper model that verifies as often.
          </p>
          <p>
            Outcomes are not comparable across purposes, so there is no combined score. Calls whose
            provider reported no token count are counted as calls and kept out of the token totals.
            Failed calls are not counted.
          </p>
        </Explain>
      </div>
    </Panel>
  );
}
