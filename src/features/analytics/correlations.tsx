import { chart, type Query } from "@/entities/analytics/charts";
import { asSeries, correlation } from "@/entities/analytics/statistics";
import { ChartPanel } from "@/shared/ui/charts/chart-panel";
import { useReport } from "@/shared/ui/charts/use-report";
import { DataTable } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Input, Select } from "@/shared/ui/fields";
import { Btn, Loading } from "@/shared/ui/primitives";
import { useState } from "react";
import { inputClass } from "./ranges";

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

/** Any two of the overview's series against each other. Reads the overview's report for the range. */
export function Correlations({ q }: { q: Query }) {
  const { data, error } = useReport({ ...q, section: 0, filter: "", metric: "" });
  const options = asSeries(data?.charts.find((c) => c.id === 0)?.points ?? []);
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
  const [matrixOpen, openMatrix] = useState(false);
  if (error)
    return (
      <p role="alert" className="text-sm text-warning">
        {error}
      </p>
    );
  if (!data) return <Loading label="Reading observations…" />;
  return (
    <section aria-label="Correlations" className="min-w-0">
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
    </section>
  );
}
