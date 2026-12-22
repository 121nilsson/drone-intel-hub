import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { cn } from "@/lib/utils";
import { eyebrowClass } from "./eyebrow-class";
import { ScrollFrame } from "./scroll-frame";
import { fixedMinWidth } from "./table-widths";

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Column width as a CSS length ("24%", "7rem"); the table is fixed-layout when any is set. */
  width?: string;
  className?: string;
  align?: "left" | "right";
  /** Makes the header a sort button; the page owns the sort state and the sorting. */
  sort?: { direction: "asc" | "desc" | null; onSort: () => void };
  /**
   * Where the column goes when the row is drawn as a card. `title` names the row (the first column
   * when no column says so), `aside` stands to the right of the title, `line` gets a line of its
   * own without a label, `field` (the default) is a label and its value, `none` is left out.
   */
  inCard?: "title" | "aside" | "line" | "field" | "none";
  /**
   * The value in a card, when it differs from the cell. Null leaves the column out of that card; a
   * field comes back, with its cell, where cards are wide enough to line up under each other.
   */
  cardCell?: (row: T) => ReactNode;
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <span className="font-mono text-2xs font-medium uppercase tracking-wider text-muted-foreground">
      {children}
    </span>
  );
}

/** `spoken` says the direction in words, for the buttons over cards: no header carries aria-sort. */
function SortButton<T>({ c, spoken = false }: { c: Column<T>; spoken?: boolean }) {
  const dir = c.sort?.direction;
  return (
    <button
      type="button"
      onClick={c.sort?.onSort}
      className="inline-flex cursor-pointer items-center gap-1 rounded-sm text-left uppercase tracking-wider hover:text-primary"
    >
      {c.header}
      {dir && <span aria-hidden>{dir === "asc" ? "↑" : "↓"}</span>}
      {dir && spoken && (
        <span className="sr-only">, {dir === "asc" ? "ascending" : "descending"}</span>
      )}
    </button>
  );
}

