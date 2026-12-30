import { Link } from "@tanstack/react-router";
import type { Drone } from "@/entities/drone/types";
import { useSystemNames } from "@/shared/infra/use-services";

/** A system's name in a list row, raised above the row's toggle so both can be clicked. */
export function SystemLink({ drone }: { drone: Pick<Drone, "id" | "name"> }) {
  const shown = useSystemNames().of(drone);
  return (
    <Link
      to="/systems/$id"
      params={{ id: drone.id }}
      title={shown}
      className="relative z-10 hover:text-primary"
    >
      {shown}
    </Link>
  );
}
