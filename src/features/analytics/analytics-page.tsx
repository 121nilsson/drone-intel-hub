import { day, sections, type Query, type Resolution } from "@/entities/analytics/charts";
import { ChartPanel } from "@/shared/ui/charts/chart-panel";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { useReport } from "@/shared/ui/charts/use-report";
import { Input, Select } from "@/shared/ui/fields";
import { Btn, Loading, PageTitle } from "@/shared/ui/primitives";
import { ChartNoAxesCombined, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Dashboard } from "./dashboard";
import { useDashboards } from "./use-dashboards";
import { Explorer } from "./explorer";
import { asDate, inputClass, periods, range } from "./ranges";
const options: Record<number, string[]> = {
  3: ["Import status", "Origin"],
  5: ["Capacity", "Reversals"],
  6: ["Success", "P50", "P95", "Timeouts", "Tokens", "Weighted"],
  7: ["Images", "MiB"],
  10: ["CPU", "Memory", "I/O"],
};
export function AnalyticsPage({ initial }: { initial: number }) {
  const [section, choose] = useState(initial),
    [period, setPeriod] = useState("30d"),
    [now, refresh] = useState(0);
  const [from, start] = useState(""),
    [to, end] = useState(""),
    [before, first] = useState(""),
    [until, last] = useState("");
  const [compare, setCompare] = useState("Off"),
    [resolution, setResolution] = useState<Resolution>("day");
  const [filter, setFilter] = useState(""),
    [metric, setMetric] = useState(""),
    [events, toggle] = useState(true),
    [cursor, select] = useState(""),
    [eventsOpen, openEvents] = useState(false);
  const [wall, setWall] = useState(false),
    [seconds, interval] = useState(60),
    [rotate, cycle] = useState(true);
  const state = useDashboards();
  const { boards, choose: changeBoard } = state;
  useEffect(() => {
    const t = Date.now();
    refresh(t);
    start(asDate(t - 29 * day));
    end(asDate(t));
    first(asDate(t - 59 * day));
    last(asDate(t - 30 * day));
  }, []);
  useEffect(() => {
    if (!wall) return;
    const stop = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWall(false);
    };
    window.addEventListener("keydown", stop);
    const timer = setInterval(() => {
      refresh(Date.now());
      if (rotate) {
        if (section === 11) changeBoard((i) => (i + 1) % boards.length);
        else {
          choose((n) => (n + 1) % 11);
          setFilter("");
          setMetric("");
        }
      }
    }, seconds * 1000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", stop);
    };
  }, [wall, seconds, rotate, section, changeBoard, boards.length]);
  const q: Query = { section, ...range(now, period, from, to), resolution, filter, metric };
  const custom = compare === "Custom";
  const prev = custom
    ? range(now, "Custom", before, until)
    : { start: q.start - (q.end - q.start), end: q.start };
  const active = !!now && section <= 10;
  const main = useReport(active ? q : null);
  const other = useReport(
    active && compare !== "Off" && prev.start >= 0 ? { ...q, ...prev } : null,
  );
  const data = main.data;
  const change = (i: number) => {
    choose(i);
    setFilter("");
    setMetric("");
    select("");
  };
  const dates = (a: string, b: string, one: (v: string) => void, two: (v: string) => void) => (
    <>
      <Input
        className="w-auto max-w-full"
        aria-label="From"
        type="date"
        value={a}
        onChange={(e) => one(e.target.value)}
      />
      <Input
        className="w-auto max-w-full"
        aria-label="Through"
        type="date"
        value={b}
        onChange={(e) => two(e.target.value)}
      />
    </>
  );
  return (
    <div
      className={
        wall
          ? "fixed inset-0 z-[80] space-y-4 overflow-auto bg-background p-5"
          : "min-w-0 space-y-5"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle
          subtitle={
            wall
              ? asDate(now) + " · UTC"
              : "Explore the archive, evidence quality and system performance."
          }
        >
          {wall ? (section === 11 ? state.board.name : sections[section]) : "Analytics"}
        </PageTitle>
        <div className="flex flex-wrap items-center gap-2">
          {wall && (
            <>
              <label className="inline-flex items-center gap-1.5 text-xs">
                <input
                  className="size-4 accent-primary"
                  type="checkbox"
                  checked={rotate}
                  onChange={() => cycle(!rotate)}
                />{" "}
                Rotate
              </label>
              <Select
                aria-label="Refresh interval"
                className={inputClass}
                value={seconds}
                onChange={(e) => interval(Number(e.target.value))}
              >
                {[15, 30, 60, 120, 300].map((v) => (
                  <option key={v} value={v}>
                    {v}s
                  </option>
                ))}
              </Select>
            </>
          )}
          <Btn
            variant="ghost"
            onClick={() => {
              setWall(!wall);
              if (!wall) void document.documentElement.requestFullscreen?.().catch(() => {});
              else if (document.fullscreenElement) void document.exitFullscreen();
            }}
          >
            {wall ? "Exit wallboard" : "Wallboard"}
          </Btn>
          <Btn variant="ghost" aria-label="Refresh analytics" onClick={() => refresh(Date.now())}>
            <RefreshCw className="size-4" />
          </Btn>
        </div>
      </div>
      {!wall && (
        <>
          <Select
            aria-label="Section"
            className="w-full md:hidden"
            value={section}
            onChange={(e) => change(Number(e.target.value))}
          >
            {[...sections, "Dashboards"].map((k, i) => (
              <option value={i} key={k}>
                {k}
              </option>
            ))}
          </Select>
          <nav
            className="hidden flex-wrap gap-x-4 border-b border-border md:flex"
            aria-label="Analytics sections"
          >
            {[...sections, "Dashboards"].map((k, i) => (
              <Btn
                variant="quiet"
                size="sm"
                key={k}
                className={
                  "rounded-none border-x-0 border-t-0 border-b-2 px-0 py-2 text-sm " +
                  (section === i
                    ? "border-primary text-foreground hover:bg-transparent"
                    : "border-transparent text-muted-foreground hover:bg-transparent hover:text-foreground")
                }
                aria-pressed={section === i}
                onClick={() => change(i)}
              >
                {k}
              </Btn>
            ))}
          </nav>
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-(--panel-pad) text-sm">
            <div
              className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border border-border bg-muted p-0.5"
              role="group"
              aria-label="Time range"
            >
              {periods.map((k) => (
                <Btn
                  variant="quiet"
                  size="sm"
                  key={k}
                  className={
                    "min-h-7 px-2 py-0.5 " +
                    (period === k
                      ? "border-border bg-card text-foreground shadow-xs hover:bg-card"
                      : "text-muted-foreground")
                  }
                  aria-pressed={period === k}
                  onClick={() => {
                    setPeriod(k);
                    if (k === "All") setCompare("Off");
                    setResolution(k === "24h" ? "hour" : k === "All" ? "month" : "day");
                  }}
                >
                  {k}
                </Btn>
              ))}
            </div>
            {period === "Custom" && dates(from, to, start, end)}
            <Select
              className={inputClass}
              aria-label="Resolution"
              value={resolution}
              onChange={(e) => setResolution(e.target.value as Resolution)}
            >
              {["hour", "day", "week", "month"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </Select>
            {section <= 10 && (
              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                Compare{" "}
                <Select
                  className={inputClass}
                  value={compare}
                  onChange={(e) => setCompare(e.target.value)}
                >
                  <option>Off</option>
                  {period !== "All" && <option>Previous</option>}
                  <option>Custom</option>
                </Select>
              </label>
            )}
            {custom && dates(before, until, first, last)}
            {options[section] && (
              <Select
                aria-label="Metric"
                className={inputClass}
                value={metric || options[section]![0]}
                onChange={(e) => setMetric(e.target.value)}
              >
                {options[section]!.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </Select>
            )}
            {!!data?.choices.length && (
              <Select
                className={inputClass}
                aria-label="Filter"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="">{section === 6 ? "All sends" : "All sources"}</option>
                {data.choices.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </Select>
            )}
            <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <input
                className="size-4 accent-primary"
                type="checkbox"
                checked={events}
                onChange={() => toggle(!events)}
              />{" "}
              Events
            </label>
          </div>
        </>
      )}
      {state.warning && (
        <p
          role="alert"
          className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning"
        >
          {state.warning}
        </p>
      )}
      {section === 11 ? (
        <Dashboard state={state} q={q} now={now} wall={wall} />
      ) : (
        <>
          {(main.error || other.error) && (
            <p
              role="alert"
              className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning"
            >
              {main.error ?? other.error}
            </p>
          )}
          {!data && !main.error && <Loading label="Reading observations…" />}
          {data && (
            <>
              <div className="space-y-1 text-xs text-muted-foreground">
                <p className="flex items-center gap-2">
                  <ChartNoAxesCombined className="size-4 shrink-0 text-primary" />
                  {q.start ? asDate(q.start) : "All retained"} — {asDate(q.end)} UTC · boundary
                  periods may be partial · gaps have no observations
                </p>
                {other.data?.notices.map((n) => (
                  <p key={"prior" + n} className="text-warning">
                    Comparison · {n}
                  </p>
                ))}
                {data.notices.map((n) => (
                  <p key={n} className="text-warning">
                    {n}
                  </p>
                ))}
                {events && !!data.events.length && (
                  <DisclosureRow
                    as="div"
                    size="sm"
                    title="Timeline events"
                    count={data.events.length}
                    open={eventsOpen}
                    onToggle={() => openEvents((o) => !o)}
                  >
                    {data.events.map((e, i) => (
                      <p key={i}>
                        {new Date(e.at).toISOString()} · {e.label}
                      </p>
                    ))}
                  </DisclosureRow>
                )}
              </div>
              <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
                {data.charts.map((c) => (
                  <ChartPanel
                    key={main.key + c.id}
                    chart={c}
                    pin={() => state.pin(c.id, q)}
                    pinned={state.find(c.id)}
                    cursor={cursor}
                    select={select}
                    events={events ? data.events : undefined}
                    previous={other.data?.charts.find((v) => v.id === c.id)}
                    compare={{ current: q.start, previous: prev.start, resolution }}
                  />
                ))}
                {section === 0 && data.charts[0] && !wall && (
                  <Explorer activity={data.charts[0]} q={q} />
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
