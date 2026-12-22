import { MoonStar } from "lucide-react";
import { useState, type MouseEvent } from "react";
import type { RaidNight } from "@/entities/incident/raid-report";
import { sourceUrl } from "@/entities/drone/reported-events";
import { cn } from "@/lib/utils";
import { dayText, outletsText } from "@/shared/ui/event-labels";
import { ExternalSourceLink, SystemChip } from "@/shared/ui/links";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Btn, Panel } from "@/shared/ui/primitives";

/**
 * Drones launched at Ukraine a night, and how many were stopped, by its air force's own count. One
 * column per night of the period; a night without a count says so, because it is not a zero, and not
 * proof that nobody reported it: the rules can miss a wording.
 */
const NO_COUNT = "no count read from our sources";

/** Two reports of one night differ in what they leave out, so either figure can be missing. */
function nightText(n: RaidNight): string {
  const stopped = "shot down or suppressed";
  if (n.launched === undefined) return `${n.stopped} ${stopped}, number launched not reported`;
  if (n.stopped === undefined) return `${n.launched} launched, number stopped not reported`;
  return `${n.launched} launched, ${n.stopped} ${stopped} (${Math.round((n.stopped / n.launched) * 100)} %)`;
}

/** The clean step at or above the highest night, so the axis reads 0, half, whole. */
function axisTop(most: number): number {
  const steps = [50, 100, 200, 300, 400, 500, 600, 800, 1000];
  return steps.find((s) => s >= most) ?? Math.ceil(most / 500) * 500;
}

const COLUMNS: readonly Column<RaidNight>[] = [
  { id: "night", header: "Night to", cell: (n) => dayText(n.night) },
  { id: "launched", header: "Launched", align: "right", cell: (n) => n.launched ?? "not reported" },
  {
    id: "stopped",
    header: "Shot down or suppressed",
    align: "right",
    cell: (n) => n.stopped ?? "not reported",
  },
  { id: "outlets", header: "Outlets", align: "right", cell: (n) => n.outlets },
];

