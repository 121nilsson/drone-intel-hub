import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { Check } from "@/entities/radar/checks";
import type { Reported } from "@/entities/radar/row";
import { SystemChip } from "@/shared/ui/links";
import { Tag } from "@/shared/ui/primitives";
import { RowToggle } from "@/shared/ui/row-toggle";
import { count } from "@/shared/ui/radar-words";
import {
  CHECK_LABEL,
  EVENTS_TEXT,
  besideText,
  checkText,
  explanations,
  kindsText,
  levelText,
  sidesText,
} from "./copy";

/** Which row of a panel is open: one at a time, kept by the panel and not by the row. */
export interface OpenRow {
  /** Names the panel's rows apart from another panel's of the same system. */
  list: string;
  id: string | undefined;
  toggle: (id: string) => void;
}

const detailsId = (list: string, id: string) => `radar-${list}-${id}`.replace(/\s+/g, "-");

/** The first cell of a row: what opens it, and the system or the name without an entry. */
export function RowName({
  row,
  open,
  linked = true,
}: {
  row: Pick<Reported, "id" | "name">;
  open: OpenRow;
  /** False for a name that has no entry to link to. */
  linked?: boolean;
}) {
  return (
    <div className="relative flex min-w-0 items-center gap-2 pointer-coarse:min-h-11">
      <RowToggle
        open={open.id === row.id}
        onToggle={() => open.toggle(row.id)}
        controls={detailsId(open.list, row.id)}
        label={`Details for ${row.name}`}
      />
      {linked ? (
        <SystemChip id={row.id} name={row.name} className="relative z-10" />
      ) : (
        <span className="min-w-0 text-sm font-medium text-foreground">{row.name}</span>
      )}
    </div>
  );
}

/** What explains part of a row. One that explains half of it or more stands out. */
export function MayExplain({ checks }: { checks: readonly Check[] }) {
  const found = explanations(checks);
  if (!found.length)
    return (
      <span className="text-xs text-muted-foreground">
        Nothing found in the checks that could be made
      </span>
    );
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {found.map((e) =>
        e.most ? (
          <Tag key={e.id} tone="warning">
            {e.text}
          </Tag>
        ) : (
          <span key={e.id}>{e.text}</span>
        ),
      )}
    </span>
  );
}

const linkClass =
  "inline-flex items-center font-medium text-primary underline-offset-[3px] hover:underline pointer-coarse:min-h-11";

/** Under an opened row: whose word it is, what was not counted, each check, and where to read on. */
export function RowDetails({
  row,
  open,
  checks,
  week,
  children,
}: {
  row: Reported;
  open: OpenRow;
  checks?: readonly Check[];
  /** The week of the events to link to; absent for a name, which has none. */
  week?: { from: string; to: string };
  /** What only this list says of a row. */
  children?: ReactNode;
}) {
  const events = EVENTS_TEXT[row.events];
  const beside = besideText(row);
  return (
    <div
      id={detailsId(open.list, row.id)}
      className="mt-2 space-y-3 rounded-md bg-muted/50 p-3 text-sm @3xl/table:mt-0"
    >
      <div className="space-y-1">
        <p className="text-foreground">{levelText(row)}</p>
        {children}
        <p className="text-muted-foreground">By outlet: {sidesText(row.sides)}</p>
        <p className="text-muted-foreground">{kindsText(row.sides)}</p>
        {row.carriedBy > 0 && (
          <p className="text-muted-foreground">
            {count(row.carriedBy, "more outlet")} copied the text.
          </p>
        )}
        {beside && <p className="text-muted-foreground">{beside}</p>}
        <p className="text-muted-foreground">
          <Tag tone="muted" className="mr-2">
            {events.label}
          </Tag>
          {events.text}
        </p>
      </div>
      {checks && (
        <div className="space-y-1.5">
          <p className="font-medium text-foreground">Other explanations, each check</p>
          <dl className="grid gap-x-4 gap-y-1 @3xl/table:grid-cols-[minmax(14rem,auto)_1fr]">
            {checks.map((c) => (
              <div key={c.id} className="@3xl/table:contents">
                <dt
                  className={c.value === "explains" ? "text-foreground" : "text-muted-foreground"}
                >
                  {CHECK_LABEL[c.id]}
                </dt>
                <dd className="min-w-0 text-muted-foreground">{checkText(c)}.</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {week && (
          <Link
            to="/events"
            search={{ system: row.id, days: 30, from: week.from, to: week.to }}
            className={linkClass}
          >
            Its events of the week
          </Link>
        )}
        <Link to="/dispatches" search={{ q: row.name }} className={linkClass}>
          Search the Feed for this name
        </Link>
      </p>
    </div>
  );
}
