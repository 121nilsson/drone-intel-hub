import { StatusBadges } from "./status-badges";
import { useState } from "react";
import { budgetAccounts } from "./weekly-accounts";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { directions, type Direction } from "@/entities/ops/ai-budget";
import { weekSeries, type FleetRow } from "@/entities/ops/ai-performance";
import type { PerformanceReport } from "@/shared/contracts/ai-performance";
import { Panel, Tag, Segmented } from "@/shared/ui/primitives";
import { Select } from "@/shared/ui/fields";
import { dateTime, pctPrecise } from "@/shared/ui/format";
import { axis, compact, drawnOrder, exact, tip, color } from "./format";

function Provider({ row }: { row: FleetRow }) {
  return (
    <div className="space-y-1.5 border-b border-border py-3 last:border-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="font-mono text-sm">{row.provider}</strong>
        <StatusBadges row={row} />
      </div>
      <div className="text-xs text-muted-foreground">Account · {row.account}</div>
      {row.error && (
        <p role="alert" className="text-xs text-destructive">
          {row.error}. Capped calls are paused.
        </p>
      )}
      {row.status &&
        directions.map((d) => {
          const { daily, rawRemaining } = row.status!.limits[d];
          if (!daily && rawRemaining === null) return null;
          const spent = daily?.remaining === 0 || rawRemaining === 0;
          return (
            <div key={d} className="text-xs">
              <div className="flex flex-wrap justify-between gap-1">
                <span className="capitalize">{d} left today</span>
                <span className="font-mono">
                  {daily && `${compact(daily.remaining)} of ${compact(daily.allowance)} weighted`}{" "}
                  {rawRemaining !== null && compact(rawRemaining) + " raw"}
                </span>
              </div>
              {daily && (
                <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
                  <span>Left this week</span>
                  <span className="font-mono">{compact(daily.weeklyRemaining)} weighted</span>
                </div>
              )}
              {spent && (
                <p className="text-warning">
                  Exhausted until{" "}
                  {dateTime(
                    daily?.weeklyRemaining === 0 ? row.status!.nextWeek : row.status!.nextDay,
                  )}{" "}
                  UTC
                </p>
              )}
            </div>
          );
        })}
      {row.status && (
        <p className="text-xs text-muted-foreground">
          Day resets {dateTime(row.status.nextDay)} UTC
          {row.status.estimated && " · estimated opening balance"}
          {row.status.incomplete > 0 &&
            ` · ${row.status.incomplete} attempts with incomplete usage`}
        </p>
      )}
      {row.throttledUntil && (
        <p className="text-xs">Rate limited until {dateTime(row.throttledUntil)} UTC</p>
      )}
      {row.pauses.map((p) => (
        <p key={p.model} className="break-all text-xs">
          {p.model || "All models"} · {p.reason} until {dateTime(p.until)} UTC
        </p>
      ))}
    </div>
  );
}

