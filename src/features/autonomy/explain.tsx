import type { ReactNode } from "react";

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
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none hover:text-foreground">{summary}</summary>
      <div className="mt-2 space-y-2">{children}</div>
    </details>
  );
}

/** Links to the sections of a long page and to its sibling pages, under the title. */
export function PageLinks({ children }: { children: ReactNode }) {
  return (
    <nav
      aria-label="On this page"
      className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-muted-foreground [&_a:hover]:text-foreground [&_a]:underline [&_a]:underline-offset-2"
    >
      {children}
    </nav>
  );
}
