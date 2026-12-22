import { useMemo } from "react";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  accuracyStandings,
  kindsByOutlet,
  outletAccuracy,
} from "@/entities/source/outlet-accuracy";
import { MIN_JUDGED, outletRecords } from "@/entities/source/outlet-record";
import { useDrones, useSources } from "@/shared/infra/use-services";
import { Panel } from "@/shared/ui/primitives";

const pct = (n: number) => `${Math.round(n * 100)}%`;

export function OutletReliabilityPanel({ dispatches }: { dispatches: readonly RawDispatch[] }) {
  const drones = useDrones();
  const sources = useSources();
  const { rows, accuracy } = useMemo(() => {
    // Dated by the post, as consensus dates a figure, so a step change reads the same here.
    const publishedAt = new Map(
      dispatches.flatMap((d) => (d.publishedAt ? [[d.id, d.publishedAt] as const] : [])),
    );
    const accuracy = outletAccuracy(drones, { publishedAt });
    const list = outletRecords(dispatches, {
      accuracy: accuracyStandings(accuracy),
      kinds: kindsByOutlet(sources),
    })
      .filter((r) => r.stored >= 1)
      .sort((a, b) => {
        if (Math.abs(b.weight - a.weight) > 0.001) return a.weight - b.weight;
        return b.stored - a.stored;
      })
      .slice(0, 12);
    return { rows: list, accuracy };
  }, [drones, sources, dispatches]);
  return (
    <Panel title="Outlet reliability">
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Not enough dispatch history yet. Reliability appears once outlets have stored posts.
        </p>
      ) : (
        <div className="space-y-1 font-mono text-xs">
          {rows.map((r) => {
            const ratio = r.stored === 0 ? 0 : r.relevant / r.stored;
            const a = accuracy.get(r.key);
            const tone =
              r.weight < 1
                ? "text-destructive"
                : r.weight > 1
                  ? "text-primary"
                  : "text-muted-foreground";
            return (
              <div
                key={r.key}
                className="flex flex-wrap items-center justify-between gap-x-2 border-b border-border pb-1 last-of-type:border-b-0"
              >
                {/* The weight goes under the text when both do not fit, instead of squeezing it. */}
                <div className="min-w-0 flex-[1_1_13rem]">
                  <div className="truncate">{r.name}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {r.stored} stored · {r.relevant} relevant · {Math.round(ratio * 100)}% signal
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {a === undefined
                      ? "figures: none judged yet"
                      : a.accuracy === undefined || a.lowerBound === undefined
                        ? `figures: too few to judge: ${a.judged}`
                        : `figures: ${pct(a.accuracy)} held (${a.held} held, ${a.outlier} outlier of ${a.judged}; at least ${pct(a.lowerBound)})`}
                    {a && a.corrected > 0 ? ` · ${a.corrected} unit-corrected` : ""}
                  </div>
                </div>
                <div className={`ml-auto shrink-0 text-right text-[11px] ${tone}`}>
                  {r.weight.toFixed(2)}
                  {(r.accuracyFactor !== 1 || r.kindFactor !== 1) && (
                    <div className="text-muted-foreground">
                      {r.relevanceWeight.toFixed(2)}
                      {r.accuracyFactor !== 1 ? ` × ${r.accuracyFactor.toFixed(2)} acc.` : ""}
                      {r.kindFactor !== 1 ? ` × ${r.kindFactor.toFixed(2)} re-poster` : ""}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          <p className="mt-2 text-[11px] text-muted-foreground">
            Both numbers feed triage. Relevance sets the weight, 0.5–1.5 (neutral under 5 posts):
            100% relevant is 1.5, 0% is 0.5. Accuracy scales it by 0.75–1.15 from the lower bound of
            how often the outlet's figures held up against two or more other independent sources
            (neutral under {MIN_JUDGED} judged claims), and a re-poster source weighs 0.85. The
            result stays inside 0.5–1.5, and it decides whether two outlets are enough evidence to
            add a new name.
          </p>
        </div>
      )}
    </Panel>
  );
}
