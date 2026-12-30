import { Link } from "@tanstack/react-router";
import { MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Drone } from "@/entities/drone/types";
import { buttonClass } from "@/shared/ui/button-class";
import { useSystemNames } from "@/shared/infra/use-services";

/** Opens the comparison with the counterpart that shares most measures, or with this system alone. */
export function CompareLink({
  drone,
  counterpart,
  className,
}: {
  drone: Drone;
  counterpart: Drone | undefined;
  className?: string;
}) {
  const names = useSystemNames();
  return (
    <Link
      data-testid="compare-link"
      to="/counterparts"
      search={{ a: drone.id, ...(counterpart ? { b: counterpart.id } : {}) }}
      title={counterpart ? `Compare with ${names.of(counterpart)}` : "Compare with another system"}
      className={buttonClass({ className })}
    >
      Compare
    </Link>
  );
}

/** The header's actions: comparing is in view, the rest is one step away. */
export function HeaderActions({
  drone,
  counterpart,
  onDelete,
}: {
  drone: Drone;
  counterpart: Drone | undefined;
  onDelete: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <CompareLink
        drone={drone}
        counterpart={counterpart}
        className="hidden justify-center sm:inline-flex"
      />
      <DropdownMenu>
        <DropdownMenuTrigger type="button" className={buttonClass({ variant: "ghost" })}>
          <MoreHorizontal aria-hidden className="size-4" />
          More
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link to="/dispatches" search={{ q: drone.name }}>
              Source posts
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}>
            Delete…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
