import { CalendarRange } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { countryName } from "@/entities/normalization/country";
import { INCIDENT_KINDS, INCIDENT_WEAPONS, type Incident } from "@/entities/incident/types";
import { INCIDENT_PERIODS, type IncidentPeriod } from "@/shared/contracts/incidents";
import { useIncidents } from "@/shared/infra/incidents/use-incidents";
import {
  EVENT_KIND_LABEL,
  WEAPON_LABEL,
  eventsText,
  incidentPlaceText,
} from "@/shared/ui/event-labels";
import { Select } from "@/shared/ui/fields";
import { FilterChip } from "@/shared/ui/filters";
import { KindSymbol } from "@/shared/ui/map/kind-symbol";
import { SituationMap } from "@/shared/ui/map/situation-map";
import { Btn, EmptyState, Loading, PageTitle, Panel, Segmented } from "@/shared/ui/primitives";
import { DayRange } from "./day-range";
import {
  countPerDay,
  daysOf,
  filterIncidents,
  filterOptions,
  inDayRange,
  isFiltered,
  rowId,
  systemNames,
  type DayRange as Range,
  type Option,
} from "./filter";
import { IncidentList, UnplacedList } from "./incident-list";
import { DEFAULT_DAYS, withSearch, type EventsSearch } from "./search";

const NONE: readonly Incident[] = [];

