import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import type { Drone } from "@/entities/drone/types";
import { useServices } from "@/shared/infra/use-services";
import { Btn } from "@/shared/ui/primitives";

/**
 * What the dossier shows for an entry the system retired (its name is not a system's): the entry
 * is left out of the catalogue, so the page says so, with the reason and the way back. Nothing of
 * the entry was deleted.
 */
export function RetiredNotice({ drone }: { drone: Drone }) {
  const svc = useServices();
  const auto = drone.retiredAuto;
  return (
    <div className="space-y-3">
      <h1 className="text-3xl font-semibold md:text-4xl">{drone.name}</h1>
      <div className="border border-border bg-background/50 p-3 text-sm" role="status">
        <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
          Retired by the system
        </p>
        <p className="mt-1">
          {auto?.reason ?? "The system retired this entry because its name is not a system's."}
        </p>
        <p className="mt-1 text-muted-foreground">
          It keeps every claim it held and is not in the catalogue until it is restored.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Btn
          onClick={() => {
            const back = svc.catalog.restoreEntry(drone.id);
            if (back) toast(`${back.name} is in the catalogue again`);
            else toast.error("That entry is not retired.");
          }}
        >
          Restore
        </Btn>
        <Link to="/catalog" className="text-primary">
          Back to catalog
        </Link>
      </div>
    </div>
  );
}
