import { useState } from "react";
import { toast } from "sonner";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { useAttached, useServices } from "@/shared/infra/use-services";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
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
  const [open, setOpen] = useState(false);
  const removals = repairRemovals(event.before);
  if (!removals.length) return null;

  const putBack = (r: RepairRemoval) => {
    const back =
      r.kind === "counterpart"
        ? svc.catalog.restoreCounterpart(r.droneId, r.otherId)
        : svc.catalog.restorePayload(r.droneId, r.observation);
    if (!back) {
      toast.error(
        r.kind === "counterpart"
          ? "Not put back: it is your link already, or one of the entries is gone."
          : "Not put back: the entry is gone.",
      );
      return;
    }
    setDone((prev) => new Set(prev).add(r.key));
    toast(`Put back on ${back.name}`);
  };

  return (
    <DisclosureRow
      as="div"
      size="sm"
      title="Taken out by this run"
      count={removals.length}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <p className="mb-2 text-xs text-muted-foreground">
        Putting one back makes it yours: the repair does not take it out again.
      </p>
      <ul className="space-y-1 text-xs">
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
    </DisclosureRow>
  );
}
