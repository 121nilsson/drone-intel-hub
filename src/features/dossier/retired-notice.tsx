import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import type { Drone } from "@/entities/drone/types";
import { useServices, useSystemNames } from "@/shared/infra/use-services";
import { SourceRef } from "@/shared/ui/links";
import { Btn, Eyebrow } from "@/shared/ui/primitives";

/**
 * What the dossier shows for an entry the system retired (it is not a system): the entry
 * is left out of the catalogue, so the page says so, with the reason and the way back. Nothing of
 * the entry was deleted.
 */
export function RetiredNotice({ drone }: { drone: Drone }) {
  const svc = useServices();
  const names = useSystemNames();
  const auto = drone.retiredAuto;
  const held = drone.specs.flatMap((s) => s.claims.map((c) => ({ label: s.label || s.key, c })));
  const events = drone.reportedEvents ?? [];
  return (
    <div className="space-y-3">
      <h1 className="text-3xl font-semibold md:text-4xl">{names.of(drone)}</h1>
      <div className="inset-panel p-3 text-sm" role="status">
        <Eyebrow>Retired by the system</Eyebrow>
        <p className="mt-1">
          {auto?.reason ?? "The system retired this entry because its name is not a system's."}
        </p>
        {auto?.basis?.quotes.map((q) => (
          <p key={q.reader} className="mt-1 [overflow-wrap:anywhere]">
            “{q.quote}”
          </p>
        ))}
        <p className="mt-1 text-muted-foreground">
          It keeps its {held.length} claim(s) and {events.length} event(s), and is not in the
          catalogue until it is restored.
        </p>
      </div>
      {held.length > 0 && (
        <ul className="space-y-1 text-sm">
          {held.map(({ label, c }) => (
            <li key={c.id}>
              {label}: {String(c.value)}{" "}
              <span className="text-muted-foreground">
                {c.verification?.state ?? "not checked"} · <SourceRef source={c.source} />
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Btn
          onClick={() => {
            const back = svc.catalog.restoreEntry(drone.id);
            if (back) toast(`${names.of(back)} is in the catalogue again`);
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
