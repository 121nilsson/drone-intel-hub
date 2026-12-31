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
  return (
    <Panel id="later" title="Not possible yet" icon={Hourglass}>
      <ul>
        {promises.map((p) => {
          const t = promiseText(p);
          return (
            <li
              key={p.id}
              className="space-y-1 border-t border-border py-3.5 text-sm first:border-t-0 first:pt-0 last:pb-0"
            >
              <h3 className="font-semibold text-foreground">{t.title}</h3>
              <p className="text-foreground">{t.what}</p>
              <p className="text-muted-foreground">
                {t.progress} {t.earliest} {t.until}
              </p>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
