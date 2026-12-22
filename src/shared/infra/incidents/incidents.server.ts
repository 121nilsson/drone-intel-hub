import {
  draftsFromReading,
  draftsFromSystems,
  buildIncidents,
  incidentDay,
  placeDraft,
} from "@/entities/incident/build";
import { FIRST_VERSION_WITH_EVENTS, tallyCoverage, unreadDays } from "@/entities/incident/coverage";
import { raidsFrom, type RaidNight } from "@/entities/incident/raid-report";
import type { Incident } from "@/entities/incident/types";
import { catalogueView } from "@/entities/drone/identity-group";
import {
  INCIDENT_PERIODS,
  type IncidentOverview,
  type IncidentPeriod,
  type ReaderAgreement,
} from "@/shared/contracts/incidents";
import { serverServices } from "@/shared/infra/server-services.server";
import { gazetteer } from "./gazetteer.server";

/** More than the reader can add in the longest period: 20 a run, four runs an hour. */
const MAX_READINGS = 200_000;
/** Reading the catalogue costs a second; several panels on several pages ask at once. */
const FRESH_MS = 60_000;
/** Which days were read changes slowly, and is told from the text of every older post. */
const COVERAGE_MS = 2 * 3_600_000;
const DAY_MS = 86_400_000;
const LONGEST = Math.max(...INCIDENT_PERIODS);
const dayAgo = (now: number, days: number) => new Date(now - days * DAY_MS).toISOString();

export interface ComputedIncidents {
  /** Newest first. */
  incidents: Incident[];
  /** Those the incident reader's answer takes off the list. */
  setAside: Incident[];
  nights: RaidNight[];
  agreement: ReaderAgreement;
}

/** An answer kept for a while. A failure is thrown and not remembered. */
function kept<T>(forMs: number, compute: (now: number) => Promise<T>) {
  let entry: { at: number; value: Promise<T> } | undefined;
  return {
    get(now: number): Promise<T> {
      if (entry && now - entry.at < forMs) return entry.value;
      const mine = { at: now, value: compute(now) };
      entry = mine;
      mine.value.catch(() => {
        if (entry === mine) entry = undefined;
      });
      return mine.value;
    },
    forget: () => {
      entry = undefined;
    },
  };
}

/**
 * The incident reader's word stands against the main extraction's for an event without a place:
 * the extraction is asked about systems and files an event beside them, the reader is asked for
 * incidents alone. One with a place stays, marked, because one miss of the reader would take a real
 * event off the map; the Operations page shows how many of those it finds.
 */
const givesWay = (i: Incident) => !!i.readerFoundNone && !i.place;

async function compute(now: number): Promise<ComputedIncidents> {
  const { backend, incidentReads } = serverServices();
  const [stored, readings, raidPosts] = await Promise.all([
    (await backend.documents()).load("drones"),
    incidentReads.inForce(MAX_READINGS),
    incidentReads.raidPosts(dayAgo(now, LONGEST)),
  ]);
  const systems = catalogueView((stored ?? []).map((d) => d.doc));
  const gaz = gazetteer();
  const { nights, rest } = raidsFrom(
    raidPosts,
    [
      ...draftsFromSystems(systems),
      ...readings.flatMap(({ reading, post }) => draftsFromReading(post, reading.items)),
    ],
    (d) => !!placeDraft(d, gaz).place,
  );
  const read = new Set(readings.flatMap((r) => (r.cut ? [] : [r.reading.postId])));
  const all = buildIncidents(rest, gaz, read);
  const setAside = all.filter(givesWay);
  const judged = all.filter((i) => {
    const extracted = i.reports.filter((r) => r.readBy === "extraction");
    return i.place && extracted.length && extracted.every((r) => r.postId && read.has(r.postId));
  });
  return {
    incidents: all.filter((i) => !givesWay(i)),
    setAside,
    nights,
    agreement: {
      placed: judged.length,
      placedFound: judged.filter((i) => !i.readerFoundNone).length,
      setAside: setAside.length,
    },
  };
}

const computed = kept(FRESH_MS, compute);
const coverage = kept(COVERAGE_MS, async (now) =>
  tallyCoverage(
    await serverServices().incidentReads.coverage(dayAgo(now, LONGEST), FIRST_VERSION_WITH_EVENTS),
  ),
);

/** Every incident and night. Nothing is stored. */
export const computedIncidents = (now = Date.now()): Promise<ComputedIncidents> =>
  computed.get(now);

/** Forgets the computed incidents, after something they rest on was changed. */
export const incidentsChanged = (): void => computed.forget();

export async function incidentOverview(
  days: IncidentPeriod,
  now = Date.now(),
): Promise<IncidentOverview> {
  const [all, tally] = await Promise.all([computedIncidents(now), coverage.get(now)]);
  const period = Array.from({ length: days + 1 }, (_, i) => dayAgo(now, days - i).slice(0, 10));
  const from = period[0]!;
  const inPeriod = (list: readonly Incident[]) => list.filter((i) => incidentDay(i) >= from);
  const isYearOnly = (i: Incident) => i.date?.length === 4;
  const reported = inPeriod(all.incidents);
  return {
    days,
    incidents: reported.filter((i) => !isYearOnly(i)),
    nights: all.nights.filter((n) => n.night >= from),
    unreadDays: unreadDays(period, tally),
    yearOnly: reported.filter(isYearOnly).length,
    setAside: inPeriod(all.setAside).length,
    generatedAt: new Date(now).toISOString(),
  };
}
