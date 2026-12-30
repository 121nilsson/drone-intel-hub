import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState, type ReactNode } from "react";
import { ArrowRight, Search } from "lucide-react";
import { useDrones, useServices, useSystemNames } from "@/shared/infra/use-services";
import { droneHaystack } from "@/shared/infra/storage/local-repository";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { CountryBadge } from "./country-badge";
import { NAV_PAGES } from "./nav-pages";

type Hit =
  | { kind: "page"; key: string; to: string; label: string; hint: string }
  | {
      kind: "system";
      key: string;
      id: string;
      name: string;
      sub: string;
      domain: string;
      origin: string;
    };

/**
 * ⌘K: systems by any of their names, and the pages themselves ("procurement", "taxonomy"), so
 * the keyboard reaches everything the menus do. Arrow keys move, Enter opens.
 */
export function CommandSearch({
  open,
  onOpenChange,
  trigger,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactNode;
}) {
  const drones = useDrones();
  const names = useSystemNames();
  const { attached } = useServices();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const nav = useNavigate();
  const listId = useId();
  const searching = open && attached;
  const needle = q.trim().toLowerCase();
  const pages: Hit[] =
    searching && needle
      ? NAV_PAGES.filter((p) => `${p.label} ${p.hint}`.toLowerCase().includes(needle))
          .slice(0, 4)
          .map((p) => ({ kind: "page", key: `p:${p.to}`, ...p }))
      : [];
  const systems: Hit[] = searching
    ? drones
        .filter((d) => droneHaystack(d, names.of(d)).includes(needle))
        .slice(0, 8)
        .map((d) => ({
          kind: "system",
          key: `s:${d.id}`,
          id: d.id,
          name: names.of(d),
          sub: names.original(d.id) ?? "",
          domain: d.domain,
          origin: d.origin,
        }))
    : [];
  const hits = [...pages, ...systems];
  const sel = Math.min(at, Math.max(0, hits.length - 1));
  const selectionId = hits.length ? `${listId}-${sel}` : undefined;
  useEffect(() => {
    if (selectionId) document.getElementById(selectionId)?.scrollIntoView({ block: "nearest" });
  }, [selectionId]);

  const go = (h: Hit) => {
    onOpenChange(false);
    setQ("");
    setAt(0);
    if (h.kind === "page") void nav({ to: h.to });
    else void nav({ to: "/systems/$id", params: { id: h.id } });
  };
  return (
    <Dialog open={searching} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="top-16 flex max-h-[calc(100dvh-5rem)] max-w-xl translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:top-24 sm:max-h-[calc(100dvh-7rem)]">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">
          Search the catalog and navigation. Use the arrow keys to select a result and Enter to open
          it.
        </DialogDescription>
        <div className="flex min-h-14 shrink-0 items-center gap-2 border-b border-border bg-muted px-4 pr-14 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring">
          <Search className="size-4 text-muted-foreground" aria-hidden />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setAt(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setAt(Math.min(sel + 1, Math.max(0, hits.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setAt(Math.max(sel - 1, 0));
              } else if (e.key === "Enter" && hits[sel]) go(hits[sel]);
            }}
            placeholder="System, alias, Cyrillic name, or a page…"
            aria-label="Search systems and pages"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={selectionId}
            className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
          />
        </div>
        <ul id={listId} className="min-h-0 overflow-auto p-1.5" role="listbox" aria-label="Results">
          {hits.map((h, i) => (
            <li key={h.key} id={`${listId}-${i}`} role="option" aria-selected={i === sel}>
              <button
                type="button"
                tabIndex={-1}
                onMouseEnter={() => setAt(i)}
                onClick={() => go(h)}
                className={cn(
                  "flex min-h-(--row-height) w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-sm pointer-coarse:min-h-11",
                  i === sel && "bg-selected",
                )}
              >
                {h.kind === "page" ? (
                  <>
                    <span className="min-w-0">
                      <span className="block font-medium">{h.label}</span>
                      <span className="block text-xs text-muted-foreground">{h.hint}</span>
                    </span>
                    <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  </>
                ) : (
                  <>
                    <span className="min-w-0 truncate">
                      <span className="font-medium">{h.name}</span>{" "}
                      <span className="text-muted-foreground">{h.sub}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs text-muted-foreground">
                      {h.domain} · <CountryBadge code={h.origin} />
                    </span>
                  </>
                )}
              </button>
            </li>
          ))}
        </ul>
        {!hits.length && (
          <p role="status" className="px-4 pb-4 text-sm text-muted-foreground">
            No matches.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
