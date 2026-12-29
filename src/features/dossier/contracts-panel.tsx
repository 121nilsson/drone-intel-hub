import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { EmptyNote, Panel } from "@/shared/ui/primitives";
import { ContractRow } from "@/shared/ui/contracts";
import { type Drone } from "@/entities/drone/types";
import { contractsForDrone } from "@/entities/procurement/match";
import { organisationIndex } from "@/entities/drone/organisation-country";
import { supplierWitnesses } from "@/entities/procurement/display";
import { useDrones, useProcurementList } from "@/shared/infra/use-services";

export function ContractsPanel({
  drone: d,
  contracts,
  drones,
}: {
  drone: Drone;
  contracts: ReturnType<typeof contractsForDrone>;
  drones: ReturnType<typeof useDrones>;
}) {
  const all = useProcurementList();
  // The supplier's country is weighed as on the Procurement page, so the two pages agree.
  const orgs = useMemo(
    () => (contracts.length ? organisationIndex(drones) : undefined),
    [contracts.length, drones],
  );
  const witnesses = useMemo(() => supplierWitnesses(all), [all]);
  return (
    <Panel
      id="contracts"
      title="Contracts & procurement"
      right={
        <Link
          to="/procurement"
          search={{ system: d.id }}
          className="font-mono text-xs text-primary hover:underline"
        >
          All contracts →
        </Link>
      }
    >
      {contracts.length ? (
        <ul className="space-y-3">
          {contracts.map((contract) => (
            <li key={contract.id} className="border-b border-border pb-3 last:border-0 last:pb-0">
              <ContractRow
                contract={contract}
                drones={drones}
                orgs={orgs}
                witnesses={witnesses}
                showNotes
              />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyNote>None reported.</EmptyNote>
      )}
    </Panel>
  );
}
