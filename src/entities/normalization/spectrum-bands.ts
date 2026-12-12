import type { Drone, RFLink } from "@/entities/drone/types";
import { intersectBands, linkIsFiber } from "./rf";

/** Operational segments shown on the spectrum strip (MHz). Data, not a closed type. */
export interface SpectrumSegment {
  id: string;
  label: string;
  use: string;
  range: [number, number];
}

export const SPECTRUM_SEGMENTS: SpectrumSegment[] = [
  { id: "uhf", label: "300–500 MHz", use: "UHF telemetry / 433", range: [300, 500] },
  { id: "fpv", label: "700–1050 MHz", use: "Tactical FPV control", range: [700, 1050] },
  { id: "lband", label: "1.1–1.4 GHz", use: "Long-range video", range: [1100, 1400] },
  { id: "gnss", label: "1.5–1.6 GHz", use: "GNSS navigation", range: [1500, 1620] },
  { id: "s", label: "2.4 GHz", use: "ISM control / Wi-Fi", range: [2400, 2500] },
  { id: "c", label: "4–8 GHz", use: "5.8 video · C-band radar", range: [4000, 8000] },
  { id: "x", label: "8–12 GHz", use: "X-band C-UAS radar", range: [8000, 12000] },
  { id: "ku", label: "12–18 GHz", use: "Ku fire-control radar", range: [12000, 18000] },
];

export type SpectrumKind = "link" | "jammer" | "radar" | "detector" | "antijam";

export interface SpectrumEntry {
  systemId: string;
  system: string;
  kind: SpectrumKind;
  label: string;
  role: string;
  freqMHz?: [number, number];
  fiber?: boolean;
}

const JAM = /jam|\bew\b|рэб|глуш|suppress|spoof|подав/i;
const RADAR = /radar|рлс|\brls\b/i;
const DETECT = /detector|direction.?find|\bdf\b|passive|listen/i;

export function classifyLink(r: RFLink): SpectrumKind {
  const t = [r.band, r.notes, r.tacticalTag].filter(Boolean).join(" ");
  if (RADAR.test(t)) return "radar";
  if (JAM.test(t) && r.role !== "antijam") return "jammer";
  if (DETECT.test(t)) return "detector";
  return "link";
}

