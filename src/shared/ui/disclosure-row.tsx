import { useId, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A row that opens: chevron, title, an optional count and meta on the right, an optional muted
 * sentence under it, and its content below once open. The one disclosure look of the app, so a
 * queue standing, a candidate and a set-aside list open the same way. Its content is rendered only
 * while open, so a long list stays a small DOM; `keepMounted` keeps it rendered and hidden instead,
 * for content that holds state of its own (a translation already fetched).
 */
export function DisclosureRow({
  title,
  count,
  meta,
  description,
  open,
  onToggle,
  children,
  size = "md",
  as: Tag = "li",
  keepMounted = false,
  className,
}: {
  title: ReactNode;
  count?: ReactNode;
  meta?: ReactNode;
  description?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
  /** `sm` for rows nested inside another row. */
  size?: "sm" | "md";
  as?: "li" | "div";
  keepMounted?: boolean;
  className?: string | undefined;
}) {
  const id = useId();
  return (
    <Tag className={cn("min-w-0 inset-panel", className)}>
      <DisclosureButton
        open={open}
        onToggle={onToggle}
        controls={open ? id : undefined}
        className={cn(
          "flex min-w-0 items-start gap-x-3 rounded-[inherit]",
          size === "sm" ? "px-2.5 py-2" : "px-3 py-3",
        )}
      >
        {/* As tall as the title's first line, so the chevron stays beside it when the title wraps. */}
        <span className="flex h-5 shrink-0 items-center">
          <DisclosureChevron open={open} />
        </span>
        {/* The title and its count claim the line at their full length: a meta that does not fit
            beside them goes under, instead of squeezing the title to a letter per line. */}
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 max-w-full flex-auto text-sm">
            <span className="break-words font-medium text-foreground">{title}</span>
            {/* The spaces keep title, count and meta apart in the accessible name too. */}{" "}
            {count !== undefined && (
              <span className="ml-1.5 whitespace-nowrap font-mono tabular-nums text-muted-foreground">
                {count}
              </span>
            )}
          </span>{" "}
          {meta !== undefined && (
            <span className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
              {meta}
            </span>
          )}{" "}
          {description !== undefined && (
            <span className="min-w-0 basis-full break-words text-xs leading-relaxed text-muted-foreground">
              {description}
            </span>
          )}
        </span>
      </DisclosureButton>
      {(open || keepMounted) && (
        <div
          id={id}
          hidden={!open}
          className={cn("border-t border-border", size === "sm" ? "p-2" : "p-3")}
        >
          {children}
        </div>
      )}
    </Tag>
  );
}

/** The chevron of every disclosure: points right when closed, down when open. */
export function DisclosureChevron({ open }: { open: boolean }) {
  return (
    <ChevronRight
      aria-hidden
      strokeWidth={1.5}
      className={cn(
        "size-4 shrink-0 text-muted-foreground transition-transform",
        open && "rotate-90",
      )}
    />
  );
}

/**
 * The toggle of a disclosure without a layout of its own, for a row that must keep the columns of
 * a table (the dossier's key figures). Put a DisclosureChevron in its first cell.
 */
export function DisclosureButton({
  open,
  onToggle,
  controls,
  className,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  controls?: string | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(
        "w-full cursor-pointer text-left transition-colors hover:bg-secondary/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
        className,
      )}
    >
      {children}
    </button>
  );
}
