import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Btn } from "@/shared/ui/primitives";
import { useCandidatesStatus, useServices, useSystemNames } from "@/shared/infra/use-services";
import type { Drone } from "@/entities/drone/types";

/**
 * The second step of deleting a wrongly catalogued entry, opened from the More menu: it shows what
 * else the removal touches and does it. See CatalogMutations.remove for what is cleaned up.
 */
export function DeleteSystem({ drone, onCancel }: { drone: Drone; onCancel: () => void }) {
  const svc = useServices();
  const names = useSystemNames();
  const navigate = useNavigate();
  // Removing marks the entry's candidates as discarded by an analyst, which is what keeps the name
  // out, so there is nothing to confirm before they are here.
  const status = useCandidatesStatus();
  const impact = status === "ready" ? svc.catalog.removalImpact(drone.id) : null;
  const effects =
    impact &&
    [
      impact.discarded &&
        `${impact.discarded} candidate${impact.discarded === 1 ? "" : "s"} marked discarded`,
      impact.unlinked &&
        `${impact.unlinked} linked system${impact.unlinked === 1 ? "" : "s"} unlinked`,
      impact.dispatches &&
        `${impact.dispatches} feed post${impact.dispatches === 1 ? "" : "s"} lose this link`,
    ].filter(Boolean);
  return (
    <div
      role="group"
      aria-label="Delete this system"
      className="flex flex-wrap items-center gap-2 border border-destructive/60 px-3 py-2 text-sm"
    >
      <span>
        Delete <strong>{names.text(drone)}</strong> and its {drone.specs.length} spec
        {drone.specs.length === 1 ? "" : "s"}?{effects?.length ? ` ${effects.join(", ")}.` : ""} The
        name will not be auto-promoted again.
        {status === "loading" && " Reading what else it touches…"}
        {status === "failed" &&
          " What else it touches could not be read, so it cannot be deleted now. Reload to try again."}
      </span>
      <Btn
        variant="danger"
        disabled={!impact}
        onClick={() => {
          try {
            svc.catalog.remove(drone.id);
          } catch (error) {
            // An entry that others are merged into cannot be deleted until they are unmerged.
            toast.error(error instanceof Error ? error.message : "The entry could not be deleted.");
            return;
          }
          void navigate({ to: "/catalog" });
        }}
      >
        Confirm delete
      </Btn>
      <Btn variant="ghost" onClick={onCancel}>
        Cancel
      </Btn>
    </div>
  );
}
