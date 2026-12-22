import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { hiddenSides, type Hidden } from "./table-widths";

const FADE = {
  start: "[mask-image:linear-gradient(to_right,transparent,#000_2.5rem)]",
  end: "[mask-image:linear-gradient(to_left,transparent,#000_2.5rem)]",
  both: "[mask-image:linear-gradient(to_right,transparent,#000_2.5rem,#000_calc(100%-2.5rem),transparent)]",
};

/**
 * A frame that scrolls sideways and says so: the edge with more content behind it fades out, and
 * the frame can then be focused and scrolled with the arrow keys. `pinned` is for a table whose
 * first column stays in place, where the left edge never hides anything the reader has lost.
 */
export function ScrollFrame({
  label,
  pinned = false,
  className,
  children,
}: {
  label: string;
  pinned?: boolean;
  className?: string | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<Hidden>({ start: false, end: false });
  const measure = useCallback(() => {
    if (!ref.current) return;
    const next = hiddenSides(ref.current);
    setHidden((was) => (was.start === next.start && was.end === next.end ? was : next));
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // The frame changes with the window, its content with the rows: either can hide a column.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [measure]);

  const start = hidden.start && !pinned;
  const scrolls = hidden.start || hidden.end;
  return (
    <div
      ref={ref}
      onScroll={measure}
      {...(scrolls && { role: "region", tabIndex: 0, "aria-label": `${label}, scrolls sideways` })}
      className={cn(
        "overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
        start && hidden.end ? FADE.both : start ? FADE.start : hidden.end ? FADE.end : undefined,
        className,
      )}
    >
      {children}
    </div>
  );
}
