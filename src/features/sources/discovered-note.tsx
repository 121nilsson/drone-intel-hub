import type { MonitoredSource } from "@/entities/source/types";
import { useDispatches } from "@/shared/infra/use-services";
import { ExternalSourceLink } from "@/shared/ui/links";

/**
 * What the system says about a source it found itself. There is no approval button: the
 * analyst's levers are the Auto switch and Remove, and either one outranks the loop.
 */
export function DiscoveredNote({ s }: { s: MonitoredSource }) {
  const dispatches = useDispatches();
  const d = s.discovered;
  if (!d) return null;
  const date = (iso: string) => iso.slice(0, 10);
  const state = d.withdrawnAt
    ? `withdrawn: ${d.withdrawnReason ?? "no relevant posts"}`
    : d.confirmedAt
      ? `confirmed ${date(d.confirmedAt)}`
      : `on probation until ${date(d.probationUntil)}`;
  const cited = dispatches.filter((p) => d.sample.includes(p.id));
  return (
    <p className="mt-1 font-mono text-[11px] text-accent">
      Found by the system: cited {d.citations} times by {d.citedBy.join(", ")}, {state}.
      {cited.length > 0 && (
        <>
          {" "}
          Cited in{" "}
          {cited.map((p, i) => (
            <span key={p.id}>
              {i > 0 && ", "}
              {p.url ? (
                <ExternalSourceLink href={p.url} className="font-mono text-[11px]">
                  {p.sourceName}
                </ExternalSourceLink>
              ) : (
                p.sourceName
              )}
            </span>
          ))}
          .
        </>
      )}
    </p>
  );
}
