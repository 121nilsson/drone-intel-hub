import { useId, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { RowToggle } from "./row-toggle";

/**
 * What happened, newest first, along a rail. Each item's node is the icon of its kind, and the
 * rail stops short of the node above and below so the icon stands free of the line. Group the
 * items by day outside it (CompactGroup) and give each item its time.
 */
export function Timeline({ children, className }: { children: ReactNode; className?: string }) {
  return <ol className={cn("min-w-0 py-1.5 text-sm", className)}>{children}</ol>;
}

const NODE_TONES = {
  default: "text-primary",
  success: "text-success",
  muted: "text-muted-foreground",
} as const;

/**
 * The icon of one item with the rail above and below it. The item is an `li` with the class
 * `group/item`, so the rail ends at the first and the last of them.
 */
export function TimelineNode({
  icon: Icon,
  kind,
  tone = "default",
  pending = false,
  className,
}: {
  icon: LucideIcon;
  /** What the icon stands for. Leave it out where the item says so in text. */
  kind?: string | undefined;
  tone?: keyof typeof NODE_TONES;
  /** Drawn dashed: it has not happened yet, or not on a known day. */
  pending?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("flex w-6 shrink-0 flex-col items-center", className)}>
      <span
        aria-hidden
        data-rail
        className="mb-1 h-1 w-px bg-input group-first/item:bg-transparent"
      />
      <span
        {...(kind ? { role: "img", "aria-label": kind, title: kind } : { "aria-hidden": true })}
        className={cn(
          "relative z-10 grid size-6 shrink-0 place-items-center rounded-full border border-input bg-muted",
          pending ? "border-dashed text-muted-foreground" : NODE_TONES[tone],
        )}
      >
        <Icon aria-hidden className="size-3.5" />
      </span>
      <span
        aria-hidden
        data-rail
        className="mt-1 w-px flex-1 bg-input group-last/item:bg-transparent"
      />
    </span>
  );
}

export function TimelineItem({
  icon,
  kind,
  tone = "default",
  time,
  title,
  marks,
  summary,
  children,
  label,
  defaultOpen = false,
}: {
  icon: LucideIcon;
  /** What the icon stands for, as its tooltip and accessible name. */
  kind: string;
  tone?: keyof typeof NODE_TONES;
  time?: ReactNode;
  /** A link in it needs `relative z-10` when the item opens. */
  title: ReactNode;
  marks?: ReactNode;
  /** One muted line while closed; the opened item shows `children` instead. */
  summary?: ReactNode;
  children?: ReactNode;
  /** Names the toggle for a screen reader; needed with `children`. */
  label?: string;
  defaultOpen?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  const opens = children !== undefined && children !== null && children !== false;
  return (
    <li className="group/item relative flex min-w-0 gap-3 px-(--panel-pad) transition-colors hover:bg-secondary/40">
      <span className="w-10 shrink-0 pt-2 text-xs leading-6 text-muted-foreground tabular-nums">
        {time}
      </span>
      <TimelineNode icon={icon} kind={kind} tone={tone} />
      <div className="min-w-0 flex-1 py-2">
        <div className="flex min-h-6 min-w-0 items-center gap-2">
          <span className="min-w-0 truncate font-semibold">{title}</span>
          {marks}
        </div>
        {!(opens && open) && summary !== undefined && (
          <p className="truncate text-[13px] text-muted-foreground">{summary}</p>
        )}
        {opens && open && (
          <div
            id={id}
            className="relative z-10 cursor-auto text-[13px] leading-relaxed [overflow-wrap:anywhere]"
          >
            {children}
          </div>
        )}
      </div>
      {opens && (
        <RowToggle
          open={open}
          onToggle={() => setOpen((o) => !o)}
          controls={id}
          label={label ?? "Details"}
          className="mt-3"
        />
      )}
    </li>
  );
}
