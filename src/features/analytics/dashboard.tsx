import type { Query } from "@/entities/analytics/charts";
import { ChartPanel } from "@/shared/ui/charts/chart-panel";
import { useReport } from "@/shared/ui/charts/use-report";
import { Select } from "@/shared/ui/fields";
import { Btn, EmptyState } from "@/shared/ui/primitives";
import type { Widget, useDashboards } from "./use-dashboards";
import { Correlations } from "./correlations";
import { inputClass, periods, range } from "./ranges";

function WidgetView({ w, q, now }: { w: Widget; q: Query; now: number }) {
  const query = {
    ...q,
    section: Math.ceil(w.id / 8),
    filter: w.filter,
    metric: w.metric,
    ...(w.period !== "Global" ? range(now, w.period, "", "") : {}),
  };
  // Wait for the page's clock: before it is set the range would start before 1970.
  const { data, error } = useReport(now ? query : null);
  const chart = data?.charts.find((c) => c.id === w.id);
  return (
    <>
      {data?.notices.map((n) => (
        <p
          key={n}
          className="mb-2 rounded-md border border-warning/30 bg-warning/10 p-3 text-xs text-warning"
        >
          {n}
        </p>
      ))}
      {chart ? (
        <ChartPanel chart={chart} events={data?.events} />
      ) : (
        <EmptyState>{error ?? (data ? "No chart data" : "Loading…")}</EmptyState>
      )}
    </>
  );
}
export function Dashboard({
  state,
  q,
  now,
  wall,
}: {
  state: ReturnType<typeof useDashboards>;
  q: Query;
  now: number;
  wall: boolean;
}) {
  const { board, update } = state;
  const items = board.items;
  const move = (from: number, to: number) => {
    if (!Number.isInteger(from) || from < 0 || from >= items.length || to < 0 || to >= items.length)
      return;
    const next = items.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    update(next);
  };
  return (
    <>
      {!wall && (
        <div className="flex flex-wrap gap-2 rounded-lg border border-border bg-card p-(--panel-pad)">
          <Select
            className={inputClass}
            aria-label="Dashboard"
            value={state.index}
            onChange={(e) => state.choose(Number(e.target.value))}
          >
            {state.boards.map((v, i) => (
              <option value={i} key={v.name}>
                {v.name}
              </option>
            ))}
          </Select>
          <Btn variant="ghost" onClick={state.add}>
            New dashboard
          </Btn>
        </div>
      )}
      {!items.length && (
        <EmptyState>
          Pin charts from any section to save them in {board.name} on this browser.
        </EmptyState>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {items.map((w, i) => {
          const change = (patch: Partial<Widget>) =>
            update(items.map((v) => (w === v ? { ...w, ...patch } : v)));
          return (
            <div
              key={w.id}
              className={w.wide ? "min-w-0 lg:col-span-2" : "min-w-0"}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const n = e.dataTransfer.getData("application/x-panel");
                if (n) move(Number(n), i);
              }}
            >
              {!wall && (
                <div className="mb-1 flex flex-wrap items-center gap-3 text-xs">
                  <span
                    draggable
                    className="cursor-move"
                    onDragStart={(e) => e.dataTransfer.setData("application/x-panel", String(i))}
                  >
                    ⠿ {w.filter || w.metric}
                  </span>
                  <Btn variant="quiet" size="sm" onClick={() => move(i, i - 1)}>
                    Earlier
                  </Btn>
                  <Btn variant="quiet" size="sm" onClick={() => move(i, i + 1)}>
                    Later
                  </Btn>
                  <Btn variant="quiet" size="sm" onClick={() => change({ wide: !w.wide })}>
                    {w.wide ? "Half" : "Full width"}
                  </Btn>
                  <Select
                    aria-label="Panel range"
                    value={w.period}
                    className={inputClass}
                    onChange={(e) => change({ period: e.target.value })}
                  >
                    {["Global", ...periods.slice(0, -1)].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </Select>
                  <Btn
                    variant="quiet"
                    size="sm"
                    onClick={() => update(items.filter((v) => v !== w))}
                  >
                    Remove
                  </Btn>
                </div>
              )}
              <WidgetView w={w} q={q} now={now} />
            </div>
          );
        })}
      </div>
      {!wall && !!now && <Correlations q={q} />}
    </>
  );
}
