import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import type { Drone } from "@/entities/drone/types";
import { useServices } from "@/shared/infra/use-services";
import { Btn } from "@/shared/ui/primitives";

/**
 * The entries merged into this one. A merge only redirects: each keeps its own document and its
 * claims, so unmerging gives it back whole. Shown only when the entry is a merge group.
 */
export function MergedEntries({ drone }: { drone: Drone }) {
  const svc = useServices();
  const merged = (drone.viewOf ?? []).filter((id) => id !== drone.id);
  if (!merged.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span>Merged entries:</span>
      {merged.map((id) => (
        <span key={id} className="flex items-center gap-1.5">
          <Link
            to="/systems/$id"
            params={{ id }}
            className="font-mono text-primary hover:underline"
          >
            {svc.drones.get(id)?.name ?? id}
          </Link>
          <Btn
            size="sm"
            variant="ghost"
            onClick={() =>
              void svc.catalog
                .unmerge(id)
                .then((restored) =>
                  restored
                    ? toast(`${restored.name} is its own entry again`)
                    : toast.error("That entry is not merged."),
                )
                .catch((error: unknown) =>
                  toast.error(error instanceof Error ? error.message : "Unmerge failed."),
                )
            }
          >
            Unmerge
          </Btn>
        </span>
      ))}
    </div>
  );
}
