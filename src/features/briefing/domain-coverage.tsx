import { DOMAINS, type Domain, type DroneScope } from "@/entities/drone/types";
import { Card, Num } from "@/shared/ui/primitives";

interface Classed {
  domain: Domain;
  scope?: DroneScope;
}

/**
 * The systems reported this week by domain, drones and counter-drone systems apart. Most entries
 * are not classed yet, which is said with a count instead of being guessed at.
 */
export function DomainCoverage({ reported }: { reported: readonly { drone: Classed }[] }) {
  return (
    <Card className="px-(--panel-pad) py-3">
      <h2 className="sr-only">Systems reported this week by domain</h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-[13px] lg:grid-cols-4">
        {DOMAINS.map((domain) => {
          const mine = reported.filter((r) => r.drone.domain === domain).map((r) => r.drone.scope);
          const of = (scope: DroneScope | undefined) => mine.filter((s) => s === scope).length;
          const parts = [
            [of("unmanned"), of("unmanned") === 1 ? "drone" : "drones"],
            [of("counter_uas"), "counter-drone"],
            [of("other"), "other"],
            [of(undefined), "not classed"],
          ] as const;
          return (
            <div key={domain} className="min-w-0">
              <dt className="font-medium">
                {domain} <Num>{mine.length}</Num>
              </dt>
              <dd className="text-xs text-muted-foreground tabular-nums">
                {parts
                  .filter(([count], i) => count > 0 || i < 2)
                  .map(([count, word]) => `${count} ${word}`)
                  .join(", ")}
              </dd>
            </div>
          );
        })}
      </dl>
    </Card>
  );
}
