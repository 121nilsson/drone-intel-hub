import { Loading, Num, Panel } from "@/shared/ui/primitives";
import { RECENT_DAYS } from "./candidate-facts";
import type { FlowFigures, Outcome } from "./flow-figures";
import type { QueueFlow } from "./use-queue-flow";

const OUTCOME: Record<Outcome, { label: string; note: string }> = {
  merged: { label: "Merged", note: "into a system the catalogue has" },
  promoted: { label: "New systems", note: "added to the catalogue" },
  setAside: { label: "Set aside", note: "nothing backed them in time" },
};

/** What became of the candidates the system settled by itself. */
export function OutcomesPanel({
  flow,
  figures,
}: {
  flow: QueueFlow["status"];
  figures: FlowFigures | null;
}) {
  if (!figures)
    return (
      <Panel title="What became of them">
        {flow === "loading" ? (
          <Loading label="Counting outcomes…" />
        ) : (
          <p className="text-sm text-muted-foreground">The outcomes could not be counted.</p>
        )}
      </Panel>
    );
  return (
    <Panel
      title="What became of them"
      right={
        <span className="text-xs text-muted-foreground">settled in the last 14 days and today</span>
      }
    >
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
        {figures.outcomes.map((o) => (
          <div key={o.outcome} className="min-w-0">
            <dt className="text-sm font-medium">{OUTCOME[o.outcome].label}</dt>
            <dd>
              <Num className="text-xl">{o.count.toLocaleString("en-US")}</Num>{" "}
              {figures.settled > 0 && (
                <span className="text-sm text-muted-foreground">
                  <Num>{o.percent}</Num>%
                </span>
              )}
              <p className="text-xs text-muted-foreground">{OUTCOME[o.outcome].note}</p>
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        In and out per day are averages of the last {RECENT_DAYS} whole days. About{" "}
        {figures.againPerDay.toLocaleString("en-US")} of the{" "}
        {figures.inPerDay.toLocaleString("en-US")} that come in a day are from posts read once more,
        which replaces the earlier reading without counting as out.
      </p>
    </Panel>
  );
}
