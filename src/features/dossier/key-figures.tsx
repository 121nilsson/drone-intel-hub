import type { ReactNode } from "react";
import type { Consensus } from "@/entities/drone/consensus";

import type { SpecAttribute } from "@/entities/drone/types";
import { ConfidenceTag, Tag } from "@/shared/ui/primitives";
import { asOf, previously, stepSources } from "./figure-change";
import { OwnSideTag } from "./source-profile-tag";
import { supportDetail } from "./source-profiles";

const grid =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.35fr)_minmax(0,1fr)_4.25rem_4rem]";

/** A native disclosure keeps every source button keyboard accessible, even on narrow screens. */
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
  if (!specs.length)
    return <p className="text-sm text-muted-foreground">No specifications recorded.</p>;
  return (
    <div className="mb-3 divide-y divide-border border-b border-border text-sm [overflow-wrap:anywhere]">
      <div
        aria-hidden
        className={
          grid +
          " hidden pb-2 font-mono text-[11px] uppercase tracking-widest text-muted-foreground sm:grid"
        }
      >
        <span className="pl-5">Attribute</span>
        <span>Value</span>
        <span>Spread</span>
        <span>Sources</span>
        <span>Conf.</span>
      </div>
      {specs.map((s) => {
        const c = value(s);
        return (
          <details key={rowKey(s)} className="group/figure open:bg-secondary/30">
            <summary
              className={
                grid +
                " cursor-pointer list-none py-2 hover:bg-secondary/50 [&::-webkit-details-marker]:hidden"
              }
            >
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="w-3 shrink-0 text-[10px] group-open/figure:rotate-90"
                  >
                    ▶
                  </span>
                  {s.label}
                </span>
                <OwnSideTag support={c.support} />
              </span>
              <span className="col-start-1 row-start-2 flex flex-wrap items-center gap-1 pl-5 sm:col-auto sm:row-auto sm:pl-0">
                <span
                  className={
                    s.key === "unit_cost" ? "font-mono text-accent" : "font-mono text-primary"
                  }
                >
                  {c.display}
                </span>
                {c.disputed && <Tag tone="danger">Disputed</Tag>}
                {c.unconfirmed && <Tag tone="muted">Unconfirmed</Tag>}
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
            </summary>
            <div className="space-y-1 pb-3 pl-5 text-xs text-muted-foreground">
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
          </details>
        );
      })}
    </div>
  );
}
