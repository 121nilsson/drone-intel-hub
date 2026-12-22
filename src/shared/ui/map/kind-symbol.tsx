import type { IncidentKind } from "@/entities/incident/types";
import { cn } from "@/lib/utils";
import { KIND_COLOUR, KIND_SHAPE } from "./kind-style";

/** The shape of a kind around the origin, for use inside an SVG. Colour follows `currentColor`. */
export function KindShape({ kind, r }: { kind: IncidentKind | "mixed"; r: number }) {
  if (kind === "mixed")
    return (
      <>
        <circle r={r} className="fill-card" stroke="none" />
        <circle r={r * 0.72} fill="none" stroke="currentColor" strokeWidth={r * 0.56} />
      </>
    );
  return <path d={KIND_SHAPE[kind](r)} fill="currentColor" strokeLinejoin="round" />;
}

/** The mark of a kind as it stands on the map, for a legend, a filter or a list. */
export function KindSymbol({
  kind,
  className,
}: {
  kind: IncidentKind | "mixed";
  className?: string;
}) {
  return (
    <svg
      viewBox="-8 -8 16 16"
      aria-hidden
      className={cn("size-3.5 shrink-0", KIND_COLOUR[kind], className)}
    >
      <KindShape kind={kind} r={6} />
    </svg>
  );
}
