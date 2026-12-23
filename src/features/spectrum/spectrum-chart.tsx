import type { SpectrumEntry, SpectrumKind } from "@/entities/normalization/spectrum-bands";
import { intersectBands } from "@/entities/normalization/rf";
import { chartDomain } from "./spectrum-scale";

const WIDTH = 960;
const GUTTER = 104;
const PAD_RIGHT = 12;
const ROW_H = 12;
const LANE_GAP = 12;
const TOP = 20;
const AXIS_H = 30;
/** Round frequencies worth a gridline; close ones are dropped so labels never collide. */
const TICKS = [100, 300, 500, 1000, 1500, 2400, 3000, 5800, 8000, 12000, 18000, 30000, 40000];

/**
 * One lane per transmitter kind. Anti-jam is not a transmitter: it is protection, drawn as a
 * shield on the GNSS column instead.
 */
const LANES: Array<{ kind: SpectrumKind; label: string; cls: string }> = [
  { kind: "link", label: "Drone links", cls: "text-accent" },
  { kind: "jammer", label: "Jammers", cls: "text-destructive" },
  { kind: "radar", label: "Radars", cls: "text-primary" },
  { kind: "detector", label: "RF detectors", cls: "text-foreground" },
  { kind: "unstated", label: "Use not stated", cls: "text-muted-foreground" },
];

/** A small shield glyph centred on `cx`, top at `top`: protection, not emission. */
function shieldPath(cx: number, top: number): string {
  return `M ${cx} ${top} l 4 1.6 v 3 c 0 2.6 -1.7 4.4 -4 5.4 c -2.3 -1 -4 -2.8 -4 -5.4 v -3 z`;
}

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
  const gnssVisible = gnss[1] > lo && gnss[0] < hi;
  const protecting = plottable.filter(
    (e) => e.kind === "antijam" && e.freqMHz && intersectBands(e.freqMHz!, gnss),
  );

  return (
    <div>
      <div className="overflow-x-auto">
        <div className="min-w-[720px]">
          <svg
            viewBox={`0 0 ${WIDTH} ${height}`}
            className="h-auto w-full font-mono"
            role="group"
            aria-label="Spectrum band chart"
          >
            {/* GNSS: every airframe depends on it, and jammers target it first. */}
            {gnssVisible && (
              <rect
                x={gnssX}
                y={0}
                width={gnssW}
                height={axisY}
                className="text-muted-foreground"
                fill="currentColor"
                opacity={0.07}
              />
            )}
            {/* Protection is a shield over GNSS, never a lane of its own: it emits nothing. */}
            {gnssVisible && protecting.length > 0 && (
              <g
                className="text-success"
                role="img"
                aria-label={`GNSS anti-jam protection: ${protecting.map((p) => p.system).join(", ")}`}
              >
                <path d={shieldPath(gnssX + gnssW / 2, 4)} fill="currentColor" />
                {protecting.length > 1 && (
                  <text x={gnssX + gnssW / 2 + 6} y={12} fontSize={8} fill="currentColor">
                    ×{protecting.length}
                  </text>
                )}
              </g>
            )}

            {ticks.map((t) => {
              const tx = xOf(t);
              // Pin labels at the edges so the first and last tick stay inside the frame.
              const anchor =
                tx < GUTTER + 24 ? "start" : tx > WIDTH - PAD_RIGHT - 24 ? "end" : "middle";
              return (
                <g key={t} className="text-muted-foreground">
                  <line
                    x1={tx}
                    x2={tx}
                    y1={TOP - 6}
                    y2={axisY}
                    stroke="currentColor"
                    strokeOpacity={0.18}
                  />
                  <text x={tx} y={axisY + 13} textAnchor={anchor} fontSize={9} fill="currentColor">
                    {formatMHz(t)}
                  </text>
                </g>
              );
            })}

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
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
        {LANES.map((l) => (
          <span key={l.kind} className="inline-flex items-center gap-1.5">
            <span className={`inline-block size-2 bg-current ${l.cls}`} aria-hidden />
            {l.label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2 bg-muted-foreground/20" aria-hidden />
          GNSS 1.5–1.6 GHz
        </span>
        <span className="inline-flex items-center gap-1.5 text-success">
          <svg width="8" height="9" viewBox="0 0 8 9" aria-hidden>
            <path d={shieldPath(4, 0)} fill="currentColor" />
          </svg>
          Anti-jam
        </span>
      </div>
    </div>
  );
}
