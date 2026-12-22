import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { IncidentOverview, IncidentPeriod } from "@/shared/contracts/incidents";
import { fetchIncidents } from "./incidents.functions";

/**
 * The incidents of a period, fetched once for every panel that shows them. An answer is asked for
 * again when a panel mounts and the last one is older than this; the one at hand stays on screen
 * meanwhile. Nothing is refreshed under an open page: the briefing's summary is keyed by what it
 * was written from.
 */
const FRESH_MS = 120_000;

export interface IncidentsState {
  /** "failed" with `data` is an older answer whose refresh failed: show both. */
  status: "loading" | "ready" | "failed";
  data?: IncidentOverview;
  error?: string;
}

const LOADING: IncidentsState = { status: "loading" };

interface Entry {
  state: IncidentsState;
  at: number;
  running: boolean;
}

const entries = new Map<IncidentPeriod, Entry>();
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

function put(days: IncidentPeriod, entry: Entry) {
  entries.set(days, entry);
  for (const f of listeners) f();
}

async function load(days: IncidentPeriod, force = false): Promise<void> {
  const known = entries.get(days);
  if (known?.running) return;
  const before = known?.state.data;
  if (!force && before && known.state.status === "ready" && Date.now() - known.at < FRESH_MS)
    return;
  // An answer at hand stays; after a failure the panel shows that it is trying again.
  put(days, {
    state: before ? { status: "ready", data: before } : LOADING,
    at: known?.at ?? 0,
    running: true,
  });
  try {
    const data = await fetchIncidents({ data: { days } });
    put(days, { state: { status: "ready", data }, at: Date.now(), running: false });
  } catch (e) {
    console.error("[incidents] could not be loaded", e);
    const error = e instanceof Error ? e.message : String(e);
    put(days, {
      state: { status: "failed", error, ...(before ? { data: before } : {}) },
      at: Date.now(),
      running: false,
    });
  }
}

/** The incidents of the last `days` days. Loading on the server and while the page hydrates. */
export function useIncidents(days: IncidentPeriod): IncidentsState & { retry: () => void } {
  const state = useSyncExternalStore(
    subscribe,
    () => entries.get(days)?.state ?? LOADING,
    () => LOADING,
  );
  useEffect(() => void load(days), [days]);
  const retry = useCallback(() => void load(days, true), [days]);
  return { ...state, retry };
}

/** Empties the client cache; for tests. */
export const forgetIncidents = (): void => {
  entries.clear();
};
