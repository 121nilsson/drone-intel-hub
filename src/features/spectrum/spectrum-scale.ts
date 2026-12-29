import { IEEE_BANDS, type FrequencyBandDefinition } from "@/entities/normalization/bands";
import type { SpectrumEntry } from "@/entities/normalization/spectrum-bands";
import { bandGroups } from "./spectrum-overlap";

/** IEEE's span (30 MHz-40 GHz). Entries outside it are still drawn, clamped to the edge. */
export const SPECTRUM_DOMAIN: [number, number] = [30, 40_000];

/**
 * How far a band named by letter alone widens the window: VHF starts at 30 MHz, and drawing all of
 * it for one "VHF" would give a third of the chart to a stretch where nothing has a frequency.
 */
const NAMED_FLOOR = 100;

/**
 * The drawn frequency window: the data's own span, padded, clamped to `SPECTRUM_DOMAIN`. A detector
 * listens far outside what anything on record transmits on (5 MHz to 6 GHz), so detectors set the
 * window only when they are all there is.
 */
export function chartDomain(entries: SpectrumEntry[]): [number, number] {
  const spans = (list: SpectrumEntry[]) =>
    list.flatMap((e) => (e.freqMHz ? e.freqMHz : [])).filter((f) => f > 0);
  const senders = spans(entries.filter((e) => e.kind !== "detector"));
  const named = bandGroups(entries).flatMap((g) => [
    Math.max(NAMED_FLOOR, g.band.minMHz),
    g.band.maxMHz,
  ]);
  const stated = senders.length ? senders : spans(entries);
  if (!stated.length && !named.length) return [300, 18_000];
  const padded = stated.length ? [Math.min(...stated) / 1.15, Math.max(...stated) * 1.15] : [];
  return [
    Math.max(SPECTRUM_DOMAIN[0], Math.min(...padded, ...named)),
    Math.min(SPECTRUM_DOMAIN[1], Math.max(...padded, ...named)),
  ];
}

/** The IEEE radar bands inside the window, cut to it. */
export function bandColumns([lo, hi]: [number, number]): FrequencyBandDefinition[] {
  return IEEE_BANDS.filter((b) => b.minMHz < hi && b.maxMHz > lo).map((b) => ({
    ...b,
    minMHz: Math.max(b.minMHz, lo),
    maxMHz: Math.min(b.maxMHz, hi),
  }));
}

export function formatMHz(mhz: number): string {
  if (mhz >= 1000) return `${Number((mhz / 1000).toFixed(2))} GHz`;
  return `${Math.round(mhz)} MHz`;
}
