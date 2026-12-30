import { toast } from "sonner";
import { relationDemotionInForce } from "@/entities/drone/relation-auto";
import { useAttached, useDrones, useServices, useSystemNames } from "@/shared/infra/use-services";
import { Btn } from "@/shared/ui/primitives";

/**
 * The owner's way back from a stored variant relation the system returned to candidate, on the
 * Ledger row that did it. It puts the relation back as it was, and the relation is the analyst's
 * from then on, so the system leaves it. Not shown once the return is over.
 */
export function PutBackRelation({ target }: { target: string }) {
  const svc = useServices();
  const attached = useAttached();
  const names = useSystemNames();
  const cut = target.lastIndexOf("/");
  const [droneId, claimId] = [target.slice(0, cut), target.slice(cut + 1)];
  const claim = useDrones()
    .find((d) => d.id === droneId || d.viewOf?.includes(droneId))
    ?.relations?.find((r) => r.id === claimId);
  if (!claim || !relationDemotionInForce(claim)) return null;
  return (
    <Btn
      size="sm"
      variant="ghost"
      disabled={!attached}
      onClick={() => {
        const back = svc.catalog.restoreRelation(droneId, claimId);
        if (back)
          toast.success(`Put back on ${names.of(back)}. It is yours: the system leaves it.`);
        else toast.error("Not put back: the relation has changed, or an entry is gone.");
      }}
    >
      Put it back
    </Btn>
  );
}
