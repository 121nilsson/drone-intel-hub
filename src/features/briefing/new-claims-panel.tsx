import { useMemo, useState } from "react";
import type { NewClaim } from "@/features/briefing/briefing-data";
import {
  claimsBySystem,
  newClaimsView,
  rowFigure,
  type SystemClaims,
} from "@/features/briefing/new-claims";
import { SystemLink } from "@/features/briefing/system-link";
import { ListFilter } from "lucide-react";
import { CompactGroup, CompactList, CompactRow } from "@/shared/ui/compact-list";
import { Btn, EmptyNote, Panel, StandingLegend, StandingMarks } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { cn } from "@/lib/utils";

/** Rows shown before "Show all"; the system that reaches it is shown whole. */
const FIRST = 20;

function firstSystems(systems: readonly SystemClaims[]): SystemClaims[] {
  const out: SystemClaims[] = [];
  let rows = 0;
  for (const s of systems) {
    if (rows >= FIRST) break;
    out.push(s);
    rows += s.rows.length;
  }
  return out;
}

const HOUR_MS = 3_600_000;

const outletsText = (outlets: readonly string[]) =>
  outlets.length > 1 ? `${outlets[0]} +${outlets.length - 1}` : (outlets[0] ?? "");

/**
 * The week's new figures by system, one row per attribute (features/briefing/new-claims.ts). A row
 * opens when it has more to say than its group's header: several figures, reports or outlets. What is not a specification is left out and counted in one muted line.
 */
export function NewClaimsPanel({ claims }: { claims: readonly NewClaim[] }) {
  const view = useMemo(() => newClaimsView(claims), [claims]);
  const [all, setAll] = useState(false);
  const { leftOut } = view;
  const out = [
    leftOut.activity
      ? `${leftOut.activity} count${leftOut.activity === 1 ? "" : "s"} of events (launched, delivered and the like are not properties of a system)`
      : "",
    leftOut.money
      ? `${leftOut.money} contract or money figure${leftOut.money === 1 ? "" : "s"} (those belong to procurement)`
      : "",
    leftOut.rejected
      ? `${leftOut.rejected} rejected by the checks (they do not count in any figure)`
      : "",
  ].filter(Boolean);
  const systems = useMemo(() => claimsBySystem(view.lines), [view]);
  const first = useMemo(() => firstSystems(systems), [systems]);
  const shown = all ? systems : first;
  return (
    <Panel
      icon={ListFilter}
      id="new-claims"
      title="New spec claims"
      contentClassName={shown.length ? "p-0" : undefined}
      right={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <StandingLegend />
          <span>
            {view.shown} claim{view.shown === 1 ? "" : "s"} · {view.lines.length} figure
            {view.lines.length === 1 ? "" : "s"}
          </span>
        </span>
      }
    >
      {shown.length ? (
        <CompactList>
          {shown.map((s) => (
            <CompactGroup
              key={s.drone.id}
              title={<SystemLink drone={s.drone} />}
              count={s.rows.length}
              meta={
                <span title={s.outlets.join(", ")}>
                  {outletsText(s.outlets)} · <TimeAgo iso={s.latest} />
                </span>
              }
            >
              {s.rows.map((r) => {
                // The header gives the system's outlet and newest time; a row either does not
                // hold for says its own when opened.
                const newest = r.lines[0]!.latest;
                const opens =
                  r.count > 1 ||
                  s.outlets.length > 1 ||
                  Date.parse(s.latest) - Date.parse(newest) > HOUR_MS;
                return (
                  <CompactRow
                    key={r.key}
                    toggleSlot
                    title={
                      <span className="text-muted-foreground" title={r.spec.label}>
                        {r.spec.label}
                        {r.spec.scope ? ` (${r.spec.scope})` : ""}
                      </span>
                    }
                    value={
                      <span title={r.lines.map((l) => l.figure).join(" · ")}>{rowFigure(r)}</span>
                    }
                    marks={<StandingMarks unconfirmed={r.unconfirmed} disputed={r.disputed} />}
                    label={`Reports of ${r.spec.label}, ${s.drone.name}`}
                  >
                    {opens && (
                      <ul className="pb-1.5">
                        {r.lines.map((l) => (
                          <CompactRow
                            key={l.key}
                            nested
                            title={
                              <span title={l.outlets.join(", ")}>
                                {outletsText(l.outlets)}
                                {l.count > 1 ? ` · ${l.count} reports` : ""} ·{" "}
                                <TimeAgo iso={l.latest} />
                              </span>
                            }
                            value={<span>{l.figure}</span>}
                            marks={<StandingMarks unconfirmed={l.unconfirmed} disputed={false} />}
                          />
                        ))}
                      </ul>
                    )}
                  </CompactRow>
                );
              })}
            </CompactGroup>
          ))}
        </CompactList>
      ) : (
        <EmptyNote>No new claims this week.</EmptyNote>
      )}
      {systems.length > first.length && (
        <div className="px-(--panel-pad) pb-3">
          <Btn size="sm" variant="ghost" onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer" : `Show all ${systems.length} systems`}
          </Btn>
        </div>
      )}
      {out.length > 0 && (
        <p
          className={cn(
            "text-xs text-muted-foreground",
            shown.length ? "border-t px-(--panel-pad) py-3" : "mt-3",
          )}
        >
          Left out: {out.join("; ")}.
        </p>
      )}
    </Panel>
  );
}
