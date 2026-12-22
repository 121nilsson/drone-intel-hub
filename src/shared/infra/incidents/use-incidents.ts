import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { IncidentOverview, IncidentPeriod } from "@/shared/contracts/incidents";
import { fetchIncidents } from "./incidents.functions";

/**
 * The incidents of a period, fetched once for every panel that shows them. An answer is asked for
 * again when a panel mounts and the last one is older than this; the one at hand stays on screen
 * meanwhile, and `refreshing` says that a newer one is on its way. Nothing is refreshed on a timer.
 */
const FRESH_MS = 120_000;
/** How long the server may still answer from before a change made here (its own cache's life). */
const SERVER_CACHE_MS = 60_000;

export interface IncidentsState {
  /** "failed" with `data` is an older answer whose refresh failed: show both. */
  status: "loading" | "ready" | "failed";
  data?: IncidentOverview;
  error?: string;
}

const LOADING: IncidentsState = { status: "loading" };

const EMPTY: Entry = { state: LOADING, at: 0, running: false };

interface Entry {
  state: IncidentsState;
  at: number;
  running: boolean;
}

const entries = new Map<IncidentPeriod, Entry>();
/** An answer that came before this is asked for again by the next panel, however new it is. */
let unsettledUntil = 0;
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
  const mine: Entry = {
    state: before ? { status: "ready", data: before } : LOADING,
    at: known?.at ?? 0,
    running: true,
  };
  put(days, mine);
  /** The cache was emptied meanwhile, so this answer may be from before the change. */
  const dropped = () => entries.get(days) !== mine;
  try {
    const data = await fetchIncidents({ data: { days } });
    if (dropped()) return;
    const at = Date.now() < unsettledUntil ? 0 : Date.now();
    put(days, { state: { status: "ready", data }, at, running: false });
  } catch (e) {
    if (dropped()) return;
    console.error("[incidents] could not be loaded", e);
    const error = e instanceof Error ? e.message : String(e);
    put(days, {
      state: { status: "failed", error, ...(before ? { data: before } : {}) },
      at: Date.now(),
      running: false,
    });
  }
}

export interface IncidentsResult extends IncidentsState {
  /** The data at hand may be replaced in a moment: wait with what should be done once. */
  refreshing: boolean;
  retry: () => void;
}

/** The incidents of the last `days` days. Loading on the server and while the page hydrates. */
export function useIncidents(days: IncidentPeriod): IncidentsResult {
  const { state, running } = useSyncExternalStore(
    subscribe,
    () => entries.get(days) ?? EMPTY,
    () => EMPTY,
  );
  // Until the first effect has run, nobody has looked at whether the answer at hand is too old.
  const [checked, setChecked] = useState<IncidentPeriod>();
  useEffect(() => {
    void load(days);
    setChecked(days);
  }, [days]);
  const retry = useCallback(() => void load(days, true), [days]);
  return { ...state, refreshing: running || checked !== days, retry };
}

/**
 * Drops every answer at hand after a change to what incidents are computed from. The server caches
 * for a minute more, so answers of that minute are not kept either. For a page that shows none.
 */
export const forgetIncidents = (): void => {
  entries.clear();
  unsettledUntil = Date.now() + SERVER_CACHE_MS;
};
