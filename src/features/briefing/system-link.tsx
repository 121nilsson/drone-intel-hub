import { Link } from "@tanstack/react-router";
import type { Drone } from "@/entities/drone/types";

/** A system's name in a list row, raised above the row's toggle so both can be clicked. */
export function SystemLink({ drone }: { drone: Pick<Drone, "id" | "name"> }) {
  return (
    <Link
      to="/systems/$id"
      params={{ id: drone.id }}
      title={drone.name}
      className="relative z-10 hover:text-primary"
    >
      {drone.name}
    </Link>
  );
}
