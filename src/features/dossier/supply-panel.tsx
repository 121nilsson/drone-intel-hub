import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { Eyebrow, Panel, EmptyNote } from "@/shared/ui/primitives";
import { CountryBadge } from "@/shared/ui/country-badge";
import { useDrones, useSystemNames } from "@/shared/infra/use-services";
import { countryName } from "@/entities/normalization/country";
import { onlyEarlier } from "@/entities/drone/earlier-use";
import { type Drone } from "@/entities/drone/types";
import {
  componentKey,
  makerKey,
  otherSystems,
  supplyPivot,
  type PivotRow,
} from "@/entities/drone/supply-pivot";

const linkClass = "font-mono text-2xs text-primary hover:underline";

const indexByKey = (rows: PivotRow[]) => new Map(rows.map((r) => [r.key, r]));

export function SupplyPanel({ drone: d }: { drone: Drone }) {
  const drones = useDrones();
  const names = useSystemNames();
  const pivot = useMemo(() => supplyPivot(drones, { nameOf: names.of }), [drones, names.of]);
  const components = useMemo(() => indexByKey(pivot.components), [pivot]);
  const makers = useMemo(() => indexByKey(pivot.makers), [pivot]);

  return (
    <Panel id="supply" title="Supply chain">
      <Eyebrow as="h3">Components</Eyebrow>
      <ul className="mt-1 space-y-2 text-sm">
        {d.components.map((c, i) => {
          const key = componentKey(c);
          const makerRow = makers.get(makerKey(c.manufacturer));
          const n = otherSystems(components.get(key), d.id);
          return (
            <li key={i}>
              <p>
                {c.model ? `${c.part} (${c.model})` : c.part}
                {n > 0 && (
                  <>
                    {" "}
                    <Link to="/supply" search={{ sel: key }} className={linkClass}>
                      also reported in {n} other {n === 1 ? "system" : "systems"}
                    </Link>
                  </>
                )}
              </p>
              <p className="font-mono text-xs text-muted-foreground">
                {makerRow && !makerRow.unknown ? (
                  <Link
                    to="/supply"
                    search={{ tab: "makers", sel: makerRow.key }}
                    className="hover:underline"
                  >
                    {c.manufacturer}
                  </Link>
                ) : (
                  c.manufacturer
                )}{" "}
                · <CountryBadge code={c.origin} />
                {!c.sourceId && !c.evidence?.trim() && " · no source"}
                {onlyEarlier(d.components, c) && " · earlier use"}
              </p>
            </li>
          );
        })}
        {!d.components.length && (
          <li>
            <EmptyNote>None reported.</EmptyNote>
          </li>
        )}
      </ul>
      <Eyebrow as="h3" className="mt-4">
        Organisations
      </Eyebrow>
      <ul className="mt-1 space-y-1 text-sm">
        {d.organizationLinks?.map((link) => (
          <li key={`${link.organizationId}-${link.role}`}>
            {link.name}{" "}
            <span className="text-xs text-muted-foreground">
              {link.role}
              {link.country ? `, ${countryName(link.country)}` : ""}
            </span>
          </li>
        ))}
        {!d.organizationLinks?.length && (
          <li>
            <EmptyNote>None reported.</EmptyNote>
          </li>
        )}
      </ul>
    </Panel>
  );
}
