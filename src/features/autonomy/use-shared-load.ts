import { useCallback, useEffect, useState } from "react";

/**
 * One reading per key for the whole page. The overview at the top of the Autonomy page and the
 * panel it summarises read the same answer, and a reload in one (a path released, say) reaches
 * every reader of that key, so the page never shows two readings of one measurement.
 */
interface Entry {
  data: unknown;
  error: string | null;
  pending: Promise<void> | null;
  /** The fetch the readers use now. Services swap after hydration; a new one reads again. */
  source: () => Promise<unknown>;
  /** Readers mounted now; the reading is dropped when the last one leaves. */
  readers: number;
}

const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

const notify = (key: string) => listeners.get(key)?.forEach((l) => l());

function load(key: string, entry: Entry): void {
  if (entry.pending) return;
  const source = entry.source;
  entry.pending = source()
    .then(
      (data) => {
        entry.data = data;
        entry.error = null;
      },
      (e: unknown) => {
        entry.error = e instanceof Error ? e.message : String(e);
      },
    )
    .finally(() => {
      entry.pending = null;
      // The source changed while this was in flight: what came back is the old one's answer.
      if (entry.source !== source && entry.readers > 0) return load(key, entry);
      // The next visit reads afresh rather than showing what this one read.
      if (entry.readers === 0 && entries.get(key) === entry) entries.delete(key);
      notify(key);
    });
}

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  /** Asks again for every reader of the key; what is shown stays until the new answer arrives. */
  reload: () => void;
}

/** `fetch` must be stable (a module function, or wrapped in useCallback). */
export function useShared<T>(key: string, fetch: () => Promise<T>): Loaded<T> {
  const [, setVersion] = useState(0);
  useEffect(() => {
    let entry = entries.get(key);
    if (!entry) {
      entry = { data: null, error: null, pending: null, source: fetch, readers: 0 };
      entries.set(key, entry);
    }
    const own = entry;
    own.readers++;
    const listener = () => setVersion((v) => v + 1);
    const set = listeners.get(key) ?? new Set<() => void>();
    set.add(listener);
    listeners.set(key, set);
    if (own.source !== fetch) {
      own.source = fetch;
      load(key, own);
    } else if (own.data === null && !own.error) load(key, own);
    else listener();
    return () => {
      set.delete(listener);
      own.readers--;
      if (own.readers === 0 && !own.pending && entries.get(key) === own) entries.delete(key);
    };
  }, [key, fetch]);
  const reload = useCallback(() => {
    const entry = entries.get(key);
    if (entry) load(key, entry);
  }, [key]);
  const entry = entries.get(key);
  return { data: (entry?.data as T | undefined) ?? null, error: entry?.error ?? null, reload };
}
