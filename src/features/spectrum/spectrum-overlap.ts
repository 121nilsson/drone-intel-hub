import { IEEE_BANDS, type FrequencyBandDefinition } from "@/entities/normalization/bands";
import { intersectBands } from "@/entities/normalization/rf";
import type { SpectrumEntry, SpectrumKind } from "@/entities/normalization/spectrum-bands";

export interface BandGroup {
  kind: SpectrumKind;
  band: FrequencyBandDefinition;
  /** Each system once, in the order they first appear. */
  systems: Array<{ id: string; name: string }>;
}

/**
 * The systems whose reports name a radar band and no frequency, by use and band. One that has a
 * frequency for the same use in that band is drawn there already.
 */
export function bandGroups(entries: SpectrumEntry[]): BandGroup[] {
  const groups = new Map<string, BandGroup>();
  for (const e of entries) {
    if (e.freqMHz || e.fiber || e.kind === "antijam") continue;
    for (const id of e.ieeeBands ?? []) {
      const band = IEEE_BANDS.find((b) => b.id === id);
      if (!band) continue;
      const placed = entries.some(
        (o) =>
          o.systemId === e.systemId &&
          o.kind === e.kind &&
          !!o.freqMHz &&
          !!intersectBands(o.freqMHz, [band.minMHz, band.maxMHz]),
      );
      if (placed) continue;
      const key = `${e.kind}|${id}`;
      const group = groups.get(key) ?? { kind: e.kind, band, systems: [] };
      if (!group.systems.some((s) => s.id === e.systemId))
        group.systems.push({ id: e.systemId, name: e.system });
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

/** The entries of other systems with a frequency that one of the system's own bands also covers. */
export function overlapping(entries: SpectrumEntry[], systemId: string): Set<SpectrumEntry> {
  // Its anti-jam antenna protects a receiver and is no frequency it sends on.
  const own = entries.filter((e) => e.systemId === systemId && e.freqMHz && e.kind !== "antijam");
  return new Set(
    entries.filter(
      (e) =>
        e.systemId !== systemId &&
        e.kind !== "antijam" &&
        !!e.freqMHz &&
        own.some((o) => intersectBands(o.freqMHz!, e.freqMHz!)),
    ),
  );
}

/** How many systems of each use the entries come from. */
export function systemsByKind(entries: Iterable<SpectrumEntry>): Map<SpectrumKind, number> {
  const systems = new Map<SpectrumKind, Set<string>>();
  for (const e of entries) systems.set(e.kind, (systems.get(e.kind) ?? new Set()).add(e.systemId));
  return new Map([...systems].map(([kind, ids]) => [kind, ids.size]));
}

/** A single frequency has no width, so the pointer finds it within this share of it. */
const NEAR = 0.015;

/** The entries with a frequency at this point of the axis. */
export function entriesAt(entries: SpectrumEntry[], mhz: number): SpectrumEntry[] {
  return entries.filter(
    (e) =>
      e.kind !== "antijam" &&
      !!e.freqMHz &&
      Math.min(...e.freqMHz) <= mhz * (1 + NEAR) &&
      Math.max(...e.freqMHz) >= mhz * (1 - NEAR),
  );
}
