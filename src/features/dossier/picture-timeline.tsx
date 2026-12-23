import {
  BadgeCheck,
  CircleDashed,
  Gauge,
  History,
  TriangleAlert,
  Users,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import {
  pictureChanges,
  undatedOperators,
  type PictureChange,
} from "@/entities/drone/picture-changes";
import type { Drone } from "@/entities/drone/types";
import { CompactGroup, CompactList } from "@/shared/ui/compact-list";
import { EVENT_KIND_LABEL, dayText, periodText } from "@/shared/ui/event-labels";
import { grouped } from "@/shared/ui/format";
import { SourceRef } from "@/shared/ui/links";
import { Btn, EmptyNote, Panel, StandingTag } from "@/shared/ui/primitives";
import { Timeline, TimelineNode } from "@/shared/ui/timeline";
import { SectionLink } from "./dossier-navigation";
import { useConsensusOptions } from "./figure-change";

const SHOWN = 20;

const STANDING_ICON = {
  confirmed: BadgeCheck,
  unconfirmed: CircleDashed,
  disputed: TriangleAlert,
  settled: BadgeCheck,
} as const;

function iconOf(c: PictureChange): LucideIcon {
  if (c.kind === "standing") return STANDING_ICON[c.change];
  return { figure: Gauge, operator: Users, events: History, note: Wrench }[c.kind];
}

function textOf(c: PictureChange): string {
  switch (c.kind) {
    case "figure":
      return c.previous
        ? `${c.label} changed from ${grouped(c.previous)} to ${grouped(c.display)}`
        : `First figure for ${c.label}: ${grouped(c.display)}`;
    case "standing":
      return {
        confirmed: `${c.label}, ${grouped(c.display)}, became confirmed`,
        unconfirmed: `${c.label}, ${grouped(c.display)}, became unconfirmed`,
        disputed: `Sources came to disagree on ${c.label}, now ${grouped(c.display)}`,
        settled: `Sources no longer disagree on ${c.label}: ${grouped(c.display)}`,
      }[c.change];
    case "operator":
      return `New user reported: ${c.name}`;
    case "events":
      return `Reported events: ${c.events
        .map((e) => `${EVENT_KIND_LABEL[e.kind].toLowerCase()} ${e.count}`)
        .join(", ")}`;
    case "note":
      return c.text;
  }
}

/** A stored source is "Outlet · https://..."; the name is shown and the address is the link. */
function Source({ source }: { source: string }) {
  const [name, url] = source.split(" · ");
  return url && /^https?:\/\//i.test(url) ? (
    <SourceRef source={name} href={url} />
  ) : (
    <SourceRef source={name} />
  );
}

/** What changed the picture of the system, by month: figures, their standing, users and events. */
export function PictureTimeline({ drone }: { drone: Drone }) {
  const options = useConsensusOptions(drone);
  const [all, setAll] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const changes = useMemo(() => pictureChanges(drone, options, today), [drone, options, today]);
  const undated = undatedOperators(drone);
  const shown = all ? changes : changes.slice(0, SHOWN);
  const months = [...new Set(shown.map((c) => c.date.slice(0, 7)))];
  return (
    <Panel
      id="timeline"
      icon={History}
      title="What changed the picture"
      contentClassName={changes.length ? "p-0" : undefined}
    >
      {changes.length ? (
        <>
          <p className="px-(--panel-pad) py-2.5 text-[13px] text-muted-foreground">
            By the day of the report, or the day it was read where its post is not loaded here.
            Standing is what the reports known by then add up to under today's checks.
            {undated.length > 0 &&
              ` No date is kept for when these were first reported as users: ${undated.join(", ")}.`}
          </p>
          <CompactList className="pb-0">
            {months.map((month) => (
              <CompactGroup key={month} title={month ? periodText(month) : "Date not recorded"}>
                <li>
                  <Timeline>
                    {shown
                      .filter((c) => c.date.slice(0, 7) === month)
                      .map((c) => (
                        <ChangeRow key={`${c.kind}|${c.key}`} c={c} />
                      ))}
                  </Timeline>
                </li>
              </CompactGroup>
            ))}
          </CompactList>
          {changes.length > shown.length && (
            <div className="border-t border-border px-2 py-2">
              <Btn
                variant="quiet"
                className="text-primary hover:text-primary"
                onClick={() => setAll(true)}
              >
                Show {changes.length - shown.length} more
              </Btn>
            </div>
          )}
        </>
      ) : (
        <EmptyNote>No dated report has given a figure, a user or an event.</EmptyNote>
      )}
    </Panel>
  );
}

function ChangeRow({ c }: { c: PictureChange }) {
  const figure = c.kind === "figure" || c.kind === "standing" ? c : undefined;
  const sources = c.kind === "events" ? [] : c.sources;
  return (
    <li className="group/item grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 px-(--panel-pad)">
      <TimelineNode icon={iconOf(c)} />
      <div className="min-w-0 py-2">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-6 [overflow-wrap:anywhere]">
          {textOf(c)}
          {figure?.disputed && <StandingTag state="disputed" />}
          {figure?.standing === "unconfirmed" && <StandingTag state="unconfirmed" />}
        </p>
        <p className="flex min-w-0 flex-wrap items-center gap-x-2.5 text-xs text-muted-foreground">
          {c.kind === "events" ? (
            <SectionLink id="events">See the events</SectionLink>
          ) : (
            c.date && <span>{dayText(c.date)}</span>
          )}
          {sources.map((s) => (
            <Source key={s} source={s} />
          ))}
        </p>
      </div>
    </li>
  );
}
