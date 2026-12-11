import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import type { CandidateState } from "@/entities/source/discovery-view";
import {
  fetchDiscoveryCandidates,
  type DiscoveryPanelView,
} from "@/shared/infra/sources/source-discovery.functions";
import { Btn, EmptyNote, Panel } from "@/shared/ui/primitives";

const LABEL: Record<CandidateState, string> = {
  meets_bar: "meets the bar",
  on_probation: "on probation",
  confirmed: "confirmed",
  withdrawn: "withdrawn",
  removed: "removed",
  declined: "turned down",
  blocked: "blocked",
  below_bar: "below the bar",
};

/** Channels and outlets the system has seen cited, and where each stands in the discovery loop. */
export function DiscoveryCandidatesPanel() {
  const load = useServerFn(fetchDiscoveryCandidates);
  const [view, setView] = useState<DiscoveryPanelView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);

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
      <Panel title="Source discovery">
        <EmptyNote>The discovery candidates could not be loaded: {error}</EmptyNote>
      </Panel>
    );
  if (!view)
    return (
      <Panel title="Source discovery">
        <EmptyNote>Loading...</EmptyNote>
      </Panel>
    );

  const shown = all ? view.rows : view.rows.filter((r) => r.headline);
  const hidden = view.rows.length - shown.length;
  return (
    <Panel title="Source discovery">
      <div className="space-y-2 text-sm">
        <div className="text-xs text-muted-foreground">
          Bar: {view.bar.citations} relevant posts from {view.bar.outlets} independent monitored
          outlets in 30 days
          {view.enabled ? "" : " · source discovery is off"}
        </div>
        {shown.length === 0 ? (
          <EmptyNote>No candidate is close to the bar.</EmptyNote>
        ) : (
          <ul className="space-y-1 font-mono text-xs">
            {shown.map((r) => (
              <li key={`${r.state}:${r.key}`} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  {r.handle}
                  <span className="block text-muted-foreground">
                    {r.citations} post(s) from {r.outlets} outlet(s)
                    {r.citedBy.length > 0 ? ` (${r.citedBy.slice(0, 4).join(", ")})` : ""} ·{" "}
                    {r.detail}
                  </span>
                </span>
                <span className="shrink-0">{LABEL[r.state]}</span>
              </li>
            ))}
          </ul>
        )}
        {(hidden > 0 || all) && (
          <Btn size="sm" variant="quiet" onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all (${hidden} more)`}
          </Btn>
        )}
        {view.total > view.rows.length && (
          <div className="text-xs text-muted-foreground">
            Showing the first {view.rows.length} of {view.total}.
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        A cited channel or outlet that meets the bar is fetched on a later run and adopted if it
        yields relevant posts. A candidate that failed its fetch test is recorded in the ledger with
        the reason and tried again after 30 days; the outcome is also in the job's run summary. This
        list is read from stored posts and the ledger: nothing is fetched to show it.
      </p>
    </Panel>
  );
}
