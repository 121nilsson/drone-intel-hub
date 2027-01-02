import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  fetchRelevanceGate,
  removeRelevanceHint,
  type RelevanceGateView,
} from "@/shared/infra/sources/relevance-gate.functions";
import { pctPrecise } from "@/shared/ui/format";
import { Btn, EmptyNote, Panel } from "@/shared/ui/primitives";

/** A rate is never shown without the count it comes from; with nothing read it is absent, not 0 %. */
function Rate({ n, d, label }: { n: number; d: number; label?: string }) {
  if (d === 0) return <span className="text-muted-foreground">nothing read</span>;
  return (
    <span className="font-mono">
      {pctPrecise(n / d)}{" "}
      <span className="text-muted-foreground">
        ({n}/{d}
        {label ? ` ${label}` : ""})
      </span>
    </span>
  );
}

export function RelevanceGatePanel() {
  const load = useServerFn(fetchRelevanceGate);
  const remove = useServerFn(removeRelevanceHint);
  const [view, setView] = useState<RelevanceGateView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notRemoved, setNotRemoved] = useState<string | null>(null);

  const reload = useCallback(() => {
    load()
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "could not load"));
  }, [load]);
  useEffect(reload, [reload]);

  if (error && !view)
    return (
      <Panel title="Relevance gate">
        <EmptyNote>The relevance gate report could not be loaded: {error}</EmptyNote>
      </Panel>
    );
  if (!view)
    return (
      <Panel title="Relevance gate">
        <EmptyNote>Loading...</EmptyNote>
      </Panel>
    );

  const { missRate: m, hints, enabled } = view;
  const o = m.overall;
  return (
    <Panel title="Relevance gate">
      <div className="space-y-2 text-sm">
        <div>
          Misses: <Rate n={o.misses} d={o.sampled} label="dropped posts read" />
          {o.unresolved > 0 && o.upper !== null && (
            <span className="text-muted-foreground">
              {" "}
              · up to {pctPrecise(o.upper)} once {o.unresolved} waiting for analysis are decided
            </span>
          )}
        </div>
        <div>
          Reader said no to a known-relevant post:{" "}
          <Rate n={m.controls.saidNo} d={m.controls.shown} label="controls" />
          {m.adjusted !== null && (
            <span className="text-muted-foreground">
              {" "}
              · misses corrected for that: {pctPrecise(m.adjusted)}
            </span>
          )}
        </div>
        <div className="text-xs text-muted-foreground">
          {o.falseAlarms} false alarm(s) (the reader said yes, the pipeline found no system) ·
          period {m.from.slice(0, 10)} to {m.to.slice(0, 10)}
          {enabled ? "" : " · relevance recovery is off"}
        </div>
        {m.bySource.length > 0 && (
          <div className="space-y-1 font-mono text-xs">
            {m.bySource.slice(0, 10).map((r) => (
              <div key={r.sourceId} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate">{r.sourceName}</span>
                <Rate n={r.misses} d={r.sampled} />
              </div>
            ))}
          </div>
        )}
        <div>
          <div className="mb-1 font-mono text-xs uppercase text-muted-foreground">
            Learned hint terms
          </div>
          {(notRemoved ?? error) && (
            <p role="alert" className="mb-1 text-xs text-destructive">
              {notRemoved ?? `The report could not be brought up to date: ${error}`}
            </p>
          )}
          {hints.length === 0 ? (
            <EmptyNote>None yet.</EmptyNote>
          ) : (
            <ul className="space-y-1 font-mono text-xs">
              {hints.map((h) => (
                <li key={h.term} className="flex items-center justify-between gap-3">
                  <span>
                    {h.term}{" "}
                    <span className="text-muted-foreground">
                      {h.analysed === 0
                        ? "no admitted post analysed yet"
                        : `${h.withSystem}/${h.analysed} admitted posts named a system`}
                    </span>
                  </span>
                  <Btn
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setNotRemoved(null);
                      void remove({ data: { term: h.term } })
                        .then(reload)
                        .catch((e: unknown) =>
                          setNotRemoved(
                            `"${h.term}" could not be removed: ${e instanceof Error ? e.message : String(e)}`,
                          ),
                        );
                    }}
                  >
                    Remove
                  </Btn>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Each hour a model reads up to 20 posts the gate dropped (spread across sources) and up to 5
        known-relevant posts as a check on itself. A dropped post that names a specific system
        verbatim goes back to the queue, and a miss is counted only once the pipeline analyses it
        into a system. Dropped posts keep their text for 14 days; a post never read in that time is
        gone. The rate is of posts dropped in the cached window (the newest 3000 stored posts) that
        were read, not of every dropped post. A removed term is never learned again.
      </p>
    </Panel>
  );
}
