import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { retiredInForce } from "@/entities/drone/identity-group";
import { useAttached, useDrones, useServices, useSystemNames } from "@/shared/infra/use-services";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Btn, Tag } from "@/shared/ui/primitives";

/**
 * The entries the system retired because they are not systems (entities/drone/
 * entry-retirement.ts), with the reason and the way back. A retired entry keeps every claim; the
 * only thing the system did was leave it out of the catalogue readers see.
 */
export function RetiredEntries() {
  const svc = useServices();
  const attached = useAttached();
  const names = useSystemNames();
  // Subscribes to the repository, so a restore redraws the list.
  useDrones();
  const [open, setOpen] = useState(false);
  if (!attached) return null;
  const retired = svc.drones
    .list()
    .filter(retiredInForce)
    .sort((a, b) => (b.retiredAuto?.at ?? "").localeCompare(a.retiredAuto?.at ?? ""));
  if (!retired.length) return null;

  const restore = (id: string) => {
    const back = svc.catalog.restoreEntry(id);
    if (back) toast(`${names.of(back)} is in the catalogue again`);
    else toast.error("That entry is not retired.");
  };

  return (
    <DisclosureRow
      as="div"
      title="Retired by the system"
      count={retired.length}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <p className="text-xs text-muted-foreground">
        These are not systems, by the rules that keep such names out of the catalogue or by two AI
        readers that agreed on it from the reports. Each entry keeps its claims. Restoring one puts
        it back and the system never retires it again.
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
                {names.of(d)}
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
    </DisclosureRow>
  );
}
