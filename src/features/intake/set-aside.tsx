import { useState } from "react";
import { toast } from "sonner";
import { useServices } from "@/shared/infra/use-services";
import { Btn, Tag } from "@/shared/ui/primitives";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import {
  returnToQueuePatch,
  setAsideByTheSystem,
  undoReturnPatch,
} from "@/entities/drone/queue-standing";
import type { Candidate } from "@/entities/drone/types";

const WHEN_RETURNED: Record<NonNullable<Candidate["agedOut"]>["reason"], string> = {
  not_a_system:
    "Returned, a name that is not a system is set aside again 7 days after the return unless it is corrected.",
  low_confidence: "Returned, it is set aside again 7 days after the return unless it is settled.",
  uncorroborated:
    "Returned, it waits 30 days from the return for a second outlet. A second outlet reporting the name also brings it back by itself.",
  unsettled: "Returned, it waits 30 days from the return for a model to settle the match.",
  unreviewed: "Returned, it waits 30 days from the return for a model to read its post.",
};

/**
 * What the queue discarded by itself, newest first: the way back for a discard that writes no
 * ledger event. Returning one is the analyst's act and restarts its age rules.
 */
export function SetAsideSection({ candidates }: { candidates: readonly Candidate[] }) {
  const svc = useServices();
  const [open, setOpen] = useState(false);
  const set = setAsideByTheSystem(candidates);
  // An unnamed one tells a reader nothing: they are counted, and the list holds the named.
  const named = setAsideByTheSystem(candidates.filter((c) => c.extraction.name));
  if (!set.total) return null;
  const unnamed = set.total - named.total;

  const giveBack = (c: Candidate) => {
    svc.candidates.update(c.id, returnToQueuePatch(new Date().toISOString()));
    toast("Returned to the queue", {
      description: c.extraction.name ?? c.source,
      action: { label: "Undo", onClick: () => svc.candidates.update(c.id, undoReturnPatch(c)) },
    });
  };

  return (
    <DisclosureRow
      as="div"
      title="Set aside by the system"
      count={set.total.toLocaleString("en-US")}
      meta="A named one can be returned to the queue"
      open={open}
      onToggle={() => setOpen(!open)}
    >
      <div className="flex flex-wrap gap-1.5">
        {set.byReason.map((r) => (
          <Tag key={r.reason} caps={false}>
            {r.label} <span className="font-mono tabular-nums">{r.count}</span>
          </Tag>
        ))}
      </div>
      <ul className="mt-3 space-y-2">
        {named.items.map((c) => (
          <li key={c.id} className="min-w-0 break-words inset-panel p-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{c.extraction.name}</span>
              <Tag caps={false}>{c.agedOut!.reason.replace(/_/g, " ")}</Tag>
              <span className="font-mono text-muted-foreground">{c.agedOut!.at.slice(0, 10)}</span>
              <span className="font-mono text-muted-foreground">{c.source.split(" · ")[0]}</span>
              <Btn variant="ghost" className="ml-auto" onClick={() => giveBack(c)}>
                Return to queue
              </Btn>
            </div>
            <p className="mt-1 text-muted-foreground">{WHEN_RETURNED[c.agedOut!.reason]}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        {named.total > named.items.length &&
          `Newest ${named.items.length} of ${named.total.toLocaleString("en-US")} with a name shown. `}
        {unnamed > 0 && `${unnamed.toLocaleString("en-US")} more had no name.`}
      </p>
    </DisclosureRow>
  );
}
