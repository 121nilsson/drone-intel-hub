import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ieeeLabel } from "@/entities/normalization/bands";
import type { SpectrumEntry, SpectrumKind } from "@/entities/normalization/spectrum-bands";
import { intersectBands } from "@/entities/normalization/rf";
import { FilterChip } from "@/shared/ui/filters";
import {
  bandGroups,
  entriesAt,
  overlapping,
  systemsByKind,
  type BandGroup,
} from "./spectrum-overlap";
import { bandColumns, chartDomain, formatMHz } from "./spectrum-scale";

const WIDTH = 960;
const GUTTER = 104;
const PAD_RIGHT = 12;
const ROW_H = 12;
/** A detector's span says where it listens, not where something transmits: a thin line is enough. */
const DETECTOR_ROW_H = 7;
const LANE_GAP = 12;
const TOP = 34;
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

/** One system of each kind, and several, in a sentence. */
const NOUNS: Record<SpectrumKind, [one: string, many: string]> = {
  link: ["drone", "drones"],
  jammer: ["jammer", "jammers"],
  radar: ["radar", "radars"],
  detector: ["RF detector", "RF detectors"],
  unstated: ["system of unstated use", "systems of unstated use"],
  antijam: ["anti-jam antenna", "anti-jam antennas"],
};

/** A small shield glyph centred on `cx`, top at `top`: protection, not emission. */
function shieldPath(cx: number, top: number): string {
  return `M ${cx} ${top} l 4 1.6 v 3 c 0 2.6 -1.7 4.4 -4 5.4 c -2.3 -1 -4 -2.8 -4 -5.4 v -3 z`;
}

export interface SpectrumChartProps {
  entries: SpectrumEntry[];
  focus?: string | undefined;
  onSelect?: (systemId: string) => void;
}

const spanOf = (e: SpectrumEntry) => [Math.min(...e.freqMHz!), Math.max(...e.freqMHz!)] as const;

