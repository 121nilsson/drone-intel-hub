import { rfBandKey, rfBandKind } from "@/entities/normalization/rf-band";
import { rfBandLabel } from "@/shared/ui/format";

/**
 * The RF band filter's choices from the bands as stored. Spellings that differ only in case or
 * separators are one choice, shown in readable form; what is not a band of the spectrum (an
 * antenna, a cellular or satellite network, a fibre tether) goes in its own group, most
 * frequent first. The choice's value is its label: the repository folds both sides the same way,
 * so a link written with the stored spelling still filters.
 */
export interface BandChoices {
  bands: string[];
  notBands: string[];
}

export function bandChoices(raws: Iterable<string | undefined | null>): BandChoices {
  const byKey = new Map<string, { spellings: Map<string, number>; total: number; band: boolean }>();
  for (const raw of raws) {
    const text = raw?.trim();
    if (!text) continue;
    const key = rfBandKey(text);
    if (!key) continue;
    const entry = byKey.get(key) ?? {
      spellings: new Map<string, number>(),
      total: 0,
      band: rfBandKind(text) === "band",
    };
    const label = rfBandLabel(text);
    entry.spellings.set(label, (entry.spellings.get(label) ?? 0) + 1);
    entry.total++;
    byKey.set(key, entry);
  }
  const choices = [...byKey.values()].map((e) => ({
    // The most common spelling names the choice; equal ones fall back to alphabetical.
    label: [...e.spellings.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0]![0],
    total: e.total,
    band: e.band,
  }));
  const order = (a: { label: string; total: number }, b: { label: string; total: number }) =>
    b.total - a.total || a.label.localeCompare(b.label);
  return {
    bands: choices
      .filter((c) => c.band)
      .sort(order)
      .map((c) => c.label),
    notBands: choices
      .filter((c) => !c.band)
      .sort(order)
      .map((c) => c.label),
  };
}