function BudgetChart({ report, row }: { report: PerformanceReport; row: FleetRow }) {
  const [selected, setSelected] = useState<Direction>("input");
  const active =
    row.weekly[selected] === null
      ? (directions.find((d) => row.weekly[d] !== null) ?? selected)
      : selected;
  const series = weekSeries(row, report.week, report.asOf, active);
  const status = row.status;
  if (!series || !status) return null;
  const stroke = color(active === "input" ? 0 : 2);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <span>Resets {dateTime(status.nextWeek)} UTC</span>
        <span>{row.reservePercent}% safety reserve</span>
      </div>
      {directions.map((d, i) => {
        const values = weekSeries(row, report.week, report.asOf, d);
        if (!values) return null;
        const { used, quota, reserve, remaining, untracked, correction } = values;
        const adjustment = Math.max(0, -correction);
        return (
          <div key={d} className="space-y-1.5 text-xs">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <strong className="capitalize">
                {d} <span className="font-mono text-base">{compact(remaining)}</span> left
              </strong>
              <span className="font-mono" title={exact(used) + " / " + exact(quota)}>
                {compact(used)} / {compact(quota)} · {quota ? pctPrecise(used / quota) : "Zero cap"}
              </span>
            </div>
            <div
              className="flex h-2.5 bg-muted"
              role="img"
              aria-label={
                d +
                " weighted units, " +
                exact(used) +
                " used, " +
                exact(untracked) +
                " estimated before tracking, " +
                exact(correction) +
                " correction, " +
                exact(remaining) +
                " left, " +
                exact(reserve) +
                " reserved"
              }
            >
              <div style={{ flex: used, background: color(i * 2) }} />
              <div className="bg-muted-foreground" style={{ flex: untracked + adjustment }} />
              <div style={{ flex: remaining }} />
              <div className="bg-chart-2/70" style={{ flex: reserve }} />
            </div>
            <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
              <span>{compact(reserve)} reserved</span>
              {untracked > 0 && <span>{compact(untracked)} estimated before tracking</span>}
              {correction !== 0 && (
                <span>
                  Correction {correction > 0 ? "+" : ""}
                  {compact(correction)}
                </span>
              )}
              <span>
                {compact(status.limits[d].daily!.remaining)} of{" "}
                {compact(status.limits[d].daily!.allowance)} left today
              </span>
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <span className="text-xs font-medium">Cumulative usage · weighted units</span>
        <Segmented
          label="Forecast direction"
          value={active}
          onChange={setSelected}
          options={directions
            .filter((d) => row.weekly[d] !== null)
            .map((d) => ({ label: d === "input" ? "Input" : "Output", value: d }))}
        />
      </div>
      <div className="h-48 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series.points} margin={{ top: 18, right: 16, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
            <XAxis
              type="number"
              domain={[0, 7]}
              ticks={[0, 1, 2, 3, 4, 5, 6, 7]}
              dataKey="day"
              tick={axis}
              tickFormatter={(v) => (v === 0 ? "Start" : v === 7 ? "Reset" : "D" + v)}
              tickLine={false}
            />
            <YAxis
              width={53}
              tick={axis}
              tickFormatter={compact}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              contentStyle={tip}
              labelFormatter={(v) => "Day " + Number(v).toFixed(2)}
              itemSorter={drawnOrder}
              formatter={(v) => exact(Number(v))}
            />
            <ReferenceLine
              y={series.limit}
              ifOverflow="extendDomain"
              stroke="var(--chart-2)"
              strokeDasharray="5 3"
              label={{
                value: "Budget · " + compact(series.limit),
                position: "insideTopLeft",
                ...axis,
              }}
            />
            <Line
              dataKey="actual"
              name="Used"
              stroke={stroke}
              strokeWidth={2.5}
              dot={{ r: 3 }}
              isAnimationActive={false}
            />
            <Line
              dataKey="projected"
              name="Projected"
              stroke={stroke}
              strokeDasharray="5 4"
              strokeWidth={2}
              dot={{ r: 3 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>At reset</span>
        <strong className="font-mono">
          {series.forecast === null ? "Waiting for usage" : compact(series.forecast)}
        </strong>
        {series.over && <Tag tone="warning">Above remaining budget at this pace</Tag>}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Dashed line projects the observed weekly pace. Available balances include adjustments.{" "}
        {status.estimated && "Estimated opening balance. "}
        {status.incomplete > 0 && status.incomplete + " attempts with incomplete usage. "}
      </p>
    </div>
  );
}

export function Weekly({ report }: { report: PerformanceReport }) {
  const accounts = budgetAccounts(report);
  const [key, setKey] = useState("");
  const selected = accounts.find((a) => a.account === key) ?? accounts[0];
  return (
    <div
      id="budgets"
      className="grid scroll-mt-(--panel-scroll-offset) gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]"
    >
      <Panel
        title="Weekly budget"
        right={
          selected && (
            <Select
              size="sm"
              aria-label="Budget account"
              value={selected.account}
              onChange={(e) => setKey(e.target.value)}
            >
              {accounts.map((a) => (
                <option key={a.account}>{a.account}</option>
              ))}
            </Select>
          )
        }
      >
        {selected ? (
          <BudgetChart row={selected} report={report} />
        ) : (
          <p className="text-sm text-muted-foreground">
            No weekly budget to show. Check provider status and account settings. Free endpoints
            still contribute to raw traffic.
          </p>
        )}
      </Panel>
      <Panel
        title="Provider status"
        right={
          <span className="font-mono text-xs text-muted-foreground">
            {report.fleet.length} providers
          </span>
        }
        contentClassName="pt-0"
      >
        {report.fleet.map((r) => (
          <Provider key={r.provider} row={r} />
        ))}
        {!report.fleet.length && <p className="py-4 text-sm">No providers configured.</p>}
        <p className="border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">
          Weighted units are shared by the providers on one account; raw tokens are a
          provider&apos;s own cap. Balances include calls still running. Warning at 20% or less of
          either daily allowance. Cooldown and throttle status reflect this server process. Healthy
          describes local limits, not endpoint uptime.
        </p>
      </Panel>
    </div>
  );
}
