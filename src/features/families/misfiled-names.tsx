import { useMemo } from "react";
import { FAMILY_WORK, familyProposals, familyWorkKey } from "@/entities/drone/family-audit";
import { useAttached, useDrones, useServices, useSystemNames } from "@/shared/infra/use-services";
import { SystemChip } from "@/shared/ui/links";
import { Btn, ListRow, Panel, Tag } from "@/shared/ui/primitives";
import { useAct } from "./use-act";

/**
 * Aliases that stand on the wrong entry, as open proposals: which loop works each one, what it waits
 * for, and the analyst's override. Nothing when there are none. Stands on its own, for the Ledger.
 */
export function MisfiledNames() {
  const { catalog } = useServices();
  const attached = useAttached();
  const drones = useDrones();
  const { busy, act } = useAct();
  const names = useSystemNames();
  const open = useMemo(
    () => familyProposals(drones, names.text).filter((p) => p.kind === "alias_conflict"),
    [drones, names],
  );
  const byId = useMemo(() => new Map(drones.map((d) => [d.id, d])), [drones]);
  if (!attached || !open.length) return null;
  return (
    <Panel title="Names filed in the wrong place" right={<Tag mono>{open.length}</Tag>}>
      <p className="mb-3 text-xs text-muted-foreground">
        An alias decides which entry a report lands on. Removing it here stops that entry from
        drawing the other's reports.
      </p>
      <ul className="divide-y divide-border">
        {open.map((p) => {
          const work = FAMILY_WORK[familyWorkKey(p)];
          return (
            <ListRow
              key={p.id}
              stack
              title={
                <p className="flex flex-wrap items-center gap-2">
                  <Tag mono>{p.alias}</Tag> on{" "}
                  <SystemChip id={p.droneId} name={byId.get(p.droneId)?.name ?? p.droneId} />
                </p>
              }
              subtitle={
                <span className="flex flex-col gap-0.5">
                  <span>{p.reason}</span>
                  <span>
                    Worked by {work.by}. It waits for {work.waitsFor}.
                  </span>
                </span>
              }
              actions={
                <>
                  <Btn
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      act(
                        () => catalog.reviewAlias(p.droneId, p.aliasClaimId, "rejected"),
                        "Alias removed",
                      )
                    }
                  >
                    Remove alias here
                  </Btn>
                  <Btn
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      act(
                        () => catalog.reviewAlias(p.droneId, p.aliasClaimId, "confirmed"),
                        "Alias kept",
                      )
                    }
                  >
                    Keep it
                  </Btn>
                </>
              }
            />
          );
        })}
      </ul>
    </Panel>
  );
}
