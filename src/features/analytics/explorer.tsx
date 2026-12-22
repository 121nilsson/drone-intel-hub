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

/** "+12%", "−7%", or "no change" when it rounds to nothing. */
const change = (n: number, old: number) => {
  const p = Math.round((Math.abs(n - old) / old) * 100);
  return p === 0 ? "no change" : `${n > old ? "+" : "−"}${p}%`;
};

type Series = ReturnType<typeof asSeries>;

/**
 * The matrix on a phone: one series against each of the others, as bars around zero. A grid of
 * twelve columns there is a keyhole; one row of it is what a reader compares anyway.
 */
function CorrelationBars({
  options,
  of,
  selected,
  onPair,
}: {
  options: Series;
  of: (a: Series[number][1], b: Series[number][1]) => ReturnType<typeof correlation>;
  selected: string;
  onPair: (a: string, b: string) => void;
}) {
  const [name, setName] = useState(selected);
  const row = options.find(([k]) => k === name) ?? options[0];
  if (!row) return null;
  return (
    <div className="space-y-2">
      <label className="block text-xs text-muted-foreground">
        Correlation of
        <Select className="mt-1 w-full" value={row[0]} onChange={(e) => setName(e.target.value)}>
          {options.map(([k]) => (
            <option key={k}>{k}</option>
          ))}
        </Select>
      </label>
      <ul
        aria-label={`Correlation of ${row[0]} with each series`}
        className="divide-y divide-border"
      >
        {options
          .filter(([k]) => k !== row[0])
          .map(([k, b]) => {
            const { r, pairs } = of(row[1], b);
            return (
              <li key={k}>
                <Btn
                  variant="quiet"
                  size="sm"
                  onClick={() => onPair(row[0], k)}
                  title={pairs.length + " pairs"}
                  className="grid min-h-11 w-full grid-cols-[7.5rem_minmax(0,1fr)_3rem] gap-2.5 px-0 text-sm font-normal text-foreground"
                >
                  <span className="min-w-0 break-words">{k}</span>
                  <span className="relative h-2 rounded-sm bg-secondary">
                    {r !== null && (
                      <span
                        className="absolute inset-y-0 rounded-sm"
                        style={{
                          background: `var(--chart-${r < 0 ? 2 : 1})`,
                          width: `${Math.abs(r) * 50}%`,
                          [r < 0 ? "right" : "left"]: "50%",
                        }}
                      />
                    )}
                    <span className="absolute -inset-y-0.5 left-1/2 border-l border-input" />
                  </span>
                  <span className="text-right font-mono text-xs tabular-nums">
                    {r?.toFixed(2) ?? "—"}
                  </span>
                </Btn>
              </li>
            );
          })}
      </ul>
    </div>
  );
}

export function Explorer({ activity, q }: { activity: Chart; q: Query }) {
  const options = asSeries(activity.points);
  const [x, setX] = useState("Reports"),
    [y, setY] = useState("AI sends"),
    [lag, setLag] = useState(0),
    [rank, setRank] = useState(false);
  const list = (name: string) => options.find(([k]) => k === name)?.[1] ?? [];
  const result = correlation(list(x), list(y), lag, rank);
  const [pick, set] = useState("");
  const pair = (a: string, b: string) => {
    setX(a);
    setY(b);
    set(a + " × " + b);
  };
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
                        {old > 0 && ` · ${change(n, old)}`}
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
      <div className="min-w-0 lg:col-span-2">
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
          <DataTable
            bare
            label="Correlation coefficients"
            cards={false}
            pinned
            tableFrom="xl"
            narrow={() => (
              <CorrelationBars
                options={options}
                of={(a, b) => correlation(a, b, lag, rank)}
                selected={x}
                onPair={pair}
              />
            )}
            rows={options}
            rowKey={(v) => v[0]}
            columns={[
              { id: "axis", header: "Series", className: "whitespace-nowrap", cell: (v) => v[0] },
              ...options.map(([l, b]) => ({
                id: l,
                header: l,
                cell: ([k, a]: (typeof options)[number]) => {
                  const { r, pairs } = correlation(a, b, lag, rank);
                  return (
                    <Btn
                      variant="quiet"
                      size="sm"
                      className="whitespace-nowrap font-mono"
                      onClick={() => pair(k, l)}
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
        </DisclosureRow>
      </div>
    </>
  );
}
