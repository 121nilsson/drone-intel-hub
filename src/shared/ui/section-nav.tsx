import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Sticky jump links for a long page. One line that scrolls sideways on a phone instead of
 * wrapping into a block, and the section in view is marked, so the bar also says where you are.
 */
export function SectionNav({
  sections,
  label,
}: {
  sections: readonly { id: string; label: string }[];
  label: string;
}) {
  const [current, setCurrent] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  // Only the bar is moved: `scrollIntoView` may move the page as well.
  useEffect(() => {
    const link = bar.current?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!bar.current || !link) return;
    const [frame, own] = [bar.current.getBoundingClientRect(), link.getBoundingClientRect()];
    if (own.left < frame.left || own.right > frame.right)
      bar.current.scrollLeft += own.left - frame.left - (frame.width - own.width) / 2;
  }, [current]);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const visible = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          visible.set(e.target.id, e.isIntersecting ? e.boundingClientRect.top : Infinity);
        const top = [...visible.entries()]
          .filter(([, y]) => y !== Infinity)
          .sort((a, b) => a[1] - b[1])[0];
        if (top) setCurrent(top[0]);
      },
      // The band below the sticky header and this bar: a section counts once its top reaches it.
      { rootMargin: "-118px 0px -55% 0px" },
    );
    const missing = new Set(sections.map((s) => s.id));
    const attach = () => {
      for (const id of missing) {
        const el = document.getElementById(id);
        if (!el) continue;
        missing.delete(id);
        observer.observe(el);
      }
      if (!missing.size) late.disconnect();
    };
    // A section can stand behind a report that is still loading.
    const late = new MutationObserver(attach);
    late.observe(document.body, { childList: true, subtree: true });
    attach();
    return () => {
      late.disconnect();
      observer.disconnect();
    };
  }, [sections]);
  return (
    <nav
      aria-label={label}
      className="sticky top-(--app-header-height) z-20 border-b border-border bg-background/95 backdrop-blur"
    >
      <div ref={bar} className="flex gap-4 overflow-x-auto [scrollbar-width:none]">
        {sections.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            aria-current={current === s.id ? "location" : undefined}
            className={cn(
              "flex min-h-10 shrink-0 items-center whitespace-nowrap border-b-2 px-1 pt-0.5 text-sm font-medium transition-colors focus-visible:-outline-offset-2 pointer-coarse:min-h-11",
              current === s.id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {s.label}
          </a>
        ))}
      </div>
    </nav>
  );
}
