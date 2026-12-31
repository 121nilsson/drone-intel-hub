import { useId, useState, type ReactNode } from "react";
import type { Check } from "@/entities/radar/checks";
import type { Reported } from "@/entities/radar/row";
import { DisclosureButton, DisclosureChevron } from "@/shared/ui/disclosure-row";
import { Tag } from "@/shared/ui/primitives";
import {
  CHECK_LABEL,
  EVENTS_TEXT,
  besideText,
  cannotTellText,
  checkText,
  count,
  sidesText,
} from "./copy";

/**
 * One system or name of a list: who it is, the sentence of counts, whose word it is, and what else
 * could explain it. The checks that explain something or cannot be answered stand on the row; those
 * that were looked at and not seen are behind "All checks".
 */
export function ReportedItem({
  name,
  row,
  children,
  checks,
}: {
  name: ReactNode;
  row: Reported;
  /** The sentence. */
  children: ReactNode;
  checks?: readonly Check[];
}) {
  const events = EVENTS_TEXT[row.events];
  const beside = besideText(row);
  return (
    <li className="min-w-0 space-y-1.5 border-t border-border py-3.5 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {name}
        <Tag tone="muted" title={events.title}>
          {events.label}
        </Tag>
      </div>
      <p className="text-sm text-foreground">{children}</p>
      <p className="text-xs text-muted-foreground">
        By outlet: {sidesText(row.sides)}.
        {row.carriedBy > 0 && ` Carried word for word by ${count(row.carriedBy, "more outlet")}.`}
        {beside && ` ${beside}`}
      </p>
      {checks && <Checks checks={checks} />}
    </li>
  );
}

function Checks({ checks }: { checks: readonly Check[] }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const listed = open ? checks : checks.filter((c) => c.value === "explains");
  const cannot = cannotTellText(checks);
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <h3 className="font-medium">Other explanations</h3>
      <div id={id} className="space-y-0.5">
        <dl className="space-y-0.5">
          {listed.map((c) => (
            <div key={c.id} className="flex flex-wrap gap-x-2">
              <dt className={c.value === "explains" ? "text-foreground" : undefined}>
                {CHECK_LABEL[c.id]}
              </dt>
              <dd className="min-w-0">{checkText(c)}</dd>
            </div>
          ))}
        </dl>
        {!open && cannot && <p>Cannot tell: {cannot}.</p>}
      </div>
      <DisclosureButton
        open={open}
        onToggle={() => setOpen((o) => !o)}
        controls={id}
        className="inline-flex w-auto items-center gap-1 rounded-sm"
      >
        <DisclosureChevron open={open} />
        All checks ({checks.length})
      </DisclosureButton>
    </div>
  );
}
