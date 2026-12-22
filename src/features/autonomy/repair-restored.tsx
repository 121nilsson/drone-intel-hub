import { useState } from "react";
import { toast } from "sonner";
import { specIdentity } from "@/entities/drone/claim-review";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { useAttached, useServices } from "@/shared/infra/use-services";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Btn } from "@/shared/ui/primitives";
import { repairRestored, type RepairRestoredFigure } from "./repair-removals";

/**
 * The way back for the figures a catalogue repair put back: each can be rejected. The rejected claim
 * stays on the entry with the analyst's verdict, so the repair does not put it back again.
 */
export function RepairRestored({ event }: { event: AutonomyEvent }) {
  const svc = useServices();
  const attached = useAttached();
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(false);
  const figures = repairRestored(event.after);

  const reject = async (f: RepairRestoredFigure) => {
    const spec = svc.drones
      .get(f.droneId)
      ?.specs.find((s) => s.claims.some((c) => c.id === f.claimId));
    const claim = spec?.claims.find((c) => c.id === f.claimId);
    if (!spec || !claim) {
      toast.error("Not rejected: the figure is no longer on the entry.");
      return;
    }
    try {
      await svc.catalog.reviewClaim(
        f.droneId,
        spec.key,
        claim,
        { verdict: "rejected", issue: "value" },
        specIdentity(spec),
      );
      setDone((prev) => new Set(prev).add(f.claimId));
      toast(`Rejected on ${f.name}`);
    } catch {
      toast.error("Not rejected: the entry changed since it was read, try again.");
    }
  };

  return (
    <DisclosureRow
      as="div"
      size="sm"
      title="Put back by this run"
      count={figures.length}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <p className="mb-2 text-xs text-muted-foreground">
        Figures a re-read had dropped, still stated in their post. A rejected one is not put back
        again.
      </p>
      <ul className="space-y-1 text-xs">
        {figures.map((f) => (
          <li key={f.claimId} className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {`${f.name}: ${f.specKey} ${f.value} (${f.source})`}
            </span>
            <Btn
              size="sm"
              variant="ghost"
              disabled={!attached || done.has(f.claimId)}
              onClick={() => void reject(f)}
            >
              {done.has(f.claimId) ? "Rejected" : "Reject"}
            </Btn>
          </li>
        ))}
      </ul>
    </DisclosureRow>
  );
}
