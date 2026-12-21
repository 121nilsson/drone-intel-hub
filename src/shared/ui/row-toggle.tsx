import { cn } from "@/lib/utils";
import { DisclosureChevron } from "./disclosure-row";

/**
 * The chevron button of a row that holds a link of its own: a link cannot sit inside a button, so
 * the button's hit area covers the row (which must be `relative`) and the link is raised above it
 * with `relative z-10`.
 */
export function RowToggle({
  open,
  onToggle,
  controls,
  label,
  className,
}: {
  open: boolean;
  onToggle: () => void;
  controls: string;
  /** What opens, for a screen reader: "Details for Patriot". */
  label: string;
  className?: string | undefined;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      aria-label={label}
      onClick={onToggle}
      className={cn(
        "grid size-4 shrink-0 cursor-pointer place-items-center outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring",
        className,
      )}
    >
      <DisclosureChevron open={open} />
    </button>
  );
}
