import type { SpectrumEntry } from "@/entities/normalization/spectrum-bands";

/** IEEE's span (30 MHz-40 GHz). Entries outside it are still drawn, clamped to the edge. */
export const SPECTRUM_DOMAIN: [number, number] = [30, 40_000];

/** The drawn frequency window: the data's own span, padded, clamped to `SPECTRUM_DOMAIN`. */
export function chartDomain(entries: SpectrumEntry[]): [number, number] {
  const freqs = entries.flatMap((e) => (e.freqMHz ? e.freqMHz : [])).filter((f) => f > 0);
  if (!freqs.length) return [300, 18_000];
  const lo = Math.max(SPECTRUM_DOMAIN[0], Math.min(...freqs) / 1.15);
  const hi = Math.min(SPECTRUM_DOMAIN[1], Math.max(...freqs) * 1.15);
  return [lo, hi];
}
