import { useId, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { RowToggle } from "./row-toggle";

/**
 * A dense list of one-line rows, for a Panel with `contentClassName="p-0"`: rows run edge to edge
 * and what they have in common is said once, in the group's header, instead of on every row.
 */
export function CompactList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn("min-w-0 pb-1.5 text-sm", className)}>{children}</ul>;
}

/** A band over the rows that share something: a system, a kind, a day. */
export function CompactGroup({
  title,
  icon: Icon,
  count,
  meta,
  children,
}: {
  title: ReactNode;
  icon?: LucideIcon | undefined;
  count?: ReactNode;
  /** What holds for every row below: the source, the time. */
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="min-w-0">
      <div className="flex min-h-8 min-w-0 items-center gap-2 bg-secondary/60 px-(--panel-pad) py-1 text-[13px]">
        {Icon && <Icon aria-hidden className="size-4 shrink-0 text-primary" />}
        <span className="min-w-0 truncate font-semibold">{title}</span>
        {count !== undefined && (
          <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
        )}
        {meta !== undefined && (
          <span className="ml-auto min-w-0 truncate pl-2 text-xs text-muted-foreground">
            {meta}
          </span>
        )}
      </div>
      <ul>{children}</ul>
    </li>
  );
}

/**
 * One line: lead (a flag, an icon), title, detail, value, marks. The slots keep their width from
 * row to row, so values and marks line up down the list. With `children` the row opens, and says so
 * with a chevron. Long text is cut to the line until the row is opened, and wraps where there is no
 * pointer to hover with. A list where only some rows open sets `toggleSlot` on all of them.
 */
export function CompactRow({
  lead,
  title,
  detail,
  value,
  marks,
  children,
  label,
  toggleSlot = false,
  nested = false,
}: {
  lead?: ReactNode;
  title: ReactNode;
  /** A second, muted column. */
  detail?: ReactNode;
  value?: ReactNode;
  /** Fixed-width state marks (StandingMarks). */
  marks?: ReactNode;
  /** Shown when the row is opened. */
  children?: ReactNode;
  /** Names the toggle for a screen reader; needed with `children`. */
  label?: string;
  toggleSlot?: boolean;
  /** A row inside an opened row: lower and indented. */
  nested?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const clip =
    open || nested
      ? "py-1 [overflow-wrap:anywhere]"
      : "truncate pointer-coarse:py-1 pointer-coarse:whitespace-normal pointer-coarse:[overflow-wrap:anywhere]";
  const opens = children !== undefined && children !== null && children !== false;
  return (
    <li className="min-w-0">
      <div
        className={cn(
          "relative flex min-w-0 items-center gap-2.5 px-(--panel-pad)",
          nested
            ? "min-h-7 text-xs text-muted-foreground"
            : "min-h-8 transition-colors hover:bg-secondary/40 pointer-coarse:min-h-11",
        )}
      >
        {opens ? (
          <RowToggle
            open={open}
            onToggle={() => setOpen((o) => !o)}
            controls={id}
            label={label ?? "Details"}
          />
        ) : (
          (toggleSlot || nested) && <span aria-hidden className="size-4 shrink-0" />
        )}
        {lead !== undefined && (
          <span className="flex w-5 shrink-0 items-center justify-center">{lead}</span>
        )}
        <span className={cn("min-w-0", clip, detail === undefined ? "flex-1" : "flex-[2]")}>
          {title}
        </span>
        {detail !== undefined && (
          <span className={cn("min-w-0 flex-[3] text-muted-foreground", clip)}>{detail}</span>
        )}
        {value !== undefined && (
          <span className="flex max-w-[60%] shrink-0 items-center justify-end gap-2.5 text-right text-foreground tabular-nums">
            {value}
          </span>
        )}
        {marks}
      </div>
      {opens && open && <div id={id}>{children}</div>}
    </li>
  );
}

/** A thin bar for a row's size against the largest in its list. The number stands beside it. */
export function RowBar({ value, max }: { value: number; max: number }) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <span aria-hidden className="block h-1 w-16 overflow-hidden rounded-full bg-secondary">
      <span className="block h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
    </span>
  );
}
