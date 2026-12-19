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
      className="sticky top-(--app-header-height) z-20 flex gap-4 overflow-x-auto border-b border-border bg-background [scrollbar-width:none]"
    >
      {DOSSIER_TABS.map((t) => (
        <Link
          key={t.id}
          to="."
          hash={t.id}
          aria-current={active === t.id ? "page" : undefined}
          activeOptions={{ includeHash: true }}
          className={
            "inline-flex min-h-11 shrink-0 items-center border-b-2 px-1 text-sm font-medium focus-visible:-outline-offset-2 " +
            (active === t.id
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground")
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
    <Link to="." hash={id} className="text-[13px] font-medium text-primary hover:underline">
      {children} →
    </Link>
  );
}
