import { useMemo } from "react";
import { CloudOff, GitMerge, History, Pencil, Plus, type LucideIcon } from "lucide-react";
import type { Drone, EvolutionEvent } from "@/entities/drone/types";
import {
  catalogChanges,
  changesByDay,
  localTime,
  type ChangeKind,
} from "@/features/briefing/catalog-changes";
import { SystemLink } from "@/features/briefing/system-link";
import { CompactGroup, CompactList } from "@/shared/ui/compact-list";
import { EmptyNote, Panel } from "@/shared/ui/primitives";
import { Timeline, TimelineItem } from "@/shared/ui/timeline";
import { TimeAgo } from "@/shared/ui/time-ago";

const SHOWN = 30;

const KINDS: Record<
  ChangeKind,
  { icon: LucideIcon; label: string; tone: "success" | "default" | "muted" }
> = {
  new: { icon: Plus, label: "New system", tone: "success" },
  report: { icon: GitMerge, label: "Report merged", tone: "default" },
  other: { icon: Pencil, label: "Other change", tone: "muted" },
};

const dayLabel = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y!, m! - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

/** The week's changes to the catalogue as a timeline, a day at a time. */
export function CatalogChangesPanel({
  drift,
}: {
  drift: readonly (EvolutionEvent & { drone: Drone })[];
}) {
  const changes = useMemo(() => catalogChanges(drift), [drift]);
  const days = useMemo(() => changesByDay(changes.slice(0, SHOWN)), [changes]);
  const kinds = (Object.keys(KINDS) as ChangeKind[]).filter((k) =>
    days.some((d) => d.changes.some((c) => c.kind === k)),
  );
  const skipped = days.some((d) => d.changes.some((c) => c.degraded.length));
  return (
    <Panel
      icon={History}
      title="Catalog changes"
      contentClassName={changes.length ? "p-0" : undefined}
      right={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {kinds.map((k) => {
            const { icon: Icon, label } = KINDS[k];
            return (
              <span key={k} className="flex items-center gap-1.5">
                <Icon aria-hidden className="size-3.5" />
                {label}
              </span>
            );
          })}
          {skipped && (
            <span className="flex items-center gap-1.5">
              <CloudOff aria-hidden className="size-3.5" />
              AI step skipped
            </span>
          )}
          {changes.length > SHOWN && (
            <span>
              latest {SHOWN} of {changes.length}
            </span>
          )}
        </span>
      }
    >
      {changes.length ? (
        <CompactList>
          {days.map((d) => (
            <CompactGroup key={d.day} title={dayLabel(d.day)}>
              <li>
                <Timeline>
                  {d.changes.map((c) => {
                    const kind = KINDS[c.kind];
                    return (
                      <TimelineItem
                        key={c.key}
                        icon={kind.icon}
                        kind={kind.label}
                        tone={kind.tone}
                        time={localTime(c.date)}
                        title={<SystemLink drone={c.drone} />}
                        marks={
                          c.degraded.length > 0 && (
                            <span
                              role="img"
                              aria-label="AI step skipped"
                              title={c.degraded.join("\n")}
                              className="relative z-10 inline-flex text-muted-foreground"
                            >
                              <CloudOff aria-hidden className="size-3.5" />
                            </span>
                          )
                        }
                        summary={c.summary}
                        label={`Details for ${c.drone.name}`}
                      >
                        <div className="space-y-1.5">
                          {c.notes.map((n, i) => (
                            <p key={i}>{n}</p>
                          ))}
                        </div>
                        <p className="mt-1.5 text-xs text-muted-foreground">
                          {c.source.split(" · ")[0]} · <TimeAgo iso={c.date} />
                          {c.degraded.length > 0 && ` · ${c.degraded.join(" · ")}`}
                        </p>
                      </TimelineItem>
                    );
                  })}
                </Timeline>
              </li>
            </CompactGroup>
          ))}
        </CompactList>
      ) : (
        <EmptyNote>No changes from reporting this week.</EmptyNote>
      )}
    </Panel>
  );
}
