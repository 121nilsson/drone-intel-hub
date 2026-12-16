import { useEffect, useState } from "react";
import type { SyncState } from "@/shared/infra/sources/source-sync.functions";
import { isActive } from "./sources-work";

export function useSourceSyncState(stateFn: () => Promise<SyncState>) {
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  useEffect(() => {
    let stop = false;
    let lastClockUpdate = 0;
    const tick = () => {
      stateFn()
        .then((st) => {
          if (stop) return;
          // Active runs need every tick for stall detection and cache refresh. Idle pages
          // still update relative dates, expired pauses and stale counts once a minute.
          const now = Date.now();
          const refreshClock = now - lastClockUpdate >= 60_000;
          if (refreshClock) lastClockUpdate = now;
          if (refreshClock || isActive(st.progress)) setSyncState(st);
          else setSyncState((prev) => (JSON.stringify(prev) === JSON.stringify(st) ? prev : st));
        })
        .catch(() => {});
    };
    tick();
    const id = setInterval(tick, 3000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [stateFn]);
  return [syncState, setSyncState] as const;
}
