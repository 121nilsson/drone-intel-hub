import { useEffect, useState } from "react";
import {
  COST_WINDOWS,
  type CostCeiling,
  type CostDayRow,
  type CostModelRow,
  type CostReport,
  type CostRow,
} from "@/shared/contracts/cost-report";
import { fetchCostReport } from "@/shared/infra/autonomy/cost-report.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Btn, CardGrid, Panel, Tag, Eyebrow } from "@/shared/ui/primitives";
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

/** Thousands with one decimal below 10k, so a small day is not shown as 0. */
const thousands = (n: number) =>
  n === 0 ? "0" : n < 50 ? "<0.1" : n < 10_000 ? (n / 1000).toFixed(1) : `${Math.round(n / 1000)}`;

const pct = (used: number, ceiling: number) =>
  ceiling > 0 ? `${Math.round((used / ceiling) * 100)}%` : "—";

const shortDay = (d: string) => d.slice(5);

const mono = "font-mono text-xs";
const modelColumns: readonly Column<CostModelRow>[] = [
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
  { id: "in", header: "In", align: "right", className: mono, cell: (m) => k(m.input) },
  { id: "out", header: "Out", align: "right", className: mono, cell: (m) => k(m.output) },
  {
    id: "cost",
    header: "Cost",
    align: "right",
    className: mono,
    cell: (m) =>
      m.costUsd === null ? <span className="text-muted-foreground">no price</span> : usd(m.costUsd),
  },
];

/** The model split of one purpose, opened from its row. */
function ModelSplit({ row }: { row: CostRow }) {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      as="div"
      size="sm"
      className="mt-1"
      title={row.models.length === 1 ? "Model" : "Models"}
      count={row.models.length}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <DataTable
        bare
        cards={false}
        label={`Models used for ${row.purpose}`}
        columns={modelColumns}
        rows={row.models}
        rowKey={(m) => `${m.provider}:${m.model}`}
      />
    </DisclosureRow>
  );
}

function CeilingUse({ c }: { c: CostCeiling }) {
  if (c.unavailable)
    return <span className="text-xs text-destructive">unavailable: {c.unavailable}</span>;
  if (c.searches)
    return (
      <span className="font-mono">
        {c.searches.used} / {c.searches.ceiling} searches (
        {pct(c.searches.used, c.searches.ceiling)})
      </span>
    );
  if (c.tokens) {
    const { used, ceiling } = c.tokens;
    return (
      <span className="font-mono">
        in {k(used.input)} / {k(ceiling.input)} ({pct(used.input, ceiling.input)})
        <span className="block">
          out {k(used.output)} / {k(ceiling.output)} ({pct(used.output, ceiling.output)})
        </span>
      </span>
    );
  }
  return <span>—</span>;
}

function Ceilings({ ceilings }: { ceilings: CostCeiling[] }) {
  return (
    <div className="mt-4">
      <Eyebrow as="h3" className="mb-1">
        Daily ceilings
      </Eyebrow>
      <ul className="divide-y divide-border text-sm">
        {ceilings.map((c) => (
          <li key={c.id} className="grid gap-x-4 gap-y-1 py-2 md:grid-cols-[14rem_1fr_1fr]">
            <span className="font-medium">{c.name}</span>
            <CeilingUse c={c} />
            <span className="text-xs text-muted-foreground">
              Stops: {c.stops} <span className="block">Counted: {c.counted}.</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted-foreground">
        Extraction, requoting, adjudication, contradiction checks, translation, briefing and
        procurement have no daily ceiling: they run until a provider refuses them.
      </p>
    </div>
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
            {tokens === 0 && c.unmetered > 0 ? "?" : thousands(tokens)}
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
      cell: (r) => thousands(sum(r)),
    },
  ];

  return (
    <div className="mt-6">
      <div className="mb-1 flex items-center justify-between gap-2">
        <Eyebrow as="h3">Tokens per day, thousands (input plus output, UTC days)</Eyebrow>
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
      cell: (r) => (
        <>
          <span className="font-mono">{r.purpose}</span>
          <ModelSplit row={r} />
        </>
      ),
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
          <Ceilings ceilings={report.ceilings} />
          <DailyTable report={report} />
          <CardGrid cols={2} className="mt-6">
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
