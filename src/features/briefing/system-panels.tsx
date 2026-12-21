import { useState } from "react";
import { Box, Radar } from "lucide-react";
import type { Drone } from "@/entities/drone/types";
import type { ReportedSystem } from "@/features/briefing/briefing-data";
import { SystemLink } from "@/features/briefing/system-link";
import { CompactList, CompactRow, RowBar } from "@/shared/ui/compact-list";
import { CountryFlag } from "@/shared/ui/country-badge";
import { Btn, EmptyNote, Panel } from "@/shared/ui/primitives";

const SHOWN = 12;

/** Systems by how many outlets named them, which is also the order they come in. */
export function MostReportedPanel({ reported }: { reported: readonly ReportedSystem[] }) {
  const rows = reported.slice(0, SHOWN);
  const max = Math.max(0, ...rows.map((r) => r.outlets.length));
  return (
    <Panel
      icon={Radar}
      title="Most reported this week"
      contentClassName={rows.length ? "p-0" : undefined}
      right={
        <span className="text-xs text-muted-foreground">
          {reported.length > SHOWN && `${SHOWN} of ${reported.length} · `}outlets · reports
        </span>
      }
    >
      {rows.length ? (
        <CompactList className="pt-1.5">
          {rows.map((r) => (
            <CompactRow
              key={r.drone.id}
              title={<SystemLink drone={r.drone} />}
              value={
                <span className="flex items-center gap-2.5">
                  <RowBar value={r.outlets.length} max={max} />
                  <span className="w-6">
                    {r.outlets.length}
                    <span className="sr-only"> outlets,</span>
                  </span>
                  <span className="w-8 text-muted-foreground">
                    {r.posts}
                    <span className="sr-only"> reports</span>
                  </span>
                </span>
              }
              label={`Outlets that named ${r.drone.name}`}
            >
              <ul className="pb-1.5">
                <CompactRow nested title={r.outlets.join(", ")} />
              </ul>
            </CompactRow>
          ))}
        </CompactList>
      ) : (
        <EmptyNote>No catalogued system was named in this week&apos;s reports.</EmptyNote>
      )}
    </Panel>
  );
}

export function NewSystemsPanel({ systems }: { systems: readonly Drone[] }) {
  const [all, setAll] = useState(false);
  const rows = all ? systems : systems.slice(0, SHOWN);
  return (
    <Panel
      icon={Box}
      id="new-systems"
      title="First seen in reporting"
      contentClassName={rows.length ? "p-0" : undefined}
      right={<span className="text-xs text-muted-foreground">{systems.length} this week</span>}
    >
      {rows.length ? (
        <CompactList className="pt-1.5">
          {rows.map((d) => (
            <CompactRow
              key={d.id}
              lead={<CountryFlag code={d.origin} />}
              title={<SystemLink drone={d} />}
              value={<span className="text-xs text-muted-foreground">{d.domain}</span>}
            />
          ))}
        </CompactList>
      ) : (
        <EmptyNote>None this week.</EmptyNote>
      )}
      {systems.length > SHOWN && (
        <div className="px-(--panel-pad) pb-3">
          <Btn size="sm" variant="ghost" onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer" : `Show all ${systems.length}`}
          </Btn>
        </div>
      )}
    </Panel>
  );
}
