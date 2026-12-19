import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { Consensus } from "@/entities/drone/consensus";

import type { SpecAttribute } from "@/entities/drone/types";
import { ConfidenceTag, Tag, StandingTag } from "@/shared/ui/primitives";
import { eyebrowClass } from "@/shared/ui/eyebrow-class";
import { asOf, previously, stepSources } from "./figure-change";
import { OwnSideTag } from "./source-profile-tag";
import { supportDetail } from "./source-profiles";

const grid =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.35fr)_minmax(0,1fr)_4.25rem_4rem]";

/**
 * The figures as a table whose rows open. A row keeps the columns of the header above it, so it is
 * its own button rather than the shared DisclosureRow, but opens with the same chevron.
 */
export function KeyFigures({
  specs,
  value,
  details,
  rowKey,
}: {
  specs: SpecAttribute[];
  value: (s: SpecAttribute) => Consensus;
  details: (s: SpecAttribute) => ReactNode;
  rowKey: (s: SpecAttribute) => string;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  if (!specs.length)
    return <p className="text-sm text-muted-foreground">No specifications recorded.</p>;
  return (
    <div className="mb-3 divide-y divide-border border-b border-border text-sm [overflow-wrap:anywhere]">
      <div aria-hidden className={eyebrowClass({ className: grid + " hidden pb-2 sm:grid" })}>
        <span className="pl-5">Attribute</span>
        <span>Value</span>
        <span>Spread</span>
        <span>Sources</span>
        <span>Conf.</span>
      </div>
      {specs.map((s) => {
        const key = rowKey(s);
        return (
          <FigureRow
            key={key}
            s={s}
            c={value(s)}
            open={open.has(key)}
            onToggle={() => toggle(key)}
            details={details}
          />
        );
      })}
    </div>
  );
}

function FigureRow({
  s,
  c,
  open,
  onToggle,
  details,
}: {
  s: SpecAttribute;
  c: Consensus;
  open: boolean;
  onToggle: () => void;
  details: (s: SpecAttribute) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={open ? "bg-secondary/30" : undefined}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={onToggle}
        className={
          grid +
          " w-full cursor-pointer py-2 text-left transition-colors hover:bg-secondary/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
        }
      >
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="flex items-center gap-1">
            <ChevronRight
              aria-hidden
              strokeWidth={1.5}
              className={
                "size-4 shrink-0 text-muted-foreground transition-transform" +
                (open ? " rotate-90" : "")
              }
            />
            {s.label}
          </span>
          <OwnSideTag support={c.support} />
        </span>
        <span className="col-start-1 row-start-2 flex flex-wrap items-center gap-1 pl-5 sm:col-auto sm:row-auto sm:pl-0">
          <span
            className={s.key === "unit_cost" ? "font-mono text-accent" : "font-mono text-primary"}
          >
            {c.display}
          </span>
          {c.disputed && <StandingTag state="disputed" />}
          {c.unconfirmed && <StandingTag state="unconfirmed" />}
          {c.stepChange && (
            <span className="text-xs text-muted-foreground">{asOf(c.stepChange)}</span>
          )}
        </span>
        <span className="hidden font-mono text-xs text-muted-foreground sm:block">
          <span className="sr-only">Spread </span>
          {c.observedSpread ? c.observedSpread.min + "–" + c.observedSpread.max : "—"}
        </span>
        <span className="col-start-2 row-start-2 font-mono text-xs sm:col-auto sm:row-auto">
          {c.sources}
          <span className="sm:sr-only"> source{c.sources === 1 ? "" : "s"}</span>
        </span>
        <span className="col-start-2 row-start-1 sm:col-auto sm:row-auto">
          <span className="sr-only">Confidence </span>
          <ConfidenceTag level={c.confidence} />
        </span>
      </button>
      {open && (
        <div id={id} className="space-y-1 pb-3 pl-5 text-xs text-muted-foreground">
          {s.discoveredBy === "ai" && <Tag tone="accent">AI-discovered</Tag>}
          {c.support && <p>{supportDetail(c.support)}</p>}
          {!!c.unconfirmedClaims && <p>{c.unconfirmedClaims} unconfirmed left out</p>}
          {c.stepChange && (
            <p>
              {previously(c.stepChange)} · {stepSources(c.stepChange)}
            </p>
          )}
          {c.observedSpread && (
            <p className="sm:hidden">
              Spread {c.observedSpread.min}–{c.observedSpread.max}
            </p>
          )}
          {details(s)}
        </div>
      )}
    </div>
  );
}
