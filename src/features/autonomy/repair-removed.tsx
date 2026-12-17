import { useState } from "react";
import { toast } from "sonner";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { useAttached, useServices } from "@/shared/infra/use-services";
import { Btn } from "@/shared/ui/primitives";
import { repairRemovals, type RepairRemoval } from "./repair-removals";

/**
 * The way back for a catalogue repair: each counterpart link and payload observation the run took
 * out, with a button that puts it back as the analyst's. A link put back is an analyst's relation
 * and an observation put back is marked kept, so the repair leaves both from then on.
 */
export function RepairRemoved({ event }: { event: AutonomyEvent }) {
  const svc = useServices();
  const attached = useAttached();
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const removals = repairRemovals(event.before);
  if (!removals.length) return null;

  const putBack = (r: RepairRemoval) => {
    const back =
      r.kind === "counterpart"
        ? svc.catalog.linkSystems(r.droneId, r.otherId, "counterpart_to")
        : svc.catalog.restorePayload(r.droneId, r.observation);
    if (!back) {
      toast.error(
        r.kind === "counterpart"
          ? "Not put back: the link is there already, or one of the entries is gone."
          : "Not put back: the entry is gone.",
      );
      return;
    }
    setDone((prev) => new Set(prev).add(r.key));
    toast(`Put back on ${back.name}`);
  };

  return (
    <details className="text-xs">
      <summary className="cursor-pointer select-none text-muted-foreground">
        Taken out by this run ({removals.length})
      </summary>
      <p className="mt-1 text-muted-foreground">
        Putting one back makes it yours: the repair does not take it out again.
      </p>
      <ul className="mt-2 space-y-1">
        {removals.map((r) => (
          <li key={r.key} className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {r.kind === "counterpart"
                ? `${r.name}: counterpart link to ${r.otherId}`
                : `${r.name}: payload "${r.observation.name}${r.observation.quantity !== undefined ? ` × ${r.observation.quantity}` : ""}"${r.observation.evidence ? ` (“${r.observation.evidence}”)` : ""}`}
            </span>
            <Btn
              size="sm"
              variant="ghost"
              disabled={!attached || done.has(r.key)}
              onClick={() => putBack(r)}
            >
              {done.has(r.key) ? "Put back" : "Put it back"}
            </Btn>
          </li>
        ))}
      </ul>
    </details>
  );
}
