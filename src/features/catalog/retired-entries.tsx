import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { retiredInForce } from "@/entities/drone/identity-group";
import { useAttached, useDrones, useServices } from "@/shared/infra/use-services";
import { Btn, Tag } from "@/shared/ui/primitives";
import { eyebrowClass } from "@/shared/ui/eyebrow-class";

/**
 * The entries the system retired because their name is not a system's (entities/drone/
 * entry-retirement.ts), with the reason and the way back. A retired entry keeps every claim; the
 * only thing the system did was leave it out of the catalogue readers see.
 */
export function RetiredEntries() {
  const svc = useServices();
  const attached = useAttached();
  // Subscribes to the repository, so a restore redraws the list.
  useDrones();
  if (!attached) return null;
  const retired = svc.drones
    .list()
    .filter(retiredInForce)
    .sort((a, b) => (b.retiredAuto?.at ?? "").localeCompare(a.retiredAuto?.at ?? ""));
  if (!retired.length) return null;

  const restore = (id: string) => {
    const back = svc.catalog.restoreEntry(id);
    if (back) toast(`${back.name} is in the catalogue again`);
    else toast.error("That entry is not retired.");
  };

  return (
    <details className="border border-border bg-background/50 p-3">
      <summary className={eyebrowClass({ className: "cursor-pointer select-none" })}>
        Retired by the system ({retired.length})
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        These names are not systems by the rules that keep such names out of the catalogue. Each
        entry keeps its claims. Restoring one puts it back and the system never retires it again.
      </p>
      <ul className="mt-3 space-y-2">
        {retired.map((d) => (
          <li key={d.id} className="min-w-0 break-words border border-border p-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/systems/$id"
                params={{ id: d.id }}
                className="font-semibold text-primary hover:underline"
              >
                {d.name}
              </Link>
              <Tag caps={false}>{d.retiredAuto?.rule}</Tag>
              <span className="font-mono text-muted-foreground">
                {d.retiredAuto?.at.slice(0, 10)}
              </span>
              <Btn variant="ghost" className="ml-auto" onClick={() => restore(d.id)}>
                Restore
              </Btn>
            </div>
            <p className="mt-1 text-muted-foreground">{d.retiredAuto?.reason}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}
