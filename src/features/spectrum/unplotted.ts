import { unplottableEntries, type SpectrumEntry } from "@/entities/normalization/spectrum-bands";

export interface UnplottedSystem {
  systemId: string;
  system: string;
  /** Bands of the system with no recorded frequency. */
  bands: number;
  /** Every one of them is a link of the system's own, not a jammer's, a radar's or an unstated use. */
  ownLinks: boolean;
  /** The system carries an anti-jam antenna row that has no frequency (an antenna, not a link). */
  antijam: boolean;
}

/** One entry per system for what the chart cannot place, in the order the systems first appear. */
export function unplottedSystems(entries: SpectrumEntry[]): UnplottedSystem[] {
  const bySystem = new Map<string, UnplottedSystem>();
  for (const e of unplottableEntries(entries)) {
    const item = bySystem.get(e.systemId) ?? {
      systemId: e.systemId,
      system: e.system,
      bands: 0,
      ownLinks: true,
      antijam: false,
    };
    if (e.kind === "antijam") item.antijam = true;
    else {
      item.bands += 1;
      if (e.kind !== "link") item.ownLinks = false;
    }
    bySystem.set(e.systemId, item);
  }
  return [...bySystem.values()];
}

/** What the system lacks, in words: never a bare multiplier, which reads as several systems. */
export function unplottedLabel(s: UnplottedSystem): string {
  const parts: string[] = [];
  const noun = s.ownLinks ? "link" : "band";
  if (s.bands > 0) parts.push(`${s.bands} ${noun}${s.bands === 1 ? "" : "s"} without a frequency`);
  if (s.antijam) parts.push("anti-jam antenna");
  return `${s.system}: ${parts.join(", ")}`;
}