/** What happened, where and when, and who reported it: the same incidents as a list and as a map. */
export function EventsPage({
  search,
  onSearch,
}: {
  search: EventsSearch;
  onSearch: (next: EventsSearch) => void;
}) {
  const days = search.days ?? DEFAULT_DAYS;
  const { status, data, error, retry } = useIncidents(days);
  const all = data?.incidents ?? NONE;

  const { kind, weapon, country, system, place } = search;
  const filters = useMemo(
    () => ({
      ...(kind ? { kind } : {}),
      ...(weapon ? { weapon } : {}),
      ...(country ? { country } : {}),
      ...(system ? { system } : {}),
    }),
    [kind, weapon, country, system],
  );
  const matching = useMemo(() => filterIncidents(all, filters), [all, filters]);

  // The days stand for a period, so another period starts with all of its own.
  const [chosenDays, setChosenDays] = useState<{ days: IncidentPeriod; range: Range }>();
  const range = chosenDays?.days === days ? chosenDays.range : undefined;
  const dayList = useMemo(() => (data ? daysOf(days, data.generatedAt) : []), [data, days]);
  const perDay = useMemo(() => countPerDay(matching, dayList), [matching, dayList]);
  const shown = useMemo(() => inDayRange(matching, dayList, range), [matching, dayList, range]);

  const placed = useMemo(() => shown.filter((i) => i.place), [shown]);
  const unplaced = shown.length - placed.length;
  const here = place ? placed.filter((i) => i.place!.id === place) : [];
  const [onlyUnplaced, setOnlyUnplaced] = useState(false);

  const opened = search.incident ? all.find((i) => i.id === search.incident) : undefined;
  const listTop = useRef<HTMLDivElement>(null);
  const change = (c: Parameters<typeof withSearch>[1]) => onSearch(withSearch(search, c));

  const choosePlace = (id: string | undefined) => {
    setOnlyUnplaced(false);
    const at = id && id !== place ? placed.filter((i) => i.place!.id === id) : [];
    change({
      place: at.length ? id : undefined,
      incident: at.length === 1 ? at[0]!.id : undefined,
    });
    // The list gets shorter: bring its top back when the reader was further down it.
    const top = listTop.current;
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: "start" });
  };
  const openIncident = (id: string | undefined) => change({ incident: id });

  // A link to one incident opens the page at it, once its row exists.
  const linked = useRef(search.incident);
  useEffect(() => {
    if (!linked.current || !opened) return;
    if (linked.current === opened.id)
      document.getElementById(rowId(opened.id))?.scrollIntoView({ block: "center" });
    linked.current = undefined;
  }, [opened]);

  const clear = () => {
    setChosenDays(undefined);
    onSearch(withSearch({}, { days }));
  };
  const filtered = isFiltered(filters) || !!range || !!place;
  const places = new Set(placed.map((i) => i.place!.id)).size;

  return (
    <div className="space-y-4 pb-4">
      <PageTitle subtitle="What our sources report, where and when. That is where they report, not where most happens, and a quote is what a source claims.">
        Events
      </PageTitle>

      <Panel contentClassName="grid grid-cols-[minmax(0,1fr)] items-end gap-x-8 gap-y-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <FilterBar
          days={days}
          all={data && all}
          filters={filters}
          onChange={change}
          onClear={filtered ? clear : undefined}
        />
        {data ? (
          <DayRange
            days={dayList}
            counts={perDay}
            range={range}
            onChange={(r) => setChosenDays(r && { days, range: r })}
          />
        ) : (
          // Its height, so the page below stays where it is when the days arrive.
          status === "loading" && <div aria-hidden className="h-23" />
        )}
      </Panel>

      {status === "failed" && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-(--panel-pad) text-sm"
        >
          <p className="min-w-0 flex-1">
            <span className="font-semibold text-destructive">
              {data ? "The events could not be refreshed." : "The events could not be loaded."}
            </span>{" "}
            {data && `Shown is what was read ${new Date(data.generatedAt).toLocaleString()}. `}
            <span className="text-muted-foreground">{error}</span>
          </p>
          <Btn variant="ghost" onClick={retry}>
            Try again
          </Btn>
        </div>
      )}

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="min-w-0 lg:sticky lg:top-[calc(var(--app-header-height)+1rem)] lg:order-2">
          <SituationMap
            incidents={placed}
            selected={place ?? opened?.place?.id}
            onSelect={choosePlace}
            label="Map of the events that have a place. The list has the same events."
            className="h-[19rem] sm:h-[24rem] lg:h-[calc(100vh-var(--app-header-height)-6.5rem)] lg:max-h-[46rem] lg:min-h-[24rem]"
            note={
              status === "loading"
                ? "Loading events…"
                : data && !placed.length
                  ? shown.length
                    ? "None of these events has a place on the map"
                    : "No events to show"
                  : undefined
            }
          />
        </div>

        <div ref={listTop} className="min-w-0 scroll-mt-20 lg:order-1">
          <Panel
            icon={CalendarRange}
            title={here.length ? incidentPlaceText(here[0]!) : "Reported events"}
            contentClassName="p-0"
            right={
              here.length ? (
                <Btn variant="ghost" size="sm" onClick={() => choosePlace(undefined)}>
                  Show all places
                </Btn>
              ) : (
                data && (
                  <Segmented<"all" | "unplaced">
                    label="Which events to list"
                    value={onlyUnplaced ? "unplaced" : "all"}
                    onChange={(v) => setOnlyUnplaced(v === "unplaced")}
                    options={[
                      { value: "all", label: `All ${shown.length}` },
                      { value: "unplaced", label: `Not placed ${unplaced}` },
                    ]}
                  />
                )
              )
            }
          >
            {shown.length > 0 && (
              <p
                aria-live="polite"
                className="border-b border-border px-(--panel-pad) py-2.5 text-[13px] text-muted-foreground"
              >
                {here.length
                  ? `${eventsText(here.length)} here.`
                  : `${eventsText(shown.length)}: ${placed.length} on the map at ${places} ${places === 1 ? "place" : "places"}, ${unplaced} not placed.`}
              </p>
            )}
            {search.incident && data && !opened && (
              <div className="flex flex-wrap items-center gap-3 border-b border-border px-(--panel-pad) py-2.5 text-sm">
                <p className="min-w-0 flex-1">
                  The event you followed a link to is not among those of the last {days} days.
                </p>
                {days !== 90 && (
                  <Btn variant="ghost" size="sm" onClick={() => change({ days: 90 })}>
                    Look in 90 days
                  </Btn>
                )}
              </div>
            )}
            {!data ? (
              status === "loading" ? (
                <div className="p-(--panel-pad)">
                  <Loading label="Loading events…" />
                </div>
              ) : (
                <p className="p-(--panel-pad) text-sm text-muted-foreground">Nothing to list.</p>
              )
            ) : here.length ? (
              <IncidentList
                key={place}
                incidents={here}
                open={search.incident}
                onOpen={openIncident}
              />
            ) : !shown.length ? (
              <EmptyState
                className="m-(--panel-pad)"
                action={
                  filtered ? (
                    <Btn variant="ghost" onClick={clear}>
                      Clear filters
                    </Btn>
                  ) : (
                    days !== 90 && (
                      <Btn variant="ghost" onClick={() => change({ days: 90 })}>
                        Show 90 days
                      </Btn>
                    )
                  )
                }
              >
                {filtered
                  ? "No event matches these filters."
                  : `No strike, shootdown, sighting or capture was reported in the last ${days} days.`}
              </EmptyState>
            ) : onlyUnplaced ? (
              unplaced ? (
                <UnplacedList incidents={shown} open={search.incident} onOpen={openIncident} />
              ) : (
                <p className="p-(--panel-pad) text-sm text-muted-foreground">
                  Every one of these events is on the map.
                </p>
              )
            ) : (
              <IncidentList incidents={shown} open={search.incident} onOpen={openIncident} />
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

/** A choice that is in force stays in its list, also when nothing matches it any more. */
const withChosen = (list: readonly Option[], chosen: string | undefined): readonly Option[] =>
  chosen && !list.some((o) => o.value === chosen) ? [...list, { value: chosen, n: 0 }] : list;

function FilterBar({
  days,
  all,
  filters,
  onChange,
  onClear,
}: {
  days: IncidentPeriod;
  /** Undefined until they are loaded: nothing is counted then. */
  all: readonly Incident[] | undefined;
  filters: Pick<EventsSearch, "kind" | "weapon" | "country" | "system">;
  onChange: (c: Parameters<typeof withSearch>[1]) => void;
  onClear: (() => void) | undefined;
}) {
  const { kinds, weapons, countries, systems } = useMemo(
    () => filterOptions(all ?? NONE, filters),
    [all, filters],
  );
  const names = useMemo(() => systemNames(all ?? NONE), [all]);
  const count = (list: readonly Option[], v: string) => list.find((o) => o.value === v)?.n ?? 0;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2.5">
        <Segmented
          label="Period"
          value={String(days)}
          onChange={(v) => onChange({ days: Number(v) as IncidentPeriod, incident: undefined })}
          options={INCIDENT_PERIODS.map((p) => ({ value: String(p), label: `${p} days` }))}
        />
        <div role="group" aria-label="Kind of event" className="flex flex-wrap gap-1.5">
          {INCIDENT_KINDS.map((k) => (
            <FilterChip
              key={k}
              pressed={filters.kind === k}
              onClick={() => onChange({ kind: filters.kind === k ? undefined : k })}
            >
              <span className="inline-flex items-center gap-1.5">
                <KindSymbol kind={k} />
                {EVENT_KIND_LABEL[k]}
                {all && <span className="tabular-nums">{count(kinds, k)}</span>}
              </span>
            </FilterChip>
          ))}
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <Select
          aria-label="Weapon"
          value={filters.weapon ?? ""}
          onChange={(e) => onChange({ weapon: e.target.value as EventsSearch["weapon"] })}
        >
          <option value="">Any weapon</option>
          {INCIDENT_WEAPONS.filter((w) => count(weapons, w) || w === filters.weapon).map((w) => (
            <option key={w} value={w}>
              {WEAPON_LABEL[w]} ({count(weapons, w)})
            </option>
          ))}
        </Select>
        <Select
          aria-label="Country"
          value={filters.country ?? ""}
          onChange={(e) => onChange({ country: e.target.value })}
        >
          <option value="">Any country</option>
          {withChosen(countries, filters.country).map((o) => (
            <option key={o.value} value={o.value}>
              {countryName(o.value)} ({o.n})
            </option>
          ))}
        </Select>
        <Select
          aria-label="System"
          className="col-span-2 sm:w-64"
          value={filters.system ?? ""}
          onChange={(e) => onChange({ system: e.target.value })}
        >
          <option value="">Any system, or none named</option>
          {withChosen(systems, filters.system).map((o) => (
            <option key={o.value} value={o.value}>
              {names.get(o.value) ?? o.value} ({o.n})
            </option>
          ))}
        </Select>
        {onClear && (
          <Btn variant="quiet" size="sm" className="justify-self-start" onClick={onClear}>
            Clear filters
          </Btn>
        )}
      </div>
    </div>
  );
}