export function spectrumEntries(drones: Drone[]): SpectrumEntry[] {
  const out: SpectrumEntry[] = [];
  const seen = new Set<string>();
  for (const d of drones)
    for (const r of d.rf) {
      const fiber = linkIsFiber(r);
      const entry: SpectrumEntry = {
        systemId: d.id,
        system: d.name,
        // Anti-jam is protection, not a transmitter: it gets its own kind instead of being dropped.
        kind: fiber ? "link" : r.role === "antijam" ? "antijam" : classifyLink(r),
        label: r.band,
        role: fiber ? "tether" : r.role,
        ...(r.freqMHz ? { freqMHz: r.freqMHz } : {}),
        ...(fiber ? { fiber: true } : {}),
      };
      // One system can repeat the same link; counting it twice would inflate every band it touches.
      const key = [
        entry.systemId,
        entry.kind,
        entry.role,
        entry.label,
        entry.freqMHz ? entry.freqMHz.join("-") : "",
      ].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
  return out;
}

/** Jammers whose recorded range intersects the link's range. */
export function coveringJammers(link: SpectrumEntry, jammers: SpectrumEntry[]): SpectrumEntry[] {
  if (!link.freqMHz) return [];
  return jammers.filter((j) => j.freqMHz && intersectBands(link.freqMHz!, j.freqMHz));
}

export interface BandCoverage {
  /** Length of the segment the entries cover, after merging overlaps. */
  coveredMHz: number;
  /** `coveredMHz` as a fraction of the segment, 0-1. */
  fraction: number;
  /** Most spans overlapping at one frequency: high means redundant cover, not wide cover. */
  peak: number;
}

/** How much of `range` the entries' ranges cover together, and how thick the overlap gets. */
export function coverage(entries: SpectrumEntry[], range: [number, number]): BandCoverage {
  const lo = Math.min(range[0], range[1]);
  const hi = Math.max(range[0], range[1]);
  const spans = entries
    .filter((e) => e.freqMHz)
    .map((e) => {
      const a = Math.max(lo, Math.min(e.freqMHz![0], e.freqMHz![1]));
      const b = Math.min(hi, Math.max(e.freqMHz![0], e.freqMHz![1]));
      return [a, b] as [number, number];
    })
    .filter(([a, b]) => a < b);
  const merged: Array<[number, number]> = [];
  for (const span of [...spans].sort((p, q) => p[0] - q[0])) {
    const last = merged[merged.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push([span[0], span[1]]);
  }
  const coveredMHz = merged.reduce((n, [a, b]) => n + (b - a), 0);
  // Sweep for the busiest point. An end is processed before a start at the same frequency,
  // so touching ranges do not read as an overlap.
  const events = spans.flatMap(([a, b]) => [
    { at: a, delta: 1 },
    { at: b, delta: -1 },
  ]);
  events.sort((p, q) => p.at - q.at || p.delta - q.delta);
  let live = 0;
  let peak = 0;
  for (const e of events) {
    live += e.delta;
    peak = Math.max(peak, live);
  }
  const span = hi - lo;
  return { coveredMHz, fraction: span > 0 ? coveredMHz / span : 0, peak };
}

export interface SegmentStatus {
  segment: SpectrumSegment;
  links: SpectrumEntry[];
  jammers: SpectrumEntry[];
  radars: SpectrumEntry[];
  detectors: SpectrumEntry[];
  /** Anti-jam / CRPA entries that protect this band. */
  protection: SpectrumEntry[];
  /** Drone links in this segment that no recorded jammer range covers. */
  linkGaps: SpectrumEntry[];
  /** Some link in this segment has no recorded jammer cover. */
  evasionGap: boolean;
  /** How much of the segment jammers and radars cover, and how thick the overlap is. */
  jammerCoverage: BandCoverage;
  radarCoverage: BandCoverage;
}

const hits = (e: SpectrumEntry, s: SpectrumSegment) =>
  !!e.freqMHz && !!intersectBands(e.freqMHz, s.range);

/**
 * An anti-jam row (role "antijam": a CRPA, Kometa, "anti-jam" in the report, see `inferRole`)
 * protects satellite navigation by definition, so it counts for the GNSS segment whether or not a
 * frequency was recorded. In any other segment it counts only by a recorded frequency.
 */
function protects(e: SpectrumEntry, segment: SpectrumSegment): boolean {
  if (e.kind !== "antijam") return false;
  if (segment.id === "gnss" && !e.freqMHz) return true;
  return hits(e, segment);
}

export function segmentStatus(entries: SpectrumEntry[]): SegmentStatus[] {
  return SPECTRUM_SEGMENTS.map((segment) => {
    const inSeg = entries.filter((e) => hits(e, segment));
    const links = inSeg.filter((e) => e.kind === "link");
    const jammers = inSeg.filter((e) => e.kind === "jammer");
    const radars = inSeg.filter((e) => e.kind === "radar");
    // Per link, not per segment: a jammer elsewhere in the band does not cover this link.
    const linkGaps = links.filter(
      (link) =>
        !!link.freqMHz &&
        coveringJammers(
          link,
          jammers.filter((j) => j.systemId !== link.systemId),
        ).length === 0,
    );
    return {
      segment,
      links,
      jammers,
      radars,
      detectors: inSeg.filter((e) => e.kind === "detector"),
      protection: entries.filter((e) => protects(e, segment)),
      linkGaps,
      evasionGap: linkGaps.length > 0,
      jammerCoverage: coverage(jammers, segment.range),
      radarCoverage: coverage(radars, segment.range),
    };
  });
}

/** Entries the chart cannot place: no recorded frequency, and not a fiber tether. */
export function unplottableEntries(entries: SpectrumEntry[]): SpectrumEntry[] {
  return entries.filter((e) => !e.freqMHz && !e.fiber);
}

/** Fiber-tethered entries: no RF control link, so radio jamming does not apply to them. */
export function fiberEntries(entries: SpectrumEntry[]): SpectrumEntry[] {
  return entries.filter((e) => e.fiber);
}

export type Exposure = "jammed" | "evades" | "fiber" | "unknown";

export interface SystemExposure {
  link: SpectrumEntry;
  exposure: Exposure;
  by: string[];
}

/** How each link of `drone` fares against every recorded jammer. */
export function linkExposure(drone: Drone, entries: SpectrumEntry[]): SystemExposure[] {
  const jammers = entries.filter((e) => e.kind === "jammer" && e.systemId !== drone.id);
  return entries
    .filter((e) => e.systemId === drone.id && e.kind === "link")
    .map((link) => {
      if (link.fiber) return { link, exposure: "fiber" as const, by: [] };
      if (!link.freqMHz) return { link, exposure: "unknown" as const, by: [] };
      const by = [...new Set(coveringJammers(link, jammers).map((j) => j.system))];
      return { link, exposure: by.length ? ("jammed" as const) : ("evades" as const), by };
    });
}

/** Systems that operate radars; radars detect airframes regardless of drone RF silence. */
export function radarSystems(entries: SpectrumEntry[]): string[] {
  return [...new Set(entries.filter((e) => e.kind === "radar").map((e) => e.system))];
}
