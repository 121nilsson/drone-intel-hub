import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import type { GapOutcome } from "@/entities/drone/collection-gaps";
import {
  fetchGapCollection,
  type GapCollectionView,
} from "@/shared/infra/sources/gap-collection.functions";
import { EmptyNote, Panel } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";

const OUTCOME: Record<GapOutcome, string> = {
  filled: "filled",
  not_filled: "not filled",
  nothing_kept: "nothing kept",
  waiting: "waiting",
};

const KIND: Record<string, string> = {
  missing_figure: "missing figure",
  next_check: "next check",
  never_seen: "never seen",
  new_name: "second outlet",
  alias_second_source: "alias, second source",
  scope_second_source: "scope, second source",
  missing_propulsion: "propulsion",
};

/** What the system searched the web for, what it kept, and whether the gap closed (n of N). */
export function GapCollectionPanel() {
  const load = useServerFn(fetchGapCollection);
  const [view, setView] = useState<GapCollectionView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    load()
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "could not load"));
  }, [load]);

  if (error)
    return (
      <Panel title="Gap collection">
        <EmptyNote>The gap collection report could not be loaded: {error}</EmptyNote>
      </Panel>
    );
  if (!view)
    return (
      <Panel title="Gap collection">
        <EmptyNote>Loading...</EmptyNote>
      </Panel>
    );

  const { summary, rows } = view;
  return (
    <Panel title="Gap collection">
      <div className="space-y-2 text-sm">
        <div>
          Gaps closed:{" "}
          {summary.judged === 0 ? (
            <span className="text-muted-foreground">no search is old enough to judge yet</span>
          ) : (
            <span className="font-mono">
              {summary.filled}/{summary.judged}{" "}
              <span className="text-muted-foreground">searches a day old or more</span>
            </span>
          )}
        </div>
        <div className="text-xs text-muted-foreground">
          {view.provider === "none"
            ? "No search provider configured (set BRAVE_SEARCH_API_KEY or SEARXNG_URL): nothing is searched."
            : `Provider ${view.provider} · ${view.usedToday} of ${view.dailyBudget} searches used in the last 24 hours`}
          {view.enabled ? "" : " · gap collection is off"}
        </div>
        {rows.length === 0 ? (
          <EmptyNote>Nothing searched yet.</EmptyNote>
        ) : (
          <ul className="space-y-1 font-mono text-xs">
            {rows.map((r) => (
              <li key={r.eventId} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="text-muted-foreground">{KIND[r.kind] ?? r.kind}</span> {r.query}
                  <span className="block text-muted-foreground">
                    {r.results} result(s), {r.kept} kept
                    {r.kept > 0 ? `, ${r.processed}/${r.kept} analysed` : ""} ·{" "}
                    <TimeAgo iso={r.at} />
                  </span>
                </span>
                <span className="shrink-0">{OUTCOME[r.outcome]}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Every few hours the system searches the web for a key figure a recently reported system
        lacks, a check its own brief lists, a reference system no kept post has ever named, and a
        second outlet for a new name in the queue that only one outlet has reported. A page is kept
        only if it passes the relevance gate and names the system (and, for a new name, comes from
        another outlet); the ordinary pipeline then reads it like any post. A second-outlet search
        counts as filled when a post it kept was read under that name and the name was promoted or
        merged. An outlet found only this way is not counted as an established witness for identity
        decisions.
      </p>
    </Panel>
  );
}