/** Greedy sub-row packing so overlapping spans in one lane stay readable. */
function pack(entries: SpectrumEntry[]): SpectrumEntry[][] {
  const rows: SpectrumEntry[][] = [];
  const ends: number[] = [];
  for (const e of [...entries].sort((a, b) => spanOf(a)[0] - spanOf(b)[0])) {
    const [lo, hi] = spanOf(e);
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

/** "2 jammers, 6 RF detectors", in the order of the lanes. */
function inWords(entries: Iterable<SpectrumEntry>): string {
  const counts = systemsByKind(entries);
  return LANES.flatMap(({ kind }) => {
    const n = counts.get(kind);
    return n ? [`${n} ${NOUNS[kind][n === 1 ? 0 : 1]}`] : [];
  }).join(", ");
}

/** What a mouse click does, for the keyboard. */
const pressable = (act: () => void) => ({
  tabIndex: 0,
  onClick: act,
  onKeyDown: (ev: KeyboardEvent) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();
    act();
  },
});

export function SpectrumChart({ entries, focus, onSelect }: SpectrumChartProps) {
  const plottable = useMemo(() => entries.filter((e) => e.freqMHz && !e.fiber), [entries]);
  const groups = useMemo(() => bandGroups(entries), [entries]);
  const shared = useMemo(
    () => (focus ? overlapping(plottable, focus) : new Set<SpectrumEntry>()),
    [plottable, focus],
  );
  const [pointer, setPointer] = useState<number>();
  const [opened, setOpened] = useState<string>();
  if (!plottable.length && !groups.length) {
    return <p className="text-sm text-muted-foreground">No frequency data to plot.</p>;
  }

  const [lo, hi] = chartDomain(entries.filter((e) => !e.fiber));
  const logLo = Math.log10(lo);
  const logHi = Math.log10(hi);
  const plotW = WIDTH - GUTTER - PAD_RIGHT;
  const xOf = (mhz: number) =>
    GUTTER + ((Math.log10(Math.min(Math.max(mhz, lo), hi)) - logLo) / (logHi - logLo)) * plotW;

  let y = TOP;
  const laid = LANES.map((lane) => {
    const top = y;
    const rows = pack(plottable.filter((e) => e.kind === lane.kind));
    const named = groups.filter((g) => g.kind === lane.kind);
    const rowH = lane.kind === "detector" ? DETECTOR_ROW_H : ROW_H;
    const namedTop = top + rows.length * rowH;
    y += Math.max(ROW_H, rows.length * rowH + (named.length ? ROW_H : 0)) + LANE_GAP;
    return { ...lane, top, rows, rowH, named, namedTop };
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
  const columns = bandColumns([lo, hi]);

  const gnss: [number, number] = [1500, 1620];
  const gnssX = xOf(gnss[0]);
  const gnssW = xOf(gnss[1]) - gnssX;
  const gnssVisible = gnss[1] > lo && gnss[0] < hi;
  const protecting = plottable.filter(
    (e) => e.kind === "antijam" && e.freqMHz && intersectBands(e.freqMHz!, gnss),
  );

  const own = plottable.filter((e) => e.systemId === focus && e.kind !== "antijam");
  const focusName = entries.find((e) => e.systemId === focus)?.system;

  const readPointer = (ev: PointerEvent<SVGSVGElement>) => {
    const box = ev.currentTarget.getBoundingClientRect();
    const at = box.width ? ((ev.clientX - box.left) / box.width) * WIDTH : 0;
    if (at < GUTTER || at > WIDTH - PAD_RIGHT) return setPointer(undefined);
    setPointer(10 ** (logLo + ((at - GUTTER) / plotW) * (logHi - logLo)));
  };
  const under = pointer === undefined ? [] : entriesAt(plottable, pointer);
  const pointed = columns.find(
    (c) => pointer !== undefined && pointer >= c.minMHz && pointer < c.maxMHz,
  );

  const keyOf = (g: BandGroup) => `${g.kind}|${g.band.id}`;
  const openGroup = groups.find((g) => keyOf(g) === opened);

  return (
    <div>
      <div className="overflow-x-auto">
        <div className="min-w-[720px]">
          <svg
            viewBox={`0 0 ${WIDTH} ${height}`}
            className="h-auto w-full font-mono"
            role="group"
            aria-label="Spectrum band chart"
            onPointerMove={readPointer}
            onPointerLeave={() => setPointer(undefined)}
          >
            {/* The radar bands by letter, every other one tinted. */}
            {columns.map((c, i) => {
              const x = xOf(c.minMHz);
              const w = xOf(c.maxMHz) - x;
              return (
                <g key={c.id} className="text-muted-foreground" aria-hidden>
                  {i % 2 === 0 && (
                    <rect
                      x={x}
                      y={TOP - 6}
                      width={w}
                      height={axisY - TOP + 6}
                      fill="currentColor"
                      opacity={0.05}
                    />
                  )}
                  {w >= 18 && (
                    <text
                      x={x + w / 2}
                      y={TOP - 11}
                      textAnchor="middle"
                      fontSize={9}
                      fill="currentColor"
                    >
                      {c.id}
                    </text>
                  )}
                </g>
              );
            })}

            {/* GNSS: every airframe depends on it, and jammers target it first. */}
            {gnssVisible && (
              <rect
                x={gnssX}
                y={0}
                width={gnssW}
                height={axisY}
                className="text-muted-foreground"
                fill="currentColor"
                opacity={0.1}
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

            {/* Where the system in focus has a frequency, through every lane. */}
            {own.map((e, i) => {
              const [a, b] = spanOf(e);
              return (
                <rect
                  key={i}
                  x={xOf(a) - 1}
                  y={TOP - 6}
                  width={xOf(b) - xOf(a) + 2}
                  height={axisY - TOP + 6}
                  className="text-foreground"
                  fill="currentColor"
                  opacity={0.08}
                  aria-hidden
                />
              );
            })}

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
                    const [start, end] = spanOf(e);
                    const x = xOf(start);
                    const w = Math.max(2, xOf(end) - x);
                    const overlaps = shared.has(e);
                    const dim = focus && focus !== e.systemId && !overlaps;
                    const range = `${formatMHz(start)}${end !== start ? `–${formatMHz(end)}` : ""}`;
                    // A detector may listen wholly outside the window: an arrow, and no bar at the edge.
                    const outside = end < lo || start > hi;
                    const barH = lane.rowH - 3;
                    const label = `${e.system} · ${e.label} · ${range}${outside ? " · outside the chart" : ""}${
                      overlaps ? ` · shares a frequency with ${focusName}` : ""
                    }`;
                    const rowY = lane.top + rowIndex * lane.rowH;
                    const quiet = lane.kind === "detector" && focus !== e.systemId && !overlaps;
                    return (
                      <g
                        key={`${lane.kind}-${rowIndex}-${i}`}
                        role={onSelect ? "button" : "img"}
                        aria-label={label}
                        {...(onSelect ? { "aria-pressed": focus === e.systemId } : {})}
                        className={`${lane.cls} ${dim ? "opacity-25" : ""} ${
                          onSelect ? "cursor-pointer" : ""
                        }`}
                        {...(onSelect ? pressable(() => onSelect(e.systemId)) : {})}
                      >
                        <title>{label}</title>
                        {!outside && (
                          <rect
                            x={x}
                            y={rowY}
                            width={w}
                            height={barH}
                            rx={1.5}
                            fill="currentColor"
                            opacity={quiet ? 0.4 : 0.75}
                            {...(focus === e.systemId
                              ? { className: "stroke-foreground", strokeWidth: 1.5 }
                              : overlaps
                                ? { stroke: "currentColor", strokeWidth: 1.5 }
                                : {})}
                          />
                        )}
                        {/* The span goes on past an edge of the window. */}
                        {start < lo && (
                          <path
                            d={`M ${GUTTER - 2} ${rowY} v ${barH} l -5 ${-barH / 2} z`}
                            fill="currentColor"
                          />
                        )}
                        {end > hi && (
                          <path
                            d={`M ${WIDTH - PAD_RIGHT + 2} ${rowY} v ${barH} l 5 ${-barH / 2} z`}
                            fill="currentColor"
                          />
                        )}
                      </g>
                    );
                  }),
                )}
                {lane.named.map((g) => {
                  const x = xOf(g.band.minMHz) + 1;
                  const w = Math.max(6, xOf(g.band.maxMHz) - x - 1);
                  const names = g.systems.map((s) => s.name).join(", ");
                  const label = `${ieeeLabel(g.band.id)} band, no frequency on record: ${names}`;
                  const dim = focus && !g.systems.some((s) => s.id === focus);
                  const act = () =>
                    g.systems.length === 1 && onSelect
                      ? onSelect(g.systems[0]!.id)
                      : setOpened(opened === keyOf(g) ? undefined : keyOf(g));
                  return (
                    <g
                      key={keyOf(g)}
                      role="button"
                      aria-label={label}
                      className={`${lane.cls} cursor-pointer ${dim ? "opacity-25" : ""}`}
                      {...(g.systems.length > 1 ? { "aria-expanded": opened === keyOf(g) } : {})}
                      {...pressable(act)}
                    >
                      <title>{label}</title>
                      <rect
                        x={x}
                        y={lane.namedTop}
                        width={w}
                        height={ROW_H - 2}
                        rx={1.5}
                        fill="currentColor"
                        fillOpacity={0.08}
                        stroke="currentColor"
                        strokeOpacity={0.8}
                        strokeDasharray="3 2"
                      />
                      <text
                        x={x + w / 2}
                        y={lane.namedTop + 7.8}
                        textAnchor="middle"
                        fontSize={8}
                        fill="currentColor"
                      >
                        {g.systems.length}
                      </text>
                    </g>
                  );
                })}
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
            {pointer !== undefined && (
              <line
                x1={xOf(pointer)}
                x2={xOf(pointer)}
                y1={TOP - 6}
                y2={axisY}
                className="pointer-events-none text-foreground"
                stroke="currentColor"
                strokeOpacity={0.6}
                aria-hidden
              />
            )}
          </svg>
        </div>
      </div>
      <p
        className="mt-1 min-h-5 text-xs text-foreground"
        data-testid="spectrum-readout"
        // The sentence on a selected system is read out; the figures under a moving pointer are not.
        aria-live={pointer === undefined ? "polite" : "off"}
      >
        {pointer !== undefined ? (
          <>
            <span className="font-mono tabular-nums">{formatMHz(pointer)}</span>
            {pointed && ` · ${ieeeLabel(pointed.id)}`} · {inWords(under) || "nothing on record"}
          </>
        ) : focus && focusName && own.length ? (
          shared.size ? (
            `${focusName} shares a recorded frequency with ${inWords(shared)}. Whether they disturb each other also takes power, distance and timing, which are not on record.`
          ) : (
            `No other system on record shares a frequency with ${focusName}.`
          )
        ) : (
          "Point at the chart to read a frequency."
        )}
      </p>
      {openGroup && (
        <div className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <span className="mr-1">{ieeeLabel(openGroup.band.id)} band, no frequency:</span>
          {openGroup.systems.map((s) => (
            <FilterChip key={s.id} pressed={s.id === focus} onClick={() => onSelect?.(s.id)}>
              {s.name}
            </FilterChip>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
        {LANES.map((l) => (
          <span key={l.kind} className="inline-flex items-center gap-1.5">
            <span className={`inline-block size-2 bg-current ${l.cls}`} aria-hidden />
            {l.label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2 w-4 border border-dashed border-current" aria-hidden />
          Band named, no frequency
        </span>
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
