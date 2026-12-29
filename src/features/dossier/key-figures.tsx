import { Fragment, useId, useState, type ReactNode } from "react";
import type { Capability } from "@/entities/drone/capabilities";
import { alsoText, spreadText } from "@/entities/drone/consensus";
import type { SpecAttribute } from "@/entities/drone/types";
import { DisclosureButton, DisclosureChevron } from "@/shared/ui/disclosure-row";
import { Eyebrow, Tag } from "@/shared/ui/primitives";
import { eyebrowClass } from "@/shared/ui/eyebrow-class";
import { asOf } from "./figure-change";
import { FigureDetails, Standing } from "./figure-details";
import { OwnSideTag } from "./source-profile-tag";
import { grouped, groupedSpread } from "@/shared/ui/format";

const grid =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.6fr)_minmax(0,1fr)_4.25rem]";

/**
 * The figures as a table, one row per attribute, whose rows open to what stands behind them. A row
 * keeps the columns of the header above it, so it is its own button rather than the shared
 * DisclosureRow, but opens with the same chevron.
 */
export function KeyFigures({
  sections,
  read,
  chips,
  rowKey,
}: {
  sections: readonly { id: string; label: string; specs: readonly SpecAttribute[] }[];
  read: (s: SpecAttribute) => Capability;
  chips: (s: SpecAttribute) => ReactNode;
  rowKey: (s: SpecAttribute) => string;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  if (!sections.length)
    return <p className="text-sm text-muted-foreground">No specifications recorded.</p>;
  return (
    <div className="mb-3 divide-y divide-border border-b border-border text-sm [overflow-wrap:anywhere]">
      <div aria-hidden className={eyebrowClass({ className: grid + " hidden pb-2 sm:grid" })}>
        <span className="pl-5">Attribute</span>
        <span>Value</span>
        <span>Spread</span>
        <span>Sources</span>
      </div>
      {sections.map((section) => (
        <Fragment key={section.id}>
          <Eyebrow as="h3" className="pt-4 pb-1.5">
            {section.label}
          </Eyebrow>
          {section.specs.map((s) => {
            const key = rowKey(s);
            return (
              <FigureRow
                key={key}
                of={read(s)}
                open={open.has(key)}
                onToggle={() => toggle(key)}
                chips={chips}
              />
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}

function FigureRow({
  of,
  open,
  onToggle,
  chips,
}: {
  of: Capability;
  open: boolean;
  onToggle: () => void;
  chips: (s: SpecAttribute) => ReactNode;
}) {
  const id = useId();
  const { spec: s, figure: c } = of;
  return (
    <div className={open ? "bg-secondary/30" : undefined} data-testid={`spec-${s.key}`}>
      <DisclosureButton
        open={open}
        onToggle={onToggle}
        controls={open ? id : undefined}
        className={grid + " py-2"}
      >
        <span className="col-span-2 flex flex-wrap items-center gap-x-2 gap-y-1 sm:col-span-1">
          <span className="flex items-center gap-1">
            <DisclosureChevron open={open} />
            {s.label}
          </span>
          <OwnSideTag support={c.support} />
        </span>
        <span className="flex flex-wrap items-center gap-1.5 pl-5 sm:pl-0">
          <span
            className={s.key === "unit_cost" ? "font-mono text-accent" : "font-mono text-primary"}
          >
            {grouped(c.display)}
          </span>
          {alsoText(c) && (
            <span className="text-xs text-muted-foreground">{grouped(alsoText(c))}</span>
          )}
          <Standing of={of} />
          {c.stepChange && (
            <span className="text-xs text-muted-foreground">{asOf(c.stepChange)}</span>
          )}
        </span>
        <span className="hidden font-mono text-xs text-muted-foreground sm:block">
          <span className="sr-only">Spread </span>
          {groupedSpread(spreadText(c)) || "—"}
        </span>
        <span className="font-mono text-xs">
          {c.sources} <span className="sm:sr-only">source{c.sources === 1 ? "" : "s"}</span>
        </span>
      </DisclosureButton>
      {open && (
        <div id={id} className="pb-3 pl-5">
          {s.discoveredBy === "ai" && (
            <Tag tone="accent" className="mb-1">
              AI-discovered
            </Tag>
          )}
          <FigureDetails of={of} chips={chips(s)} />
        </div>
      )}
    </div>
  );
}
