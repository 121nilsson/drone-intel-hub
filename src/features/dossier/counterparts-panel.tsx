import { Link } from "@tanstack/react-router";
import { Panel } from "@/shared/ui/primitives";
import { CountryBadge } from "@/shared/ui/country-badge";
import { type Drone } from "@/entities/drone/types";
import { useSystemNames } from "@/shared/infra/use-services";

export function CounterpartsPanel({
  drone: d,
  counterparts,
}: {
  drone: Drone;
  counterparts: Drone[];
}) {
  const names = useSystemNames();
  return (
    <Panel id="counterparts" title="Counterparts">
      {counterparts.map((c) => (
        <Link
          data-testid={`counterpart-link-${c.id}`}
          key={c.id}
          to="/counterparts"
          search={{ a: d.id, b: c.id }}
          className="block py-1 hover:text-primary"
        >
          {names.of(c)}{" "}
          <span className="text-xs text-muted-foreground">
            <CountryBadge code={c.origin} />
          </span>{" "}
          →
        </Link>
      ))}
      {!counterparts.length && <p className="text-sm text-muted-foreground">None linked.</p>}
    </Panel>
  );
}
