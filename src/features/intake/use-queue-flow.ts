import { useEffect, useState } from "react";
import type { QueueFlowDay } from "@/shared/contracts/store";
import { fetchQueueFlow } from "@/shared/infra/storage/store.functions";

/** Two whole weeks and today. */
export const FLOW_DAYS = 15;

export type QueueFlow =
  { status: "loading" } | { status: "absent" } | { status: "ok"; days: readonly QueueFlowDay[] };

/** What the queue took in and settled per day, counted on the server; absent where it cannot be. */
export function useQueueFlow(): QueueFlow {
  const [flow, setFlow] = useState<QueueFlow>({ status: "loading" });
  useEffect(() => {
    let live = true;
    fetchQueueFlow({ data: { days: FLOW_DAYS } })
      .then((days) => {
        if (live) setFlow(days ? { status: "ok", days } : { status: "absent" });
      })
      .catch((e) => {
        console.error("[intake] the queue's days could not be counted", e);
        if (live) setFlow({ status: "absent" });
      });
    return () => {
      live = false;
    };
  }, []);
  return flow;
}
