import { Hourglass } from "lucide-react";
import type { Promised } from "@/entities/radar/promises";
import { Panel } from "@/shared/ui/primitives";
import { promiseText } from "./copy";

/**
 * The signals that cannot be given yet, one block each. A signal that is built gets a panel of its
 * own and leaves the result's `promises`; this panel shows whatever is left there.
 */
export function PromisesPanel({ promises }: { promises: readonly Promised[] }) {
  if (!promises.length) return null;
  const texts = promises.map((p) => ({ id: p.id, ...promiseText(p) }));
  // The ones with a date first, each group in its own order.
  const shown = [...texts.filter((t) => t.earliest), ...texts.filter((t) => !t.earliest)];
  return (
    <Panel id="later" title="Not possible yet" icon={Hourglass}>
      <p className="text-sm text-muted-foreground">
        What the radar cannot say yet, and what each waits for. One with a date turns on by itself
        when its data is there, once its rule is in the app; the date holds if no day is lost.
      </p>
      <ul className="mt-4 border-t border-border">
        {shown.map((t) => (
          <li
            key={t.id}
            className="space-y-1 border-t border-border py-3.5 text-sm first:border-t-0 last:pb-0"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className="font-semibold text-foreground">{t.title}</h3>
              <span className="text-xs text-muted-foreground">
                {t.earliest ? `Earliest ${t.earliest}` : "Not built yet"}
              </span>
            </div>
            <p className="text-foreground">{t.what}</p>
            <p className="text-muted-foreground">
              {t.progress} {t.until}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
