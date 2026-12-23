import type { MonitoredSource } from "@/entities/source/types";

/** How the monitored sources stand now, from what each one stores about its last fetch. */
export interface SourceStanding {
  total: number;
  /** Still collected from, and its last fetch failed. */
  failing: number;
  /** Not collected from: no scheduled fetch. */
  off: number;
  /** Of those, the ones the system turned off and gave a reason for. */
  offBySystem: number;
}

export function sourceStanding(sources: readonly MonitoredSource[]): SourceStanding {
  const off = sources.filter((s) => s.autoSync === false);
  return {
    total: sources.length,
    failing: sources.filter((s) => s.autoSync !== false && s.lastError).length,
    off: off.length,
    offBySystem: off.filter((s) => s.disabledReason).length,
  };
}
