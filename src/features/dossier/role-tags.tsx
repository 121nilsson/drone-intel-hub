import { useMemo } from "react";
import { ROLE_LABEL, rolesOf } from "@/entities/drone/role-class";
import type { Drone } from "@/entities/drone/types";

/** What the reports call the system, with the sentence and the number of outlets behind each. */
export function RoleQuotes({ drone }: { drone: Drone }) {
  const roles = useMemo(() => rolesOf(drone), [drone]);
  if (!roles.length) return null;
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">
        Role:{" "}
        <span className="text-foreground">{roles.map((r) => ROLE_LABEL[r.role]).join(", ")}</span>
      </summary>
      <p className="mt-1">
        Read from the reports' own words for this system by rules, not checked further.
      </p>
      <ul className="mt-1 max-w-3xl space-y-1 [overflow-wrap:anywhere]">
        {roles.map((r) => (
          <li key={r.role}>
            {ROLE_LABEL[r.role]} (
            {r.outlets ? `${r.outlets} outlet${r.outlets === 1 ? "" : "s"}` : "the entry's summary"}
            ): “{r.quote}”
          </li>
        ))}
      </ul>
    </details>
  );
}
