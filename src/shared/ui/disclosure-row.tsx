import { useId, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A row that opens: chevron, title, an optional count and meta on the right, an optional muted
 * sentence under it, and its content below once open. The one disclosure look of the app, so a
 * queue standing, a candidate and a set-aside list open the same way. Its content is rendered only
 * while open, so a long list stays a small DOM.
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
  className?: string | undefined;
}) {
  const id = useId();
  return (
    <Tag className={cn("min-w-0 inset-panel", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={onToggle}
        className={cn(
          "flex w-full min-w-0 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-[inherit] text-left transition-colors hover:bg-secondary/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
          size === "sm" ? "px-2.5 py-2" : "px-3 py-3",
        )}
      >
        <ChevronRight
          aria-hidden
          strokeWidth={1.5}
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1 break-words text-sm font-medium text-foreground sm:flex-none">
          {title}
        </span>
        {count !== undefined && (
          <span className="font-mono text-sm tabular-nums text-muted-foreground">{count}</span>
        )}
        {meta !== undefined && (
          <span className="ml-auto flex min-w-0 items-center gap-3 font-mono text-xs text-muted-foreground">
            {meta}
          </span>
        )}
        {description !== undefined && (
          <span className="basis-full break-words pl-7 text-xs leading-relaxed text-muted-foreground">
            {description}
          </span>
        )}
      </button>
      {open && (
        <div id={id} className={cn("border-t border-border", size === "sm" ? "p-2" : "p-3")}>
          {children}
        </div>
      )}
    </Tag>
  );
}
