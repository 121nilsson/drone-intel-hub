import { day, sum, type Chart, type Query } from "@/entities/analytics/charts";
import { asSeries } from "@/entities/analytics/statistics";
import { num } from "@/shared/ui/charts/plot-utils";
import { useReport } from "@/shared/ui/charts/use-report";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Panel } from "@/shared/ui/primitives";
import { useState } from "react";
import { asDate } from "./ranges";

/** "+12%", "−7%", or "no change" when it rounds to nothing. */
const change = (n: number, old: number) => {
  const p = Math.round((Math.abs(n - old) / old) * 100);
  return p === 0 ? "no change" : `${n > old ? "+" : "−"}${p}%`;
};

/** What each measure came to in the last seven whole days, against the seven before. */
export function LastWeek({ activity, q }: { activity: Chart; q: Query }) {
  const options = asSeries(activity.points);
  const [recordsOpen, openRecords] = useState(false);
  const end = Math.floor(q.end / day) * day;
  const { data, error } = useReport({ ...q, end, start: end - 14 * day, resolution: "day" });
  const weekly = asSeries(data?.charts.find((c) => c.id === 0)?.points ?? []);
  const boundary = asDate(q.end - 7 * day);
  const measures = [
    "Reports",
    "Duplicates",
    "AI sends",
    "AI successes",
    "Jobs",
    "Failed jobs",
    "Interrupted jobs",
    "Ledger entries",
  ];
  return (
    <Panel
      title="Last 7 days"
      right={
        <span className="text-xs text-muted-foreground">
          Complete UTC days, against the 7 days before
        </span>
      }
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
  );
}
