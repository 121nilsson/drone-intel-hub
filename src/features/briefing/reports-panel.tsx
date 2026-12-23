import { Newspaper } from "lucide-react";
import type { WeekReport } from "@/features/briefing/week-reports";
import { ExternalSourceLink, SystemChip } from "@/shared/ui/links";
import { EmptyNote, Panel } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { outletsText } from "@/shared/ui/event-labels";
import { Collapsible } from "@/shared/ui/collapsible";
import { useState } from "react";
import { DisclosureRow } from "@/shared/ui/disclosure-row";

const SHOWN = 8;
const CHIPS = 4;

function Report({ report: r }: { report: WeekReport }) {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      size="sm"
      title={r.headline}
      meta={
        <>
          <span title={r.outlets.join(", ")}>
            {r.outlets.length > 1 ? outletsText(r.outlets.length) : r.outlets[0]}
          </span>
          <TimeAgo iso={new Date(r.at).toISOString()} />
        </>
      }
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          {r.outlets.join(", ")}
          {!r.own && ". The line above is what the system read; the post is in its own language:"}
        </p>
        <Collapsible lines={8} className="text-sm leading-relaxed whitespace-pre-line">
          {r.original}
        </Collapsible>
        <div className="flex flex-wrap items-center gap-1.5">
          {r.systems.slice(0, CHIPS).map((s) => (
            <SystemChip key={s.id} id={s.id} name={s.name} />
          ))}
          {r.systems.length > CHIPS && (
            <span className="text-xs text-muted-foreground">
              and {r.systems.length - CHIPS} more
            </span>
          )}
          <ExternalSourceLink href={r.url} className="ml-auto text-xs">
            Open original
          </ExternalSourceLink>
        </div>
      </div>
    </DisclosureRow>
  );
}

/** The week's reports by how many outlets carry them (week-reports.ts). */
export function ReportsPanel({ reports }: { reports: readonly WeekReport[] }) {
  const shown = reports.slice(0, SHOWN);
  return (
    <Panel
      title="Most carried reports"
      icon={Newspaper}
      right={
        <span className="text-xs text-muted-foreground">
          by outlets, then by a new figure or event
        </span>
      }
    >
      {shown.length ? (
        <ul className="space-y-1.5">
          {shown.map((r) => (
            <Report key={r.id} report={r} />
          ))}
        </ul>
      ) : (
        <EmptyNote>No reports linked to catalogued systems this week.</EmptyNote>
      )}
    </Panel>
  );
}
