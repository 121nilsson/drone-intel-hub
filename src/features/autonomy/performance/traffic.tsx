import { useState } from "react";
import {
  BarChart,
  Bar,
  CartesianGrid,
  Cell,
  PieChart,
  Pie,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { PerformanceReport, TrafficRow } from "@/shared/contracts/ai-performance";
import { Panel, Segmented } from "@/shared/ui/primitives";
import { Select } from "@/shared/ui/fields";
import { FAILURE, failureCounts } from "./failures";
import { breakDown, label, type Flow, type Unit } from "./traffic-data";
import { pctPrecise } from "@/shared/ui/format";
import { axis, color, compact, duration, drawnOrder, exact, tip } from "./format";

/** How long the models that answered took. One without a single reply has no time to show. */
function ModelLatency({ models }: { models: TrafficRow[] }) {
  const rows = models
    .filter((r) => r.p50 !== null && r.p95 !== null)
    .sort((a, b) => b.p95! - a.p95!);
  const silent = models.length - rows.length;
  const max = Math.max(1, ...rows.map((r) => r.p95!));
  return (
    <Panel
      title="Model latency"
      right={
        <div className="flex gap-3 font-mono text-xs">
          <span className="text-chart-1">P50</span>
          <span className="text-chart-3">P95</span>
        </div>
      }
    >
      <div className="max-h-96 space-y-4 overflow-auto pr-1">
        {rows.map((r) => (
          <div key={label(r)}>
            <div className="mb-1.5 flex flex-wrap justify-between gap-1 text-xs">
              <span className="break-all font-mono">{label(r)}</span>
              <span className="text-muted-foreground">{exact(r.successes)} replies</span>
            </div>
            {[r.p50!, r.p95!].map((n, i) => (
              <div key={i} className="flex items-center gap-2" title={exact(n) + " ms"}>
                <div className="h-2 flex-1 bg-muted">
                  <div
                    className="h-full"
                    style={{ width: (n * 100) / max + "%", background: color(i * 2) }}
                  />
                </div>
                <span className="w-20 text-right font-mono text-xs">{duration(n)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        Usable replies only, without the time spent waiting to be sent.
        {silent > 0 &&
          ` ${silent} ${silent === 1 ? "model" : "models"} gave no usable reply in this window and ${silent === 1 ? "is" : "are"} left out.`}
      </p>
    </Panel>
  );
}

/** Why the attempts that gave nothing did so, most common first, from the stored outcomes. */
function Failures({ models, sent }: { models: TrafficRow[]; sent: number }) {
  const counts = failureCounts(models);
  const all = counts.reduce((n, f) => n + f.n, 0);
  return (
    <Panel
      title="Why attempts were not usable"
      right={
        <span className="text-xs text-muted-foreground">
          {exact(all)} of {exact(sent)}, {pctPrecise(all / sent)}
        </span>
      }
    >
      {counts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every attempt gave a usable reply.</p>
      ) : (
        <ul className="space-y-4">
          {counts.map(({ failure, n, most }) => (
            <li key={failure} className="text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">{FAILURE[failure].label}</span>
                <span className="font-mono text-xs">
                  {exact(n)} · {pctPrecise(n / sent)} of attempts
                </span>
              </div>
              <div className="my-1 h-2 bg-muted">
                <div
                  className="h-full bg-chart-1"
                  style={{ width: (n * 100) / counts[0]!.n + "%" }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {FAILURE[failure].what}. Most on{" "}
                <span className="break-all font-mono">{most.name}</span> ({exact(most.n)}).
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted-foreground">
        A failed attempt is retried or goes to the next provider, so this is not the share of posts
        that went unread.
      </p>
    </Panel>
  );
}

export function Traffic({ report }: { report: PerformanceReport }) {
  const [provider, setProvider] = useState("");
  const [unit, setUnit] = useState<Unit>("raw");
  const [flow, setFlow] = useState<Flow>("both");
  const providers = [
    ...new Set([...report.fleet.map((r) => r.provider), ...report.traffic.map((r) => r.provider)]),
  ];
  const selected = providers.includes(provider) ? provider : "";
  const data = breakDown(report, selected, unit, flow);
  const weighted = breakDown(report, selected, "weighted", flow).total;
  const raw = breakDown(report, selected, "raw", flow).total;
  return (
    <section id="traffic" className="min-w-0 scroll-mt-(--panel-scroll-offset) space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Traffic · {report.days} days</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Traffic provider"
            size="sm"
            value={selected}
            onChange={(e) => setProvider(e.target.value)}
          >
            <option value="">All providers</option>
            {providers.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </Select>
          <Segmented
            label="Token basis"
            options={[
              { value: "raw", label: "Raw" },
              { value: "weighted", label: "Weighted" },
            ]}
            value={unit}
            onChange={setUnit}
          />
          <Segmented
            label="Token direction"
            options={[
              { value: "both", label: "Both" },
              { value: "input", label: "Input" },
              { value: "output", label: "Output" },
            ]}
            value={flow}
            onChange={setFlow}
          />
        </div>
      </div>
      {!data.sent ? (
        <Panel>No server-funded attempts in this window.</Panel>
      ) : (
        <>
          <div className="grid grid-cols-2 rounded-lg border border-border bg-card shadow-xs sm:grid-cols-4">
            {[
              ["Tokens " + (flow === "both" ? "in and out" : flow), compact(raw)],
              ["Weighted", compact(weighted)],
              ["Attempts", exact(data.sent)],
              ["Usable replies", pctPrecise(data.success / data.sent)],
            ].map(([title, value]) => (
              <div key={title} className="border-r border-border p-3 last:border-0">
                <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  {title}
                </p>
                <p className="font-mono text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Server-funded sends including retries and fallbacks. {data.incomplete} with incomplete
            counts. Weighted is what the tokens count against the weekly quotas; free endpoints
            weigh nothing. Token charts only include reported values. Today is partial, dates in
            UTC.
          </p>
          {data.total > 0 ? (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
              <Panel title="Daily tokens by model">
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    {/* Recharts 3 stacks in mount order, so a new series order needs a new chart. */}
                    <BarChart
                      key={data.series.join("|")}
                      data={data.days}
                      margin={{ left: 0, right: 6, top: 10 }}
                    >
                      <CartesianGrid
                        vertical={false}
                        stroke="var(--border)"
                        strokeDasharray="3 4"
                      />
                      <XAxis dataKey="date" tick={axis} minTickGap={20} tickLine={false} />
                      <YAxis
                        width={48}
                        tick={axis}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={compact}
                      />
                      <Tooltip
                        cursor={{ fill: "var(--muted)" }}
                        contentStyle={tip}
                        itemSorter={drawnOrder}
                        formatter={(v) => exact(Number(v))}
                      />
                      {data.series.map((s, i) => (
                        <Bar
                          key={s}
                          stackId="model"
                          dataKey={"values[" + i + "]"}
                          name={s}
                          fill={color(i)}
                          isAnimationActive={false}
                        />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
                  {data.series.map((s, i) => (
                    <div
                      key={s}
                      className="flex min-w-0 items-center gap-1.5 break-all font-mono text-[11px]"
                    >
                      <span className="size-2 shrink-0" style={{ background: color(i) }} />
                      {s}
                    </div>
                  ))}
                </div>
              </Panel>
              <Panel title="Usage by purpose">
                <div className="relative h-44">
                  <div className="pointer-events-none absolute inset-0 grid place-items-center font-mono text-lg">
                    {compact(data.total)}
                  </div>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={data.slices}
                        dataKey="value"
                        nameKey="name"
                        innerRadius="67%"
                        outerRadius="98%"
                        paddingAngle={2}
                        stroke="none"
                        isAnimationActive={false}
                      >
                        {data.slices.map((s, i) => (
                          <Cell key={s.name} fill={color(i)} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={tip}
                        itemStyle={{ color: "var(--foreground)" }}
                        formatter={(n) => exact(Number(n))}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                {data.slices.map((s, i) => (
                  <div key={s.name} className="mt-1 flex items-center gap-2 text-xs">
                    <span className="size-2" style={{ background: color(i) }} />
                    <span className="flex-1 break-all">{s.name.replaceAll("_", " ")}</span>
                    <span className="font-mono">
                      {compact(s.value)} · {pctPrecise(s.value / data.total)}
                    </span>
                  </div>
                ))}
              </Panel>
            </div>
          ) : (
            <Panel>No {unit} tokens recorded for this selection.</Panel>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <Failures models={data.models} sent={data.sent} />
            <ModelLatency models={data.models} />
          </div>
        </>
      )}
    </section>
  );
}