export function RaidNights({
  nights,
  days,
}: {
  nights: readonly RaidNight[];
  /** The days shown, oldest first. */
  days: readonly string[];
}) {
  const [chosen, setChosen] = useState<string>();
  const [hovered, setHovered] = useState<string>();
  const [table, setTable] = useState(false);

  const byNight = new Map(nights.map((n) => [n.night, n]));
  // Before the first night on record there is nothing to say, not even that no report was found.
  const first = days.findIndex((d) => byNight.has(d));
  const shown = first < 0 ? [] : days.slice(first);
  const reported = shown.flatMap((d) => byNight.get(d) ?? []);
  const latest = reported.at(-1);
  if (!latest) return null;

  const at = [hovered, chosen].find((d) => d && shown.includes(d)) ?? latest.night;
  const night = byNight.get(at);
  const top = axisTop(Math.max(...reported.map((n) => Math.max(n.launched ?? 0, n.stopped ?? 0))));
  const height = (n: number) => `${(n / top) * 100}%`;

  /** The night under the pointer: a column is a few pixels wide on a phone, the plot is not. */
  const nightAt = (e: MouseEvent<HTMLElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    const n = Math.floor(((e.clientX - left) / (width || 1)) * shown.length);
    return shown[Math.min(Math.max(n, 0), shown.length - 1)];
  };

  return (
    <Panel
      icon={MoonStar}
      title="Nightly drone attacks on Ukraine"
      right={
        <Btn variant="ghost" size="sm" onClick={() => setTable(!table)}>
          {table ? "Show as chart" : "Show as table"}
        </Btn>
      }
    >
      {table ? (
        <DataTable
          bare
          tableFrom="xl"
          label="Drones launched and stopped a night"
          columns={COLUMNS}
          rows={[...reported].reverse()}
          rowKey={(n) => n.night}
        />
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <Key className="bg-chart-3" label="Shot down or suppressed" />
            <Key className="bg-chart-2-fill" label="Not reported stopped" />
            <span>
              {reported.length} of {shown.length} nights with a count
            </span>
          </div>
          <div className="flex min-w-0 gap-2">
            <div
              aria-hidden
              className="flex h-28 flex-col justify-between text-right text-2xs leading-none text-muted-foreground tabular-nums"
            >
              <span>{top}</span>
              <span>{top / 2}</span>
              <span>0</span>
            </div>
            <div className="relative h-28 min-w-0 flex-1">
              <div aria-hidden className="absolute inset-x-0 top-1 border-t border-border" />
              <div aria-hidden className="absolute inset-x-0 top-1/2 border-t border-border" />
              <div aria-hidden className="absolute inset-x-0 bottom-1 border-t border-input" />
              <div
                className="absolute inset-x-0 top-1 bottom-1 flex cursor-pointer rounded-sm has-focus-visible:ring-2 has-focus-visible:ring-ring"
                onMouseMove={(e) => setHovered(nightAt(e))}
                onMouseLeave={() => setHovered(undefined)}
                onClick={(e) => setChosen(nightAt(e))}
              >
                {/* The keyboard and a screen reader step through the nights with it. */}
                <input
                  type="range"
                  aria-label="Night"
                  aria-valuetext={`Night to ${dayText(at)}: ${night ? nightText(night) : NO_COUNT}`}
                  min={0}
                  max={shown.length - 1}
                  value={shown.indexOf(at)}
                  onChange={(e) => {
                    setHovered(undefined);
                    setChosen(shown[Number(e.target.value)]);
                  }}
                  className="pointer-events-none absolute inset-0 size-full opacity-0"
                />
                {shown.map((day) => {
                  const n = byNight.get(day);
                  const stopped = n?.stopped ?? 0;
                  const rest = n?.launched === undefined ? 0 : n.launched - stopped;
                  return (
                    <div
                      key={day}
                      aria-hidden
                      data-night={day}
                      className={cn(
                        "flex h-full min-w-0 flex-1 flex-col items-center justify-end px-px",
                        day === at && "bg-secondary",
                      )}
                    >
                      {n ? (
                        <>
                          {rest > 0 && (
                            <span
                              className="block w-full max-w-6 rounded-t-[4px] border-b-2 border-card bg-chart-2-fill"
                              style={{ height: height(rest) }}
                            />
                          )}
                          {stopped > 0 && (
                            <span
                              className={cn(
                                "block w-full max-w-6 bg-chart-3",
                                !rest && "rounded-t-[4px]",
                              )}
                              style={{ height: height(stopped) }}
                            />
                          )}
                        </>
                      ) : (
                        <span className="mb-1 block size-1 rounded-full bg-input" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="mt-2 min-h-11 text-sm">
            <p>
              <span className="text-muted-foreground">Night to {dayText(at)}: </span>
              {night ? nightText(night) : NO_COUNT}
            </p>
            {night && <NightSources night={night} />}
          </div>
        </>
      )}
      <p className={cn("text-xs text-muted-foreground", table ? "mt-3" : "mt-1")}>
        The count is the Ukrainian air force's own, read from what our sources pass on.
      </p>
    </Panel>
  );
}

function Key({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={cn("size-2.5 rounded-[2px]", className)} />
      {label}
    </span>
  );
}

/** One link per outlet: its first report of the night. */
function NightSources({ night }: { night: RaidNight }) {
  const outlets = new Map<string, string>();
  for (const r of night.reports) {
    const outlet = r.source.split(" · ")[0] || "Unnamed source";
    const url = sourceUrl(r.source);
    if (url && !outlets.has(outlet)) outlets.set(outlet, url);
  }
  return (
    <p className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>{outletsText(night.outlets)}</span>
      {[...outlets].map(([outlet, url]) => (
        <ExternalSourceLink key={outlet} href={url}>
          {outlet}
        </ExternalSourceLink>
      ))}
      {night.systems.map((s) => (
        <SystemChip key={s.id} id={s.id} name={s.name} />
      ))}
    </p>
  );
}
