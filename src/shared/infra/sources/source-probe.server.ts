/** Probe fetches for sources the system turned off, so one that answers again is re-enabled. */

import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { collectSource } from "@/shared/infra/ingest/auto-ingest";
import { afterProbe, probeDue } from "@/entities/source/health";
import type { SourceFetchEntry } from "./fetch-log.server";
import type { MonitoredSource } from "@/entities/source/types";
import type { DispatchRepository, SourceRepository } from "@/shared/contracts/repository";
import type { Fetcher } from "@/shared/infra/ingest/collect";
import type { AutonomyEventInput } from "@/shared/infra/autonomy/ledger.server";
import { serverCollectOptions } from "./collect-options.server";

/** Probes per sync. Two a run keeps the cost of the weekly check to a trickle beside the list. */
export const PROBES_PER_RUN = 2;

export interface ProbeDeps {
  sources: Pick<SourceRepository, "list" | "update">;
  dispatches: DispatchRepository;
  fetcher: Fetcher;
  record: (entry: SourceFetchEntry) => Promise<void>;
  recordEvent: (input: AutonomyEventInput) => Promise<unknown>;
}

/**
 * One probe fetch for up to PROBES_PER_RUN sources the system turned off (see probeDue). It runs
 * the same collection as the normal path, so posts it finds are stored like any others. A probe
 * that finds posts re-enables the source and writes one ledger event; a failed one only counts.
 * Returns how many were probed. Never throws: a probe must not change the sync's own result.
 */
export async function runSourceProbes(deps: ProbeDeps, now = Date.now()): Promise<number> {
  if (!autonomySwitchEnabled("source_probe")) return 0;
  let due: MonitoredSource[];
  try {
    due = deps.sources
      .list()
      .filter((s) => s.platform !== "X" && probeDue(s, now))
      .slice(0, PROBES_PER_RUN);
  } catch (e) {
    console.error("[sources:probe] could not list sources", e);
    return 0;
  }
  for (const s of due) {
    let ok = false;
    let fetched = 0;
    let duplicates = 0;
    let error: string | undefined;
    try {
      const c = await collectSource(s, deps.fetcher, deps.dispatches, serverCollectOptions());
      fetched = c.fetched;
      duplicates = c.duplicates;
      error = c.error;
      ok = !c.error && c.fetched > 0;
    } catch (e) {
      // A thrown probe is a failed probe: left uncounted, it would be retried on every tick.
      error = e instanceof Error ? e.message : String(e);
    }
    try {
      const at = new Date(now).toISOString();
      deps.sources.update(s.id, {
        lastFetched: at,
        lastError: error,
        ...afterProbe(s, ok, now),
        ...(ok ? { lastPostAt: at } : {}),
      });
      void deps.record({
        sourceId: s.id,
        ok,
        fetched,
        duplicates,
        error: error ?? (ok ? undefined : "probe found no posts"),
      });
      if (ok)
        await deps.recordEvent({
          action: "source_reenabled",
          actor: "sources:probe",
          actorKind: "system",
          targetCollection: "sources",
          targetId: s.id,
          before: { autoSync: false, disabledReason: s.disabledReason },
          after: { autoSync: true },
          reason: `weekly probe fetched ${fetched} post(s)`,
          reversible: true,
        });
    } catch (e) {
      console.error(`[sources:probe] could not record probe of ${s.id}`, e);
    }
  }
  return due.length;
}
