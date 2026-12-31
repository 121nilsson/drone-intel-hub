import type { ReactNode } from "react";
import { Explain } from "@/shared/ui/explain";
import { figureLabel } from "@/shared/ui/radar-words";
import { NOT_ASKED } from "./copy";

/** What the panels of the Radar page's lists are made of. */

export const Note = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

/** What a reader of a list may want to know once: closed under it. */
export const HowMade = ({ children }: { children: ReactNode }) => (
  <Explain summary="How this list is made">{children}</Explain>
);

/** Under a list whose rows have checks. */
export const NotAsked = () => <p className="text-xs text-muted-foreground">{NOT_ASKED}</p>;

/** Stands in for a list whose read failed that night: an empty one would say there was nothing. */
export const Unread = ({ what }: { what: string }) => (
  <p className="text-sm text-warning">{what} could not be read that night.</p>
);
/** A figure's name, with the label it is stored under where that is not in English. */
export function FigureName({
  row,
  children,
}: {
  row: { label: string; semantic: string };
  children?: ReactNode;
}) {
  const { name, stored } = figureLabel(row);
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span>{name}</span>
      {stored && <span className="text-xs text-muted-foreground">{stored}</span>}
      {children}
    </span>
  );
}