function HeaderCell<T>({ c, className }: { c: Column<T>; className?: string | undefined }) {
  const dir = c.sort?.direction;
  return (
    <th
      scope="col"
      aria-sort={
        c.sort ? (dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none") : undefined
      }
      className={cn(
        "h-(--control) px-3 py-2 font-mono text-2xs font-medium uppercase tracking-wider text-muted-foreground [overflow-wrap:normal] first:pl-(--panel-pad) last:pr-(--panel-pad)",
        c.align === "right" && "text-right",
        dir && "text-primary",
        className,
      )}
    >
      {c.sort ? <SortButton c={c} /> : c.header}
    </th>
  );
}

/**
 * How a card lays out its labelled values where it is narrow: `inline` puts label and value on one
 * line, `stacked` the label above a long value, `grid` two short values side by side. Where the
 * card has room, all three spread the values over as many columns as fit.
 */
export type CardLayout = "inline" | "stacked" | "grid";

const FIELDS: Record<CardLayout, { list: string; field: string; label: string; value: string }> = {
  inline: {
    list: "gap-y-1 text-xs @lg/table:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] @lg/table:text-sm",
    field: "flex items-baseline justify-between gap-3 @lg/table:block",
    label: "max-w-[45%] shrink-0 @lg/table:max-w-none",
    value: "text-right @lg/table:text-left",
  },
  stacked: {
    list: "gap-y-3 text-sm @lg/table:grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]",
    field: "space-y-0.5",
    label: "",
    value: "",
  },
  grid: {
    list: "grid-cols-2 gap-y-2 text-sm @lg/table:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]",
    field: "",
    label: "",
    value: "",
  },
};

/**
 * The card a row becomes when the table has no room: the title column on the first line, and the
 * other columns where their `inCard` puts them, by default a label and its value. Columns are the
 * description of the row, so a table that only gave columns still reads on a narrow screen.
 */
export function RowCard<T>({
  columns,
  row,
  layout = "inline",
}: {
  columns: readonly Column<T>[];
  row: T;
  layout?: CardLayout;
}) {
  const title = columns.find((c) => c.inCard === "title") ?? columns[0];
  const rest = columns
    .filter((c) => c !== title && c.inCard !== "none")
    .map((c) => ({ c, value: (c.cardCell ?? c.cell)(row) }));
  const stated = rest.filter(({ value }) => value !== null && value !== undefined);
  const asides = stated.filter(({ c }) => c.inCard === "aside");
  const lines = stated.filter(({ c }) => c.inCard === "line");
  const fields = rest.filter(({ c }) => c.inCard === undefined || c.inCard === "field");
  const look = FIELDS[layout];
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex min-w-0 items-start justify-between gap-3">
        {title && (
          <div className="min-w-0 flex-1 font-medium">{(title.cardCell ?? title.cell)(row)}</div>
        )}
        {asides.length > 0 && (
          <div className="flex max-w-[50%] shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 text-right text-xs">
            {asides.map(({ c, value }) => (
              <div key={c.id} className="min-w-0">
                {value}
              </div>
            ))}
          </div>
        )}
      </div>
      {lines.map(({ c, value }) => (
        <div key={c.id} className="min-w-0 text-sm">
          {value}
        </div>
      ))}
      {fields.length > 0 && (
        <dl className={cn("grid gap-x-4", look.list)}>
          {fields.map(({ c, value }) => {
            const unstated = value === null || value === undefined;
            return (
              <div
                key={c.id}
                className={cn("min-w-0", look.field, unstated && "hidden @lg/table:block")}
              >
                <dt className={eyebrowClass({ className: look.label })}>{c.header}</dt>
                <dd className={cn("min-w-0", look.value)}>{unstated ? c.cell(row) : value}</dd>
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}

/**
 * The width a table needs, as a container-query step. Class names are written out because Tailwind
 * only builds the ones it can read in the source.
 */
const TABLE_FROM = {
  xl: { rem: 36, list: "@xl/table:hidden", table: "hidden @xl/table:block" },
  "2xl": { rem: 42, list: "@2xl/table:hidden", table: "hidden @2xl/table:block" },
  "3xl": { rem: 48, list: "@3xl/table:hidden", table: "hidden @3xl/table:block" },
  "4xl": { rem: 56, list: "@4xl/table:hidden", table: "hidden @4xl/table:block" },
  "5xl": { rem: 64, list: "@5xl/table:hidden", table: "hidden @5xl/table:block" },
  "6xl": { rem: 72, list: "@6xl/table:hidden", table: "hidden @6xl/table:block" },
} as const;

export type TableFrom = keyof typeof TABLE_FROM;

type Layout = "list" | "table" | "both" | "unmeasured";

const never = () => () => {};

// The table's own width decides, not the window's: a filter column, a sidebar or a panel inside a
// panel takes room that the window does not know of. The server cannot measure, so it and the first
// hydration render draw both layouts and let a container query pick one: a phone paints cards from
// the start and a browser without JavaScript keeps them. A mount in the browser measures before it
// draws any row, so only the layout that fits is ever built.
function useLayout(frame: RefObject<HTMLDivElement | null>, from: number | null): Layout {
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true,
  );
  const [roomy, setRoomy] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const el = frame.current;
    if (from === null || !el) return;
    const fits = () => {
      const width = el.clientWidth;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      // Zero is a frame that is not on screen (or a test without layout): nothing to fit.
      return width === 0 || width >= from * rem;
    };
    let shown = fits();
    setRoomy(shown);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const next = fits();
      if (next === shown) return;
      shown = next;
      // Before the browser paints: a long list takes a while to draw, and until then the reader
      // would see the old layout squeezed into the new width.
      flushSync(() => setRoomy(next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [frame, from]);
  if (from === null) return "table";
  if (roomy === null) return hydrating ? "both" : "unmeasured";
  return roomy ? "table" : "list";
}

/**
 * A table where there is room for one, and a list of cards where there is not: a phone, a tablet or
 * a narrow panel gets one readable row at a time instead of squeezed columns. Pages describe
 * columns and may draw their own `card`; without one the columns become a card (`RowCard`).
 * `cards={false}` keeps the table at every width, for the rare table that is only meaningful as a
 * grid; add `pinned` so its first column stays in sight. The layout, header style and row rules
 * live here once.
 *
 * Crossing `tableFrom` draws the rows anew, so state kept inside a cell (an open part, a half-typed
 * field) and the focus are lost there: keep what must survive a turned tablet in the page.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  card,
  cardLayout = "inline",
  cards = true,
  tableFrom = "2xl",
  narrow,
  pinned = false,
  minWidth,
  label,
  testId,
  cardTestId,
  bare = false,
  sections,
  below,
}: {
  columns: readonly Column<T>[];
  rows: readonly T[];
  /**
   * Optional labelled groups of the same rows ("Performance", "Physical"). Every row still shows;
   * a heading row only says what the rows below it describe. Takes the place of `rows`.
   */
  sections?: readonly { id: string; label: string; rows: readonly T[] }[];
  rowKey: (row: T) => string;
  card?: (row: T) => ReactNode;
  /** How the values of a card stand where it is narrow. Custom cards own their layout. */
  cardLayout?: CardLayout;
  /** False keeps the table at every width, with no cards (for a grid that only reads as a grid). */
  cards?: boolean;
  /** The width of its own frame from which the table is drawn; narrower than that, cards. */
  tableFrom?: TableFrom;
  /** Takes the place of all the cards, for a grid that reads better one row at a time. */
  narrow?: () => ReactNode;
  /** Keeps the first column in place while the rest scrolls sideways. */
  pinned?: boolean;
  /** Below this width the table scrolls inside its frame rather than squeezing its columns. */
  minWidth?: string;
  label: string;
  testId?: string;
  cardTestId?: string;
  /** Inside a Panel: no frame of its own, rows divided by rules, so it is not a box in a box. */
  bare?: boolean;
  /** Content of a row that spans the whole width under it, in the table and in the card. */
  below?: (row: T) => ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const from = TABLE_FROM[tableFrom];
  const layout = useLayout(frame, cards || narrow ? from.rem : null);
  const both = layout === "both";
  const groups = sections ?? [{ id: "", label: "", rows }];
  const fixed = columns.some((c) => c.width);
  const least = minWidth ?? fixedMinWidth(columns);
  const sortable = columns.filter((c) => c.sort);
  const drawCard =
    card ?? ((row: T) => <RowCard columns={columns} row={row} layout={cardLayout} />);

  const list = (layout === "list" || both) && (
    <div className={cn(both && from.list)}>
      {narrow ? (
        narrow()
      ) : (
        <>
          {sortable.length > 0 && (
            <div
              role="group"
              aria-label={`Sort ${label}`}
              className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-2xs font-medium uppercase tracking-wider text-muted-foreground"
            >
              <span>Sort by</span>
              {sortable.map((c) => (
                <span key={c.id} className={cn(c.sort?.direction && "text-primary")}>
                  <SortButton c={c} spoken />
                </span>
              ))}
            </div>
          )}
          <ul
            className={cn(
              "divide-y divide-border",
              !bare && "overflow-hidden rounded-lg border border-border bg-card",
            )}
            aria-label={label}
            data-testid={cardTestId}
          >
            {groups.map((g) => [
              g.label && (
                <li
                  key={`h-${g.id}`}
                  className={cn("pb-1 pt-4", bare ? "first:pt-0" : "px-(--panel-pad)")}
                >
                  <SectionLabel>{g.label}</SectionLabel>
                </li>
              ),
              ...g.rows.map((row) => (
                <li
                  key={rowKey(row)}
                  className={cn(
                    "min-w-0 [overflow-wrap:anywhere]",
                    bare ? "py-3 first:pt-0 last:pb-0" : "px-(--panel-pad) py-3",
                  )}
                >
                  {drawCard(row)}
                  {below?.(row)}
                </li>
              )),
            ])}
          </ul>
        </>
      )}
    </div>
  );

  // The first column of a pinned table covers the cells that pass behind it, so it carries the
  // surface it lies on: a card, or the inset of an opened row (`--pin-surface`).
  const pin = pinned
    ? "first:sticky first:left-0 first:z-10 first:bg-(--pin-surface,var(--card)) group-hover/row:first:bg-muted first:shadow-[1px_0_0_var(--border)]"
    : undefined;

  const table = (layout === "table" || both) && (
    <div className={cn(!bare && "rounded-lg border border-border bg-card", both && from.table)}>
      <ScrollFrame label={label} pinned={pinned} className={bare ? undefined : "rounded-[inherit]"}>
        <table
          className={cn(
            "w-full border-collapse text-sm tabular-nums",
            fixed && "table-fixed",
            // Bare tables align with the panel's own padding instead of indenting the edges.
            bare && "[&_:is(td,th):first-child]:pl-0 [&_:is(td,th):last-child]:pr-0",
          )}
          style={least ? { minWidth: least } : undefined}
          aria-label={label}
          data-testid={testId}
        >
          {fixed && (
            <colgroup>
              {columns.map((c) => (
                <col key={c.id} style={c.width ? { width: c.width } : undefined} />
              ))}
            </colgroup>
          )}
          <thead>
            <tr className="border-b border-border text-left">
              {columns.map((c) => (
                <HeaderCell key={c.id} c={c} className={pin} />
              ))}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.id} className="divide-y divide-border">
              {g.label && (
                <tr>
                  <th
                    colSpan={columns.length}
                    scope="colgroup"
                    className="px-3 pb-1 pt-4 text-left font-normal first:pl-(--panel-pad)"
                  >
                    <SectionLabel>{g.label}</SectionLabel>
                  </th>
                </tr>
              )}
              {g.rows.map((row) => {
                const under = below?.(row);
                const spans = under !== undefined && under !== null;
                return [
                  <tr
                    key={rowKey(row)}
                    className={cn(
                      "group/row h-(--row-height) align-middle transition-colors hover:bg-muted",
                      // The rule goes under what belongs to the row, not between the two.
                      spans && "border-b-0",
                    )}
                  >
                    {columns.map((c) => (
                      <td
                        key={c.id}
                        className={cn(
                          // A word breaks only when it is longer than its whole column. The panel
                          // around allows a break anywhere, which lets a column shrink to a letter.
                          "min-w-0 px-3 py-2 [overflow-wrap:break-word] first:pl-(--panel-pad) last:pr-(--panel-pad)",
                          c.align === "right" && "text-right",
                          pin,
                          c.className,
                        )}
                      >
                        {c.cell(row)}
                      </td>
                    ))}
                  </tr>,
                  spans && (
                    <tr key={`${rowKey(row)}-below`}>
                      <td colSpan={columns.length} className="px-(--panel-pad) pb-3">
                        {under}
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          ))}
        </table>
      </ScrollFrame>
    </div>
  );
  return (
    <div ref={frame} className="@container/table min-w-0">
      {list}
      {table}
    </div>
  );
}
