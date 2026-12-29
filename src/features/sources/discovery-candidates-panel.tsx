import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  fetchDiscoveryCandidates,
  type DiscoveryPanelView,
} from "@/shared/infra/sources/source-discovery.functions";
import { Btn, EmptyNote, Panel } from "@/shared/ui/primitives";
import { CANDIDATE_LABEL, restText } from "./discovery-text";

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

  const open = view.rows.filter((r) => r.headline);
  const shown = all ? view.rows : open;
  const rest = restText(view);
  return (
    <Panel title="Source discovery">
      <div className="space-y-2 text-sm">
        <div className="text-xs text-muted-foreground">
          Bar: {view.bar.citations} relevant posts from {view.bar.outlets} independent monitored
          outlets in 30 days
          {view.enabled ? "" : " · source discovery is off"}
        </div>
        {shown.length === 0 ? (
          <EmptyNote>No proposal is above the bar.</EmptyNote>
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
                <span className="shrink-0">{CANDIDATE_LABEL[r.state]}</span>
              </li>
            ))}
          </ul>
        )}
        {rest && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{rest}</span>
            <Btn size="sm" variant="quiet" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Hide them" : "Show them"}
            </Btn>
          </p>
        )}
        {all && view.total > view.rows.length && (
          <div className="text-xs text-muted-foreground">
            Showing the first {view.rows.length} of {view.total}.
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        A channel or outlet that is cited or linked to often enough is fetched on a later run. It is
        adopted if at least 30 % of its posts are on topic and one names a system in the catalogue.
        A candidate that failed its fetch test is recorded in the ledger with the reason and tried
        again after 30 days; the outcome is also in the job's run summary. This list is read from
        stored posts and the ledger: nothing is fetched to show it.
      </p>
    </Panel>
  );
}
