import { readerSpend } from "@/entities/ops/ai-metering";
import { Select } from "@/shared/ui/fields";
import { useEffect, useState } from "react";
import type { AttemptReport, AttemptWindow, AttemptSummary } from "@/shared/contracts/ai-attempts";
import { useServices } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Btn, Panel, Segmented } from "@/shared/ui/primitives";

/** Rows shown before the reader asks for the rest: the busiest pairs. */
const FIRST_ROWS = 12;

const filters = {
  provider: "Provider",
  model: "Sent model",
  purpose: "Purpose",
  tier: "Tier",
  band: "Input size",
  kind: "Attempt",
};
const fields = Object.keys(filters) as (keyof typeof filters)[];
const periods: Record<AttemptWindow, string> = {
  today: "Today",
  week: "Current week",
  "30d": "30 days",
};
const time = (n: number | null) =>
  n === null ? "—" : n < 1000 ? Math.round(n) + " ms" : (n / 1000).toFixed(1) + " s";
const tokens = (n: number | null) =>
  n === null ? "?" : n.toLocaleString("en", { maximumFractionDigits: 4 });
function share(n: number | null, limit?: number | null) {
  return n === null || !limit
    ? "—"
    : ((n / limit) * 100).toLocaleString("en", { maximumSignificantDigits: 3 }) + "%";
}

function AttemptTable({ report }: { report: AttemptReport }) {
  const [selected, setSelected] = useState<Partial<Record<keyof typeof filters, string>>>({});
  const [all, setAll] = useState(false);
  const rows = report.rows
    .filter((row) =>
      fields.every(
        (field) => !selected[field] || (row[field] || "unspecified") === selected[field],
      ),
    )
    .sort((a, b) => b.sent - a.sent);
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const readers = readerSpend(rows);
  const columns: Column<AttemptSummary>[] = [
    {
      id: "pair",
      header: "Provider / sent model",
      className: "min-w-48",
      cell: (r) => (
        <div className="font-mono text-xs [overflow-wrap:anywhere]">
          {r.provider} / {r.model}
          <div className="text-muted-foreground">
            {r.callerFunded ? "Caller key" : r.account}
            {r.mismatches > 0 && " · " + r.mismatches + " different reply IDs"}
          </div>
        </div>
      ),
    },
    {
      id: "purpose",
      header: "Purpose",
      cell: (r) => (
        <>
          {r.purpose}
          <div className="text-muted-foreground">
            {[r.tier, r.kind, r.band].filter(Boolean).join(" · ")}
          </div>
        </>
      ),
    },
    {
      id: "sent",
      header: "OK / sent",
      cell: (r) => (
        <>
          {r.successes} / {r.sent}
          <div>{r.timeouts} timeouts</div>
        </>
      ),
    },
    {
      id: "mean",
      header: "Mean",
      align: "right",
      className: "whitespace-nowrap font-mono text-xs",
      cell: (r) => time(r.mean),
    },
    {
      id: "p50",
      header: "P50",
      align: "right",
      className: "whitespace-nowrap font-mono text-xs",
      cell: (r) => time(r.p50),
    },
    {
      id: "p95",
      header: "P95",
      align: "right",
      className: "whitespace-nowrap font-mono text-xs",
      cell: (r) => time(r.p95),
    },
    {
      id: "raw",
      header: "Raw in / out",
      cell: (r) => (
        <>
          {tokens(r.input)} / {tokens(r.output)}
          {r.unknown > 0 && <div>{r.unknown} incomplete</div>}
        </>
      ),
    },
    {
      id: "weighted",
      header: "Weighted in / out",
      cell: (r) =>
        r.callerFunded ? "External" : tokens(r.weightedInput) + " / " + tokens(r.weightedOutput),
    },
    {
      id: "share",
      header: "Weekly % in / out",
      cell: (r) => {
        const plan = report.accounts.find((a) => a.account === r.account);
        return r.callerFunded
          ? "—"
          : share(r.weightedInput, plan?.input) + " / " + share(r.weightedOutput, plan?.output);
      },
    },
  ];
  if (!report.available) return <p>Attempt history requires PostgreSQL.</p>;
  if (!report.rows.length) return <p>No attempts recorded in this period.</p>;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
        {fields.map((field) => (
          <label key={field} className="min-w-0 text-xs text-muted-foreground">
            {filters[field]}
            <Select
              size="sm"
              className="mt-1 w-full"
              value={selected[field] ?? ""}
              onChange={(e) => setSelected({ ...selected, [field]: e.target.value })}
            >
              <option value="">All</option>
              {[...new Set(report.rows.map((r) => r[field] || "unspecified"))].sort().map((v) => (
                <option key={v}>{v}</option>
              ))}
            </Select>
          </label>
        ))}
      </div>
      {readers.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Verification spend</h3>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {readers.map((r) => {
              const plan = report.accounts.find((a) => a.account === r.account);
              return (
                <div key={r.account + "|" + r.purpose} className="inset-panel p-3 text-xs">
                  <div className="font-mono text-accent">
                    {r.account} · {r.purpose}
                  </div>
                  <div className="mt-1">
                    Input {tokens(r.weightedInput)} · {share(r.weightedInput, plan?.input)}
                  </div>
                  <div>
                    Output {tokens(r.weightedOutput)} · {share(r.weightedOutput, plan?.output)}
                  </div>
                  <div className="mt-1 text-muted-foreground">
                    {r.sent} attempts · {r.unknown} incomplete
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {rows.length ? (
        <>
          <DataTable
            bare
            cardLayout="grid"
            tableFrom="6xl"
            label="Provider attempts"
            rows={shown}
            columns={columns}
            rowKey={(r) => JSON.stringify([r.account, r.callerFunded, ...fields.map((f) => r[f])])}
          />
          {rows.length > FIRST_ROWS && (
            <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
              {all ? `All ${rows.length} rows` : `The ${FIRST_ROWS} busiest of ${rows.length} rows`}
              <Btn size="sm" variant="ghost" onClick={() => setAll((a) => !a)}>
                {all ? `Show the ${FIRST_ROWS} busiest` : "Show all"}
              </Btn>
            </div>
          )}
        </>
      ) : (
        <p>No attempts match these filters.</p>
      )}
    </>
  );
}

export function AttemptPanel({ id }: { id?: string }) {
  const { attemptReport } = useServices();
  const [period, setPeriod] = useState<AttemptWindow>("today");
  const [report, setReport] = useState<AttemptReport>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setReport(undefined);
    void attemptReport(period).then(
      (next) => {
        if (active) setReport(next);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [attemptReport, period]);
  return (
    <Panel
      id={id}
      title="Model performance"
      right={
        <Segmented
          label="Period"
          value={period}
          options={(Object.keys(periods) as AttemptWindow[]).map((k) => ({
            value: k,
            label: periods[k],
          }))}
          onChange={setPeriod}
        />
      }
    >
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Successful attempts from send to full reply, excluding queue time. Input bands estimate
          text size at four characters per token. Usage includes all measured attempts. Weekly
          percentages compare this period’s usage with the configured weekly quota. Today uses UTC.
          Pacing is per server process.
        </p>
        {report ? (
          <AttemptTable report={report} />
        ) : (
          <p>{failed ? "Could not load attempt history." : "Loading attempts…"}</p>
        )}
      </div>
    </Panel>
  );
}
