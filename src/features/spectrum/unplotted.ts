import { unplottableEntries, type SpectrumEntry } from "@/entities/normalization/spectrum-bands";

export interface UnplottedSystem {
  systemId: string;
  system: string;
  /** Radio links of the system with no recorded frequency. */
  links: number;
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
      links: 0,
      antijam: false,
    };
    if (e.kind === "antijam") item.antijam = true;
    else item.links += 1;
    bySystem.set(e.systemId, item);
  }
  return [...bySystem.values()];
}

/** What the system lacks, in words: never a bare multiplier, which reads as several systems. */
export function unplottedLabel(s: UnplottedSystem): string {
  const parts: string[] = [];
  if (s.links > 0) parts.push(`${s.links} link${s.links === 1 ? "" : "s"} without a frequency`);
  if (s.antijam) parts.push("anti-jam antenna");
  return `${s.system}: ${parts.join(", ")}`;
}
