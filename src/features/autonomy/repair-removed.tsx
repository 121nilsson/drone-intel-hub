import { useState } from "react";
import { toast } from "sonner";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { useAttached, useServices } from "@/shared/infra/use-services";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Btn } from "@/shared/ui/primitives";
import { repairRemovals, type RepairRemoval } from "./repair-removals";

const what = (r: RepairRemoval): string => {
  if (r.kind === "counterpart") return `${r.name}: counterpart link to ${r.otherId}`;
  if (r.kind === "labels") {
    const rows = [...r.labels.claims, ...r.labels.notes];
    const outlets = [...new Set(rows.map((x) => x.source))].join(", ");
    return `${r.name}: outlet and date of its starting data, ${rows.length} in all (${outlets})`;
  }
  if (r.kind === "event_date") {
    const { date, was } = r.dated;
    const wording = was.find((e) => !e.date)?.dateLabel ?? "";
    const joined = was.length > 1 ? `, which made ${was.length} events one` : "";
    return `${r.name}: event with no date, dated ${date} from “${wording}”${joined}`;
  }
  const { name, quantity, evidence } = r.observation;
  return `${r.name}: payload "${name}${quantity !== undefined ? ` × ${quantity}` : ""}"${evidence ? ` (“${evidence}”)` : ""}`;
};

/**
 * The way back for a catalogue repair: each counterpart link, payload observation and set of
 * starting data labels the run took out, and each event it dated, with a button that puts it back as
 * it was, as the analyst's. A link put back is an analyst's relation and the others are marked kept, so the repair leaves them from
 * then on.
 */
export function RepairRemoved({ event }: { event: AutonomyEvent }) {
  const svc = useServices();
  const attached = useAttached();
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(false);
  const removals = repairRemovals(event.before);
  if (!removals.length) return null;

  const putBack = (r: RepairRemoval) => {
    const back =
      r.kind === "counterpart"
        ? svc.catalog.restoreCounterpart(r.droneId, r.otherId)
        : r.kind === "labels"
          ? svc.catalog.restoreStartingLabels(r.droneId, r.labels)
          : r.kind === "event_date"
            ? svc.catalog.restoreEventDate(r.droneId, r.dated)
            : svc.catalog.restorePayload(r.droneId, r.observation);
    if (!back) {
      toast.error(
        r.kind === "counterpart"
          ? "Not put back: it is your link already, or one of the entries is gone."
          : r.kind === "labels"
            ? "Not put back: the entry is gone, or its starting data has changed."
            : r.kind === "event_date"
              ? "Not put back: the entry is gone, or the event has changed."
              : "Not put back: the entry is gone.",
      );
      return;
    }
    setDone((prev) => new Set(prev).add(r.key));
    toast(`Put back on ${back.name}`);
  };

  return (
    <DisclosureRow
      as="div"
      size="sm"
      title="Taken out or dated by this run"
      count={removals.length}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <p className="mb-2 text-xs text-muted-foreground">
        Putting one back makes it yours: the repair does not change it again.
      </p>
      <ul className="space-y-1 text-xs">
        {removals.map((r) => (
          <li key={r.key} className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{what(r)}</span>
            <Btn
              size="sm"
              variant="ghost"
              disabled={!attached || done.has(r.key)}
              onClick={() => putBack(r)}
            >
              {done.has(r.key) ? "Put back" : "Put it back"}
            </Btn>
          </li>
        ))}
      </ul>
    </DisclosureRow>
  );
}
