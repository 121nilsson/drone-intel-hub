import { Link } from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";

import { DOSSIER_SECTIONS, DOSSIER_TABS, type DossierTab } from "./dossier-sections";

export function DossierNav({ active }: { active: DossierTab }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = nav.current;
    const link = bar?.querySelector<HTMLElement>("[aria-current=page]");
    if (bar && link)
      bar.scrollLeft = Math.max(0, link.offsetLeft - (bar.clientWidth - link.offsetWidth) / 2);
  }, [active]);
  return (
    <nav
      ref={nav}
      aria-label="Dossier sections"
      className="sticky top-14 z-20 flex gap-1 overflow-x-auto border-y border-border bg-background/95 py-1.5 backdrop-blur [scrollbar-width:none]"
    >
      {DOSSIER_TABS.map((t) => (
        <Link
          key={t.id}
          to="."
          hash={t.id}
          aria-current={active === t.id ? "page" : undefined}
          activeOptions={{ includeHash: true }}
          className={
            "shrink-0 px-2 py-1 font-mono text-xs pointer-coarse:py-2 " +
            (active === t.id
              ? "bg-primary/15 text-primary"
              : "text-muted-foreground hover:text-foreground")
          }
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function SectionLink({
  id,
  children,
}: {
  id: (typeof DOSSIER_SECTIONS)[number]["id"];
  children: ReactNode;
}) {
  return (
    <Link to="." hash={id} className="font-mono text-xs text-primary hover:underline">
      {children} →
    </Link>
  );
}
