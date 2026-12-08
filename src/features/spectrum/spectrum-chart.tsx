import type { SpectrumEntry, SpectrumKind } from "@/entities/normalization/spectrum-bands";
import { chartDomain } from "./spectrum-scale";

const WIDTH = 960;
const GUTTER = 104;
const PAD_RIGHT = 12;
const ROW_H = 12;
const LANE_GAP = 12;
const TOP = 20;
const AXIS_H = 30;
/** Round frequencies worth a gridline; close ones are dropped so labels never collide. */
const TICKS = [100, 300, 500, 1000, 1500, 2400, 3000, 5800, 8000, 12000, 18000, 30000];

const LANES: Array<{ kind: SpectrumKind; label: string; cls: string }> = [
  { kind: "link", label: "Drone links", cls: "text-accent" },
  { kind: "jammer", label: "Jammers", cls: "text-destructive" },
  { kind: "radar", label: "Radars", cls: "text-primary" },
  { kind: "detector", label: "RF detectors", cls: "text-foreground" },
  { kind: "antijam", label: "Anti-jam", cls: "text-success" },
];

export interface SpectrumChartProps {
  entries: SpectrumEntry[];
  focus?: string | undefined;
  onSelect?: (systemId: string) => void;
}

function formatMHz(mhz: number): string {
  if (mhz >= 1000) return `${Number((mhz / 1000).toFixed(2))} GHz`;
  return `${Math.round(mhz)} MHz`;
}

/** Greedy sub-row packing so overlapping spans in one lane stay readable. */
function pack(entries: SpectrumEntry[]): SpectrumEntry[][] {
  const rows: SpectrumEntry[][] = [];
  const ends: number[] = [];
  const span = (e: SpectrumEntry) => [Math.min(...e.freqMHz!), Math.max(...e.freqMHz!)] as const;
  for (const e of [...entries].sort((a, b) => span(a)[0] - span(b)[0])) {
    const [lo, hi] = span(e);
    const row = ends.findIndex((end) => end < lo);
    if (row === -1) {
      rows.push([e]);
      ends.push(hi);
    } else {
      rows[row]!.push(e);
      ends[row] = hi;
    }
  }
  return rows;
}

export function SpectrumChart({ entries, focus, onSelect }: SpectrumChartProps) {
  const plottable = entries.filter((e) => e.freqMHz && !e.fiber);
  if (!plottable.length) {
    return <p className="text-sm text-muted-foreground">No frequency data to plot.</p>;
  }

  const [lo, hi] = chartDomain(plottable);
  const logLo = Math.log10(lo);
  const logHi = Math.log10(hi);
  const plotW = WIDTH - GUTTER - PAD_RIGHT;
  const xOf = (mhz: number) =>
    GUTTER + ((Math.log10(Math.min(Math.max(mhz, lo), hi)) - logLo) / (logHi - logLo)) * plotW;

  const lanes = LANES.map((lane) => ({
    ...lane,
    rows: pack(plottable.filter((e) => e.kind === lane.kind)),
  }));

  let y = TOP;
  const laid = lanes.map((lane) => {
    const top = y;
    const height = Math.max(1, lane.rows.length) * ROW_H;
    y += height + LANE_GAP;
    return { ...lane, top };
  });
  const axisY = y + 2;
  const height = axisY + AXIS_H;

  const ticks: number[] = [];
  for (const t of TICKS) {
    if (t < lo || t > hi) continue;
    const last = ticks[ticks.length - 1];
    if (last === undefined || xOf(t) - xOf(last) >= 44) ticks.push(t);
  }
  if (!ticks.length) ticks.push(lo, hi);

  const gnss: [number, number] = [1500, 1620];
  const gnssX = xOf(gnss[0]);
  const gnssW = xOf(gnss[1]) - gnssX;

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[720px]">
        <svg
          viewBox={`0 0 ${WIDTH} ${height}`}
          className="h-auto w-full font-mono"
          role="group"
          aria-label="Spectrum band chart"
        >
          {/* GNSS: every airframe depends on it, and jammers target it first. */}
          {gnss[1] > lo && gnss[0] < hi && (
            <g className="text-muted-foreground">
              <rect
                x={gnssX}
                y={0}
                width={gnssW}
                height={axisY}
                fill="currentColor"
                opacity={0.07}
              />
              <text
                x={gnssX + gnssW / 2}
                y={11}
                textAnchor="middle"
                fontSize={9}
                fill="currentColor"
              >
                GNSS
              </text>
            </g>
          )}

          {ticks.map((t) => (
            <g key={t} className="text-muted-foreground">
              <line
                x1={xOf(t)}
                x2={xOf(t)}
                y1={TOP - 6}
                y2={axisY}
                stroke="currentColor"
                strokeOpacity={0.18}
              />
              <text x={xOf(t)} y={axisY + 13} textAnchor="middle" fontSize={9} fill="currentColor">
                {formatMHz(t)}
              </text>
            </g>
          ))}

          {laid.map((lane) => (
            <g key={lane.kind}>
              <text x={4} y={lane.top + 9} fontSize={9} fill="currentColor" className={lane.cls}>
                {lane.label.toUpperCase()}
              </text>
              {lane.rows.flatMap((row, rowIndex) =>
                row.map((e, i) => {
                  const start = Math.min(...e.freqMHz!);
                  const end = Math.max(...e.freqMHz!);
                  const x = xOf(start);
                  const w = Math.max(2, xOf(end) - x);
                  const dim = focus && focus !== e.systemId;
                  const label = `${e.system} · ${e.label} · ${formatMHz(start)}${
                    end !== start ? `–${formatMHz(end)}` : ""
                  }`;
                  return (
                    <g
                      key={`${lane.kind}-${rowIndex}-${i}`}
                      role="img"
                      aria-label={label}
                      tabIndex={0}
                      className={`${lane.cls} ${dim ? "opacity-25" : ""} ${
                        onSelect ? "cursor-pointer" : ""
                      }`}
                      onClick={() => onSelect?.(e.systemId)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          onSelect?.(e.systemId);
                        }
                      }}
                    >
                      <title>{label}</title>
                      <rect
                        x={x}
                        y={lane.top + rowIndex * ROW_H}
                        width={w}
                        height={ROW_H - 3}
                        rx={1.5}
                        fill="currentColor"
                        opacity={0.75}
                      />
                    </g>
                  );
                }),
              )}
            </g>
          ))}

          <line
            x1={GUTTER}
            x2={WIDTH - PAD_RIGHT}
            y1={axisY}
            y2={axisY}
            className="text-border"
            stroke="currentColor"
          />
        </svg>
      </div>
    </div>
  );
}
