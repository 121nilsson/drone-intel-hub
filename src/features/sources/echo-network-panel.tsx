import {
  ECHO_MIN_POSTS,
  ECHO_MIN_SHARE,
  type EchoNetwork,
  type EchoSnapshot,
} from "@/entities/source/echo-network";
import { pctPrecise } from "@/shared/ui/format";
import { EmptyNote, Panel } from "@/shared/ui/primitives";
import { useEchoNetworks } from "./use-echo-networks";

const nameOf = (s: EchoSnapshot, key: string) => s.names[key] ?? key;

/** One network: its outlets, and who carries whose text how often. */
export function EchoNetworkDetail({
  snapshot,
  network,
}: {
  snapshot: EchoSnapshot;
  network: EchoNetwork;
}) {
  return (
    <div className="inset-panel p-2">
      <p className="font-mono text-xs">
        {network.outlets.map((o) => nameOf(snapshot, o)).join(" · ")}
      </p>
      <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
        {network.links.map((l) => (
          <li key={`${l.echo}>${l.of}`}>
            {nameOf(snapshot, l.echo)} echoes {nameOf(snapshot, l.of)}: {l.shared} of {l.total}{" "}
            posts ({pctPrecise(l.share)}) in {l.windowDays} days
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What makes an echo network, and what the system does with one. */
export function EchoBar({ snapshot }: { snapshot: EchoSnapshot }) {
  return (
    <p className="text-xs text-muted-foreground">
      An outlet is an echo of another when at least {pctPrecise(ECHO_MIN_SHARE)} of its stored posts
      (and at least {ECHO_MIN_POSTS}) in the last {snapshot.windowDays} days duplicate, closely copy
      or cite that outlet. Outlets of one network count as one witness for an alias, a merge or a
      variant relation. {snapshot.posts} posts read.
    </p>
  );
}

/**
 * Outlets that habitually carry each other's text. Counted from the archive over the last 90 days:
 * the share of an outlet's stored posts that are duplicates of, near-identical to, or attributed
 * to another's. The identity gates count the outlets of one network as one witness.
 */
export function EchoNetworkPanel() {
  const { view, error } = useEchoNetworks();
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
        <EchoBar snapshot={snap} />
        {snap.networks.length === 0 && (
          <EmptyNote>No outlet pair clears the bar: no echo networks.</EmptyNote>
        )}
        {snap.networks.map((n) => (
          <EchoNetworkDetail key={n.id} snapshot={snap} network={n} />
        ))}
      </div>
    </Panel>
  );
}
