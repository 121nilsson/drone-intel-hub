import { useState, type ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { SearchInput } from "./fields";
import { Btn } from "./primitives";

/** One toggleable filter value. Pressed state is announced, not only coloured. */
export function FilterChip({
  pressed,
  onClick,
  children,
  title,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      title={title}
      className={cn(
        "inline-flex min-h-6 min-w-0 max-w-full shrink-0 cursor-pointer items-center rounded-sm border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors pointer-coarse:min-h-9",
        pressed
          ? "border-primary/40 bg-selected text-primary hover:border-primary"
          : "border-border bg-muted text-muted-foreground hover:border-input hover:text-foreground",
      )}
    >
      <span className="min-w-0 truncate">{children}</span>
    </button>
  );
}

/**
 * A labelled group of filter chips. Long lists (a hundred operator countries) show the first
 * `limit` options - callers order them by how often they occur - plus whatever is selected,
 * and open fully on request with a box to narrow them. A filter list the analyst has to scroll
 * past is a filter list nobody uses.
 */
export function FacetGroup({
  label,
  options,
  value,
  onToggle,
  render,
  searchText = (o) => o,
  limit = 12,
}: {
  label: string;
  options: readonly string[];
  value: readonly string[];
  onToggle: (option: string) => void;
  render?: (option: string) => ReactNode;
  searchText?: (option: string) => string;
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  if (!options.length) return null;
  const overflow = options.length > limit;
  const needle = query.trim().toLowerCase();
  const head = options.slice(0, limit);
  // Collapsed: the most frequent options plus anything selected. Opened: every option in
  // alphabetical order, which is how a long list is scanned for a known name.
  const shown = expanded
    ? options
        .filter((o) => !needle || searchText(o).toLowerCase().includes(needle))
        .sort((a, b) => searchText(a).localeCompare(searchText(b)))
    : [...head, ...value.filter((v) => !head.includes(v))];
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 flex w-full items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {value.length > 0 && (
          <span className="font-mono text-2xs text-primary">{value.length} on</span>
        )}
      </legend>
      {expanded && options.length > 2 * limit && (
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder={`Filter ${label.toLowerCase()}…`}
          label={`Filter ${label.toLowerCase()} options`}
          className="mb-2 w-full"
        />
      )}
      <div className="flex flex-wrap gap-1.5">
        {shown.map((o) => (
          <FilterChip key={o} pressed={value.includes(o)} onClick={() => onToggle(o)}>
            {render ? render(o) : o}
          </FilterChip>
        ))}
        {expanded && !shown.length && (
          <span className="text-xs text-muted-foreground">No option matches.</span>
        )}
      </div>
      {overflow && (
        <Btn
          variant="link"
          size="sm"
          onClick={() => {
            setExpanded((v) => !v);
            setQuery("");
          }}
          aria-expanded={expanded}
          className="mt-2"
        >
          {expanded ? "Show fewer" : `Show all ${options.length}`}
        </Btn>
      )}
    </fieldset>
  );
}

export interface ActiveFilter {
  id: string;
  label: ReactNode;
  /** Plain text for the remove button's accessible name. */
  text: string;
  clear: () => void;
}

/** The filters in force, each removable, so the view explains itself without the sidebar. */
export function ActiveFilters({
  filters,
  onClearAll,
}: {
  filters: readonly ActiveFilter[];
  onClearAll: () => void;
}) {
  if (!filters.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {filters.map((f) => (
        <button
          key={f.id}
          type="button"
          onClick={f.clear}
          aria-label={`Remove filter: ${f.text}`}
          className="inline-flex min-h-6 min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm border border-primary/40 bg-selected px-2 py-0.5 text-xs font-medium text-primary transition-colors hover:border-primary pointer-coarse:min-h-9"
        >
          <span className="min-w-0 truncate">{f.label}</span>
          <X className="size-3 shrink-0" aria-hidden />
        </button>
      ))}
      {filters.length > 1 && (
        <Btn variant="quiet" size="sm" onClick={onClearAll}>
          Clear all
        </Btn>
      )}
    </div>
  );
}

/**
 * Filters beside the results on wide screens; on phones and tablets the same panel opens as a
 * bottom sheet from a "Filters" button, so the results start at the top of the page instead of
 * under a hundred chips.
 */
export function FilterLayout({
  filters,
  activeCount,
  onClear,
  resultLabel,
  children,
}: {
  filters: ReactNode;
  activeCount: number;
  onClear?: () => void;
  /** Shown on the sheet's close button ("Show 42 systems"), so the analyst sees the effect. */
  resultLabel: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const header = (
    <div className="flex min-h-13 items-center justify-between gap-2 border-b border-border px-(--panel-pad) py-3">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <SlidersHorizontal className="size-4 text-primary" aria-hidden />
        Filters
      </h2>
      {activeCount > 0 && onClear && (
        <Btn variant="link" size="sm" onClick={onClear}>
          Clear {activeCount}
        </Btn>
      )}
    </div>
  );
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-6">
      <aside
        aria-label="Filters"
        className="hidden min-w-0 self-start rounded-lg border border-border bg-card lg:sticky lg:top-20 lg:block lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto"
      >
        {header}
        <div className="space-y-5 p-(--panel-pad)">{filters}</div>
      </aside>
      <div className="min-w-0 space-y-3">
        <Btn
          variant="ghost"
          className="w-full justify-between lg:hidden"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
        >
          <span className="inline-flex items-center gap-2">
            <SlidersHorizontal className="size-3.5" aria-hidden />
            Filters
          </span>
          {activeCount > 0 && <span className="text-primary">{activeCount} active</span>}
        </Btn>
        {children}
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          className="flex max-h-[85vh] flex-col gap-0 rounded-t-lg border-border bg-card p-0 lg:hidden"
        >
          <div className="border-b border-border px-(--panel-pad) py-3 pr-12">
            <SheetTitle className="flex items-center gap-2 text-base font-semibold">
              <SlidersHorizontal className="size-4 text-primary" aria-hidden />
              Filters
            </SheetTitle>
            <SheetDescription className="sr-only">Narrow the list below.</SheetDescription>
          </div>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-(--panel-pad)">{filters}</div>
          <div className="flex gap-2 border-t border-border px-(--panel-pad) py-3">
            {activeCount > 0 && onClear && (
              <Btn variant="ghost" onClick={onClear}>
                Clear
              </Btn>
            )}
            <Btn className="flex-1 justify-center" onClick={() => setOpen(false)}>
              {resultLabel}
            </Btn>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
