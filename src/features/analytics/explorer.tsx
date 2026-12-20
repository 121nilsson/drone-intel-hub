import { chart, day, sum, type Chart, type Query } from "@/entities/analytics/charts";
import { asSeries, correlation } from "@/entities/analytics/statistics";
import { ChartPanel } from "@/shared/ui/charts/chart-panel";
import { num } from "@/shared/ui/charts/plot-utils";
import { useReport } from "@/shared/ui/charts/use-report";
import { DataTable } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Input, Select } from "@/shared/ui/fields";
import { Btn, Panel } from "@/shared/ui/primitives";
import { useState } from "react";
import { asDate, inputClass } from "./ranges";

export function Explorer({ activity, q }: { activity: Chart; q: Query }) {
  const options = asSeries(activity.points);
  const [x, setX] = useState("Reports"),
    [y, setY] = useState("AI sends"),
    [lag, setLag] = useState(0),
    [rank, setRank] = useState(false);
  const list = (name: string) => options.find(([k]) => k === name)?.[1] ?? [];
  const result = correlation(list(x), list(y), lag, rank);
  const [pick, set] = useState("");
  const [recordsOpen, openRecords] = useState(false),
    [matrixOpen, openMatrix] = useState(false);
  const end = Math.floor(q.end / day) * day;
  const { data, error } = useReport({ ...q, end, start: end - 14 * day, resolution: "day" });
  const weekly = asSeries(data?.charts[0]?.points ?? []);
  const boundary = asDate(q.end - 7 * day);
  const measures = [
    "Reports",
    "Duplicates",
    "AI sends",
    "AI successes",
    "Jobs",
    "Failed jobs",
    "Ledger entries",
  ];
  return (
    <>
      <Panel
        title="Last 7 days"
        right={
          <span className="text-xs text-muted-foreground">
            Complete UTC days, against the 7 days before
          </span>
        }
        className="lg:col-span-2"
      >
        {error && <p role="alert">{error}</p>}
        {data?.notices.map((n) => (
          <p className="text-xs text-warning" key={n}>
            {n}
          </p>
        ))}
        {data && !weekly.length && <p>No complete days recorded.</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {weekly
            .filter(([k]) => measures.includes(k))
            .map(([k, a]) => {
              const today = asDate(q.end),
                recent = a.filter((p) => p.label >= boundary && p.label < today),
                before = a.filter((p) => p.label < boundary);
              const n = sum(recent.map((p) => p.value)),
                old = sum(before.map((p) => p.value));
              return (
                <div key={k} className="border-l border-border pl-3">
                  <p className="text-xs text-muted-foreground">{k}</p>
                  <p className="font-mono text-xl tabular-nums">{num(n)}</p>
                  <p className="text-xs text-muted-foreground">
                    {before.length ? (
                      <>
                        week before {num(old)}
                        {old > 0 && (
                          <span className={n >= old ? "text-foreground" : undefined}>
                            {" "}
                            · {n >= old ? "+" : "−"}
                            {Math.round((Math.abs(n - old) / old) * 100)}%
                          </span>
                        )}
                      </>
                    ) : (
                      "no observations the week before"
                    )}
                  </p>
                </div>
              );
            })}
        </div>
        <DisclosureRow
          as="div"
          size="sm"
          className="mt-4"
          title="Records and milestones"
          meta="selected range"
          open={recordsOpen}
          onToggle={() => openRecords((o) => !o)}
        >
          <div className="text-xs">
            {options
              .filter(([k]) => measures.includes(k))
              .map(([k, a]) => {
                const peak = a.reduce((p, v) => (v.value > p.value ? v : p));
                let total = 0;
                const marks = a.flatMap((p) => {
                  const prev = total;
                  total += p.value;
                  return [10, 100, 1000, 10000, 100000, 1000000]
                    .filter((n) => prev < n && total >= n)
                    .map((n) => num(n) + " on " + p.label);
                });
                return (
                  <p key={k} className="mt-2 first:mt-0">
                    {k} · peak {num(peak.value)} on {peak.label} · {marks.join(" / ")}
                  </p>
                );
              })}
          </div>
        </DisclosureRow>
      </Panel>
      <div className="lg:col-span-2">
        <ChartPanel
          controls={
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[x, y].map((v, i) => (
                <Select
                  aria-label={i ? "Y series" : "X series"}
                  key={i}
                  className={inputClass}
                  value={v}
                  onChange={(e) => (i ? setY : setX)(e.target.value)}
                >
                  {!list(v).length && <option>{v}</option>}
                  {options.map(([k]) => (
                    <option key={k}>{k}</option>
                  ))}
                </Select>
              ))}
              <Select
                className={inputClass}
                aria-label="Correlation"
                value={rank ? "Spearman" : "Pearson"}
                onChange={(e) => setRank(e.target.value === "Spearman")}
              >
                <option>Pearson</option>
                <option>Spearman</option>
              </Select>
              <label className="inline-flex items-center gap-2 whitespace-nowrap text-muted-foreground">
                Lag in days
                <Input
                  className={inputClass}
                  type="number"
                  value={lag}
                  min={-30}
                  max={30}
                  onChange={(e) => setLag(Math.max(-30, Math.min(30, Number(e.target.value))))}
                />
              </label>
            </div>
          }
          chart={chart(
            -1,
            "Correlation explorer · " +
              (result.r === null ? "too little variation" : `r = ${result.r.toFixed(3)}`),
            "scatter",
            y,
            "X " +
              x +
              " · Y " +
              y +
              " · " +
              result.pairs.length +
              " aligned observations · missing periods excluded · association does not establish a cause",
            result.pairs,
          )}
        />
        <DisclosureRow
          as="div"
          size="sm"
          className="mt-3"
          title="Correlation matrix"
          meta={pick || undefined}
          open={matrixOpen}
          onToggle={() => openMatrix((o) => !o)}
        >
          <div className="overflow-auto">
            <DataTable
              label="Correlation coefficients"
              cards={false}
              rows={options}
              rowKey={(v) => v[0]}
              columns={[
                { id: "axis", header: "Series", cell: (v) => v[0] },
                ...options.map(([l, b]) => ({
                  id: l,
                  header: l,
                  cell: ([k, a]: (typeof options)[number]) => {
                    const { r, pairs } = correlation(a, b, lag, rank);
                    return (
                      <Btn
                        variant="quiet"
                        size="sm"
                        onClick={() => {
                          setX(k);
                          setY(l);
                          set(k + " × " + l);
                        }}
                        title={pairs.length + " pairs"}
                        style={{
                          background:
                            r === null
                              ? "transparent"
                              : "color-mix(in srgb,var(--chart-" +
                                (r < 0 ? 2 : 1) +
                                ") " +
                                Math.abs(r) * 50 +
                                "%,transparent)",
                        }}
                      >
                        {r?.toFixed(2) ?? "—"}
                      </Btn>
                    );
                  },
                })),
              ]}
            />
          </div>
        </DisclosureRow>
      </div>
    </>
  );
}
