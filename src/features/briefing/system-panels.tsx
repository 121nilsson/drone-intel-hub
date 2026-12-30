import { useState } from "react";
import { Box, Radar } from "lucide-react";
import { SCOPE_LABEL } from "@/entities/drone/scope-class";
import type { Drone } from "@/entities/drone/types";
import type { ReportedSystem } from "@/features/briefing/briefing-data";
import { outletName, outletOf } from "@/features/briefing/outlets";
import { SystemLink } from "@/features/briefing/system-link";
import type { WeekTally } from "@/features/briefing/week-tally";
import { CompactList, CompactRow, RowBar } from "@/shared/ui/compact-list";
import { CountryFlag } from "@/shared/ui/country-badge";
import { Btn, EmptyNote, Panel } from "@/shared/ui/primitives";
import { useSystemNames } from "@/shared/infra/use-services";

const SHOWN = 12;

/** "+3" against the week before; "new" for a system nobody named then. */
function change(outlets: number, before: number): string {
  if (!before) return "new";
  const by = outlets - before;
  return by > 0 ? `+${by}` : by < 0 ? `\u2212${-by}` : "=";
}

/** Systems by how many outlets named them, which is also the order they come in. */
export function MostReportedPanel({
  reported,
  before,
  why,
}: {
  reported: readonly ReportedSystem[];
  /** The week before; null while it is read, or where it cannot be. */
  before: WeekTally | null;
  why: (id: string) => string;
}) {
  const names = useSystemNames();
  const rows = reported.slice(0, SHOWN);
  const max = Math.max(0, ...rows.map((r) => r.outlets.length));
  return (
    <Panel
      icon={Radar}
      title="Most reported this week"
      contentClassName={rows.length ? "p-0" : undefined}
      right={
        <span className="text-xs text-muted-foreground">
          {reported.length > SHOWN && `${SHOWN} of ${reported.length} · `}outlets
          {before && " · against the week before"}
        </span>
      }
    >
      {rows.length ? (
        <CompactList className="pt-1.5">
          {rows.map((r) => {
            const was = before?.systems.get(r.drone.id)?.outlets.length ?? 0;
            return (
              <CompactRow
                key={r.drone.id}
                title={<SystemLink drone={r.drone} />}
                detail={why(r.drone.id)}
                value={
                  <span className="flex items-center gap-2.5">
                    <span className="hidden sm:block">
                      <RowBar value={r.outlets.length} max={max} />
                    </span>
                    <span className="w-6">
                      {r.outlets.length} <span className="sr-only">outlets</span>
                    </span>
                    {before && (
                      <span
                        className="w-8 text-xs text-muted-foreground"
                        title={`${was} the week before`}
                      >
                        {change(r.outlets.length, was)}
                      </span>
                    )}
                  </span>
                }
                label={`Outlets that named ${names.of(r.drone)}`}
              >
                <ul className="pb-1.5">
                  <CompactRow
                    nested
                    title={`${r.posts} ${r.posts === 1 ? "report" : "reports"} in ${r.outlets.join(", ")}`}
                  />
                </ul>
              </CompactRow>
            );
          })}
        </CompactList>
      ) : (
        <EmptyNote>No catalogued system was named in this week&apos;s reports.</EmptyNote>
      )}
    </Panel>
  );
}

const hasOrigin = (d: Drone) => !!d.origin && d.origin !== "??";
/** Neither a country nor a maker: the name alone tells a reader nothing. */
const bare = (d: Drone) => !hasOrigin(d) && !d.manufacturer;

export function NewSystemsPanel({ systems }: { systems: readonly Drone[] }) {
  const [all, setAll] = useState(false);
  const known = systems.filter((d) => !bare(d));
  const nameOnly = systems.filter(bare);
  // The maker says most, so those with one come first.
  const ordered = [
    ...known.filter((d) => d.manufacturer),
    ...known.filter((d) => !d.manufacturer),
    ...nameOnly,
  ];
  const rows = all ? ordered : ordered.slice(0, Math.min(SHOWN, known.length));
  return (
    <Panel
      icon={Box}
      id="new-systems"
      title="First seen in reporting"
      contentClassName={rows.length ? "@container p-0" : undefined}
      right={<span className="text-xs text-muted-foreground">{systems.length} this week</span>}
    >
      {rows.length ? (
        <CompactList className="pt-1.5">
          {rows.map((d) => {
            const source = outletOf(d.evolution[0]?.source ?? "");
            return (
              <CompactRow
                key={d.id}
                lead={<CountryFlag code={d.origin} />}
                title={<SystemLink drone={d} />}
                detail={
                  <span title={d.manufacturer || undefined}>
                    {d.manufacturer || "Maker not stated"}
                  </span>
                }
                value={
                  // Fixed widths: the name and the maker share what is left, so a value as wide as
                  // its text would start the maker at a new place on every row.
                  <span className="flex w-28 flex-col py-1 text-left text-xs text-muted-foreground @xl:w-46 @xl:flex-row @xl:gap-2.5 @xl:py-0">
                    <span
                      className="shrink-0 @xl:w-9"
                      title={d.scope ? `${d.domain}, ${SCOPE_LABEL[d.scope]}` : undefined}
                    >
                      {d.domain}
                      {d.scope && (
                        <span className="@xl:sr-only">, {SCOPE_LABEL[d.scope].toLowerCase()}</span>
                      )}
                    </span>
                    <span
                      className="min-w-0 truncate pointer-coarse:[overflow-wrap:anywhere] pointer-coarse:whitespace-normal"
                      title={source}
                    >
                      {outletName(source)}
                    </span>
                  </span>
                }
              />
            );
          })}
        </CompactList>
      ) : (
        <EmptyNote>
          {systems.length ? "None with a known country or maker this week." : "None this week."}
        </EmptyNote>
      )}
      {nameOnly.length > 0 && !all && (
        <p className="px-(--panel-pad) pb-3 text-xs text-muted-foreground">
          {nameOnly.length} more {nameOnly.length === 1 ? "has" : "have"} a name but no country and
          no maker yet.
        </p>
      )}
      {systems.length > rows.length || all ? (
        <div className="px-(--panel-pad) pb-3">
          <Btn size="sm" variant="ghost" onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer" : `Show all ${systems.length}`}
          </Btn>
        </div>
      ) : null}
    </Panel>
  );
}
