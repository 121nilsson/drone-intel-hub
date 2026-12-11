import { SCOPE_LABEL } from "@/entities/drone/scope-class";
import type { Drone } from "@/entities/drone/types";
import { Tag } from "@/shared/ui/primitives";

/**
 * What the entry is in relation to the catalogue's subject, and who said so: the system from its
 * reports (with how many independent sources), or an analyst. Unset says the system does not know
 * yet; a withdrawn scope says it was taken back, so it is never shown as a settled fact.
 */
export function ScopeBadge({ drone }: { drone: Drone }) {
  const auto = drone.scopeAuto;
  let note: string;
  if (drone.scopeReview) note = "set by analyst";
  else if (drone.scope && auto && !auto.revokedAt)
    note = `set by the system from ${auto.sources} source${auto.sources === 1 ? "" : "s"}`;
  else if (auto?.revokedAt) note = "withdrawn, not known yet";
  else note = "not known yet";
  return (
    <Tag caps={false} mono={false}>
      Scope {drone.scope ? SCOPE_LABEL[drone.scope] : "not classed"}
      <span className="ml-1 text-muted-foreground">({note})</span>
    </Tag>
  );
}
