import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ECHO_MIN_POSTS, ECHO_MIN_SHARE, type EchoSnapshot } from "@/entities/source/echo-network";
import {
  fetchEchoNetworks,
  type EchoNetworksView,
} from "@/shared/infra/sources/echo-network.functions";
import { pctPrecise } from "@/shared/ui/format";
import { EmptyNote, Panel } from "@/shared/ui/primitives";

const nameOf = (s: EchoSnapshot, key: string) => s.names[key] ?? key;

/**
 * Outlets that habitually carry each other's text. Counted from the archive over the last 90 days:
 * the share of an outlet's stored posts that are duplicates of, near-identical to, or attributed
 * to another's. The identity gates count the outlets of one network as one witness.
 */
export function EchoNetworkPanel() {
  const load = useServerFn(fetchEchoNetworks);
  const [view, setView] = useState<EchoNetworksView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    load()
      .then(setView)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "could not load"));
  }, [load]);

  if (error)
    return (
      <Panel title="Echo networks">
        <EmptyNote>The echo networks could not be loaded: {error}</EmptyNote>
      </Panel>
    );
  if (!view)
    return (
      <Panel title="Echo networks">
        <EmptyNote>Loading...</EmptyNote>
      </Panel>
    );
  const snap = view.snapshot;
  if (!snap)
    return (
      <Panel title="Echo networks">
        <EmptyNote>
          {view.note}. Identity gates count by attribution alone until it loads.
        </EmptyNote>
      </Panel>
    );
  return (
    <Panel title={`Echo networks · ${snap.networks.length}`}>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-muted-foreground">
          An outlet is an echo of another when at least {pctPrecise(ECHO_MIN_SHARE)} of its stored
          posts (and at least {ECHO_MIN_POSTS}) in the last {snap.windowDays} days duplicate,
          closely copy or cite that outlet. Outlets of one network count as one witness for an
          alias, a merge or a variant relation. {snap.posts} posts read.
        </p>
        {snap.networks.length === 0 && (
          <EmptyNote>No outlet pair clears the bar: no echo networks.</EmptyNote>
        )}
        {snap.networks.map((n) => (
          <div key={n.id} className="border border-border p-2">
            <p className="font-mono text-xs">{n.outlets.map((o) => nameOf(snap, o)).join(" · ")}</p>
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {n.links.map((l) => (
                <li key={`${l.echo}>${l.of}`}>
                  {nameOf(snap, l.echo)} echoes {nameOf(snap, l.of)}: {l.shared} of {l.total} posts
                  ({pctPrecise(l.share)}) in {l.windowDays} days
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Panel>
  );
}
