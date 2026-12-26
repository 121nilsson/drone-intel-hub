import { useState, type ReactNode } from "react";
import { DisclosureRow } from "@/shared/ui/disclosure-row";

/**
 * The long explanation of a panel, closed until asked for. The autonomy pages explain every number
 * they show; printed in full, the explanations were most of the page and the numbers were hard to
 * find between them.
 */
export function Explain({
  summary = "How this works",
  children,
}: {
  summary?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      as="div"
      size="sm"
      title={summary}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="space-y-2 text-xs text-muted-foreground">{children}</div>
    </DisclosureRow>
  );
}

/** Links to the sections of a long page and to its sibling pages, under the title. */
export function PageLinks({ children }: { children: ReactNode }) {
  return (
    <nav
      aria-label="On this page"
      className="flex flex-wrap gap-1.5 text-xs font-medium text-muted-foreground [&_a]:inline-flex [&_a]:items-center [&_a]:rounded-sm [&_a]:border [&_a]:border-border [&_a]:bg-muted [&_a]:px-2 [&_a]:py-0.5 [&_a]:transition-colors [&_a]:pointer-coarse:min-h-8 [&_a:hover]:border-primary/25 [&_a:hover]:bg-selected [&_a:hover]:text-primary"
    >
      {children}
    </nav>
  );
}
