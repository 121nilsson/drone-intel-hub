import { useState } from "react";
import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  Cell,
} from "recharts";
import type { ModelRouteReport } from "@/shared/contracts/model-route-report";
import { Panel, Segmented } from "@/shared/ui/primitives";
import { pctPrecise } from "@/shared/ui/format";
import { axis, color, compact, tip } from "./format";

export function Quality({ report }: { report: ModelRouteReport }) {
  const [tier, setTier] = useState<"tier1" | "tier2">("tier1");
  const candidates = report.tiers.find((t) => t.tier === tier)?.candidates ?? [];
  return (
    <Panel
      title={"Extraction quality vs cost · " + report.windowDays + " days"}
      right={
        <Segmented
          label="Extraction tier"
          value={tier}
          onChange={setTier}
          options={[
            { value: "tier1", label: "Tier 1" },
            { value: "tier2", label: "Tier 2" },
          ]}
        />
      }
    >
      <p className="mb-3 text-xs text-muted-foreground">
        Higher verified rates and lower cost appear toward the upper left. Each point represents a
        sent model. Cost per verified claim uses separate scales for quota, tokens and USD.
      </p>
      {(["quota", "tokens", "usd"] as const).map((unit) => {
        const points = candidates.flatMap((c, i) =>
          c.cost?.unit === unit && c.rate !== null
            ? [
                {
                  name: c.provider + " / " + c.model,
                  x: c.cost.value * (unit === "quota" ? 100 : 1),
                  y: c.rate * 100,
                  shade: color(i),
                },
              ]
            : [],
        );
        if (!points.length) return null;
        const title = unit === "quota" ? "Weekly quota (%)" : unit === "usd" ? "USD" : "Raw tokens";
        return (
          <div key={unit} className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ left: 2, right: 30, top: 14, bottom: 22 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 4" />
                <XAxis
                  type="number"
                  dataKey="x"
                  name={title}
                  tick={axis}
                  domain={[0, Math.max(...points.map((p) => p.x)) * 1.1 || 1]}
                  tickFormatter={(v) =>
                    unit === "tokens" ? compact(v) : String(Number(v.toPrecision(3)))
                  }
                  label={{ value: title + " per verified claim", position: "bottom", ...axis }}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  name="Verified"
                  width={50}
                  tick={axis}
                  tickFormatter={(v) => v + "%"}
                  domain={[0, 100]}
                />
                <Tooltip
                  content={({ payload }) => {
                    const p = payload?.[0]?.payload as (typeof points)[number] | undefined;
                    return p ? (
                      <div style={tip} className="p-2">
                        {p.name}
                        <br />
                        {title} · {p.x.toPrecision(4)}
                        <br />
                        Verified · {p.y.toFixed(1)}%
                      </div>
                    ) : null;
                  }}
                />
                <Scatter data={points} isAnimationActive={false}>
                  {points.map((p) => (
                    <Cell key={p.name} fill={p.shade} />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        );
      })}
      {!candidates.length && <p>No configured extraction candidates.</p>}
      {candidates.map((c, i) => (
        <div
          key={c.provider + c.model}
          className="flex flex-wrap items-center gap-2 border-t border-border py-2 text-xs"
        >
          <span className="size-2 rounded-full" style={{ background: color(i) }} />
          <span className="min-w-0 flex-1 basis-52 break-all font-mono">
            {c.provider} / {c.model}
          </span>
          <span>
            {c.rate === null ? "No verdicts" : pctPrecise(c.rate) + " verified · n=" + c.n}
          </span>
          <span className="text-muted-foreground">
            {c.cost
              ? c.cost.unit === "quota"
                ? (100 * c.cost.value).toPrecision(3) + "% of a week"
                : compact(c.cost.value) + " " + c.cost.unit
              : "No cost evidence"}
          </span>
          <span className="text-primary">{c.reason}</span>
        </div>
      ))}
    </Panel>
  );
}
