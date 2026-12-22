import { useState } from "react";
import {
  COST_WINDOWS,
  type CostCeiling,
  type CostDayRow,
  type CostModelRow,
  type CostReport,
  type CostRow,
} from "@/shared/contracts/cost-report";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Btn, Panel, Segmented, Tag } from "@/shared/ui/primitives";
import { cn } from "@/lib/utils";
import { Explain } from "./explain";
import { Figures, Stat } from "./stat";
import { useCostReport } from "./use-operations-status";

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

/** The model split of one purpose, opened under its row so it has the table's whole width. */
function ModelSplit({
  row,
  open,
  onToggle,
}: {
  row: CostRow;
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
        columns={modelColumns}
        rows={row.models}
        rowKey={(m) => `${m.provider}:${m.model}`}
      />
    </DisclosureRow>
  );
}

/** Use against a ceiling: the numbers, and a bar that turns amber near it and red at it. */
function Use({ used, ceiling, unit }: { used: number; ceiling: number; unit?: string }) {
  if (ceiling <= 0)
    return <span className="text-xs text-muted-foreground">{used} used; ceiling off (0)</span>;
  const share = used / ceiling;
  return (
    <div className="min-w-0">
      <span className="font-mono text-xs tabular-nums">
        {k(used)} of {k(ceiling)}
        {unit && ` ${unit}`} <span className="text-muted-foreground">({pct(used, ceiling)})</span>
      </span>
      <span className="mt-1 block h-1 w-full max-w-40 rounded-full bg-muted">
        <span
          className={cn(
            "block h-full rounded-full",
            share >= 1 ? "bg-destructive" : share >= 0.8 ? "bg-warning" : "bg-primary",
          )}
          style={{ width: `${Math.min(100, share * 100)}%` }}
        />
      </span>
    </div>
  );
}

const ceilingColumns: readonly Column<CostCeiling>[] = [
  { id: "name", header: "Ceiling", cell: (c) => <span className="font-medium">{c.name}</span> },
  {
    id: "in",
    header: "Input today, or searches in 24 h",
    cell: (c) =>
      c.unavailable ? (
        <span className="text-xs text-destructive">unavailable: {c.unavailable}</span>
      ) : c.searches ? (
        <Use used={c.searches.used} ceiling={c.searches.ceiling} unit="searches" />
      ) : c.tokens ? (
        <Use used={c.tokens.used.input} ceiling={c.tokens.ceiling.input} />
      ) : (
        "—"
      ),
  },
  {
    id: "out",
    header: "Output today",
    cell: (c) =>
      c.tokens && !c.unavailable ? (
        <Use used={c.tokens.used.output} ceiling={c.tokens.ceiling.output} />
      ) : (
        <span className="text-muted-foreground">—</span>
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

/**
 * The highest use of any ceiling today, as a share, with its name. A ceiling set to 0 is off and
 * has no share; one that could not be read is counted apart, so the figure never names a lower
 * ceiling as the nearest without saying some were not read.
 */
function nearest(ceilings: CostCeiling[]): {
  best: { name: string; share: number } | null;
  unread: number;
} {
  let best: { name: string; share: number } | null = null;
  let unread = 0;
  const pairs = (c: CostCeiling): [number, number][] =>
    c.searches
      ? [[c.searches.used, c.searches.ceiling]]
      : c.tokens
        ? [
            [c.tokens.used.input, c.tokens.ceiling.input],
            [c.tokens.used.output, c.tokens.ceiling.output],
          ]
        : [];
  for (const c of ceilings) {
    if (c.unavailable) {
      unread++;
      continue;
    }
    for (const [used, ceiling] of pairs(c)) {
      if (ceiling <= 0) continue;
      const share = used / ceiling;
      if (!best || share > best.share) best = { name: c.name, share };
    }
  }
  return { best, unread };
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
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          Thousands of tokens, input plus output, UTC days
        </span>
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
  const near = report ? nearest(report.ceilings) : null;
  const unreadNote = near?.unread ? `; ${near.unread} could not be read` : "";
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
      {report && (
        <>
          <Figures cols={3} className="-mt-(--panel-pad) border-t-0">
            <Stat
              flat
              label={`Tokens, ${span}`}
              value={k(tokens)}
              hint="input plus output, all purposes"
            />
            <Stat
              flat
              label={`Cost, ${span}`}
              value={anyPriced ? usd(priced) : "—"}
              hint={
                pricesSet === 0
                  ? "set AI_PRICES to see cost"
                  : "priced models only; see the rows for the rest"
              }
            />
            <Stat
              flat
              label="Nearest daily ceiling"
              value={near?.best ? `${Math.round(near.best.share * 100)}%` : "—"}
              hint={
                near?.best
                  ? `${near.best.name}, used today${unreadNote}`
                  : near?.unread
                    ? `${near.unread} ceilings could not be read`
                    : "no ceiling is set"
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
          <h3 className="mt-6 mb-1 text-sm font-medium">Daily ceilings</h3>
          <DataTable
            bare
            tableFrom="4xl"
            cardLayout="stacked"
            label="Daily ceilings"
            columns={ceilingColumns}
            rows={report.ceilings}
            rowKey={(c) => c.id}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            Extraction, requoting, adjudication, contradiction checks, translation, briefing and
            procurement have no daily ceiling: they run until a provider refuses them.
          </p>
          <DailyFold report={report} />
        </>
      )}
      <div className="mt-3">
        <Explain>
          <p>
            Every completed call through the server proxy, counted by purpose, next to what that
            purpose produced, taken from records the system already keeps. It measures only: the
            numbers are for sizing the daily token ceilings, and for the model-route loop that reads
            the same usage to choose a cheaper model that verifies as often.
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
