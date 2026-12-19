import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { NAV_GROUPS, SETTINGS, type NavPage } from "./nav-pages";
import { Eyebrow } from "./primitives";

const onPath = (path: string, to: string) =>
  to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`);

function usePath() {
  return useRouterState({ select: (s) => s.location.pathname });
}

const triggerCls =
  "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent pt-0.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:-outline-offset-2";
const activeTrigger = "border-primary text-foreground";

/** Desktop: one menu per group; the group holding the current page reads as active. */
export function DesktopNav() {
  const path = usePath();
  return (
    <nav aria-label="Main" className="hidden min-w-0 flex-1 gap-4 self-stretch lg:flex xl:gap-6">
      {NAV_GROUPS.map((g) => {
        const current = g.pages.find((p) => onPath(path, p.to));
        const active = current || g.also?.some((to) => onPath(path, to));
        return (
          <DropdownMenu key={g.label} modal={false}>
            <DropdownMenuTrigger
              className={cn(
                triggerCls,
                "cursor-pointer data-[state=open]:text-foreground",
                active && activeTrigger,
              )}
              title={current ? `${g.label} / ${current.label}` : undefined}
            >
              <span className="shrink-0">{g.label}</span>
              {current && <span className="truncate">/ {current.label}</span>}
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72">
              {g.pages.map((p) => (
                <DropdownMenuItem key={p.to} asChild>
                  <Link
                    to={p.to}
                    activeOptions={{ exact: p.to === "/" }}
                    className={cn(
                      "flex min-w-0 flex-col items-start gap-0",
                      onPath(path, p.to) && "bg-selected",
                    )}
                  >
                    <span className="font-medium">{p.label}</span>
                    <span className="text-xs text-muted-foreground">{p.hint}</span>
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      })}
      <Link to={SETTINGS.to} className={cn(triggerCls, onPath(path, SETTINGS.to) && activeTrigger)}>
        {SETTINGS.label}
      </Link>
    </nav>
  );
}

/** Phone and tablet drawer: the same groups as headings, every page one tap away. */
export function MobileNav({ onNavigate }: { onNavigate: () => void }) {
  const path = usePath();
  const item = (p: NavPage) => (
    <Link
      key={p.to}
      to={p.to}
      activeOptions={{ exact: p.to === "/" }}
      onClick={onNavigate}
      className={cn(
        "flex min-h-9 items-center rounded-md px-2 text-sm transition-colors pointer-coarse:min-h-11",
        onPath(path, p.to)
          ? "bg-selected font-medium text-primary"
          : "text-foreground hover:bg-secondary",
      )}
    >
      {p.label}
    </Link>
  );
  return (
    <nav aria-label="Main" className="space-y-4">
      {NAV_GROUPS.map((g) => (
        <div key={g.label}>
          <Eyebrow className="mb-1 px-2">{g.label}</Eyebrow>
          {g.pages.map(item)}
        </div>
      ))}
      <div className="border-t border-border pt-3">{item(SETTINGS)}</div>
    </nav>
  );
}
