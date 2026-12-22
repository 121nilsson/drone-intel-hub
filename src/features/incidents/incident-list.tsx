import { useState } from "react";
import type { Incident, UnplacedReason } from "@/entities/incident/types";
import { UNPLACED_LABEL, eventsText } from "@/shared/ui/event-labels";
import { CompactGroup } from "@/shared/ui/compact-list";
import { FilterChip } from "@/shared/ui/filters";
import { Btn } from "@/shared/ui/primitives";
import { unplacedGroups } from "./filter";
import { IncidentRow } from "./incident-row";

const PAGE = 30;

interface Selection {
  /** The id of the incident that is open. */
  open: string | undefined;
  onOpen: (incidentId: string | undefined) => void;
}

/** Newest first, a page at a time. */
export function IncidentList({
  incidents,
  open,
  onOpen,
  reason,
}: { incidents: readonly Incident[]; reason?: boolean } & Selection) {
  const [limit, setLimit] = useState(PAGE);
  // One opened by a link or on the map is shown wherever it is in the order.
  const shown = incidents.slice(0, Math.max(limit, incidents.findIndex((i) => i.id === open) + 1));
  const more = incidents.length - shown.length;
  return (
    <>
      <ul className="min-w-0">
        {shown.map((i) => (
          <IncidentRow
            key={i.id}
            incident={i}
            open={i.id === open}
            onToggle={() => onOpen(i.id === open ? undefined : i.id)}
            {...(reason === undefined ? {} : { reason })}
          />
        ))}
      </ul>
      {more > 0 && (
        <div className="border-t border-border px-2 py-2">
          <Btn
            variant="quiet"
            className="text-primary hover:text-primary"
            onClick={() => setLimit(shown.length + PAGE)}
          >
            Show {Math.min(PAGE, more)} more of {eventsText(more)}
          </Btn>
        </div>
      )}
    </>
  );
}

/** What the map cannot show, under the reason why. */
export function UnplacedList({
  incidents,
  open,
  onOpen,
}: { incidents: readonly Incident[] } & Selection) {
  const [reason, setReason] = useState<UnplacedReason>();
  const groups = unplacedGroups(incidents);
  // A filter can take the last of a reason away while it is chosen.
  const chosen = groups.some((g) => g.reason === reason) ? reason : undefined;
  return (
    <>
      <div className="flex flex-wrap gap-1.5 border-b border-border px-(--panel-pad) py-2.5">
        {groups.map((g) => (
          <FilterChip
            key={g.reason}
            pressed={g.reason === chosen}
            onClick={() => setReason(g.reason === chosen ? undefined : g.reason)}
          >
            {UNPLACED_LABEL[g.reason]} {g.incidents.length}
          </FilterChip>
        ))}
      </div>
      <ul>
        {groups
          .filter((g) => !chosen || g.reason === chosen)
          .map((g) => (
            <CompactGroup
              key={g.reason}
              title={UNPLACED_LABEL[g.reason]}
              count={g.incidents.length}
            >
              <li>
                <IncidentList incidents={g.incidents} open={open} onOpen={onOpen} reason={false} />
              </li>
            </CompactGroup>
          ))}
      </ul>
    </>
  );
}
