import {
  draftsFromReading,
  draftsFromSystems,
  buildIncidents,
  incidentDay,
} from "@/entities/incident/build";
import type { Incident } from "@/entities/incident/types";
import { catalogueView } from "@/entities/drone/identity-group";
import type { IncidentOverview, IncidentPeriod } from "@/shared/contracts/incidents";
import { serverServices } from "@/shared/infra/server-services.server";
import { gazetteer } from "./gazetteer.server";

/** The most readings joined in; the reader adds under a hundred a day. */
const MAX_READINGS = 10_000;
/** Reading the catalogue costs a second; several panels on several pages ask at once. */
const FRESH_MS = 60_000;

let cached: { at: number; incidents: Promise<Incident[]> } | undefined;

async function compute(): Promise<Incident[]> {
  const { backend, incidentReads } = serverServices();
  const [stored, readings] = await Promise.all([
    (await backend.documents()).load("drones"),
    incidentReads.inForce(MAX_READINGS),
  ]);
  const systems = catalogueView((stored ?? []).map((d) => d.doc));
  return buildIncidents(
    [
      ...draftsFromSystems(systems),
      ...readings.flatMap(({ reading, post }) => draftsFromReading(post, reading.items)),
    ],
    gazetteer(),
  );
}

/** Every incident, newest first. Nothing is stored: a failure is thrown and not remembered. */
export function allIncidents(now = Date.now()): Promise<Incident[]> {
  if (cached && now - cached.at < FRESH_MS) return cached.incidents;
  const incidents = compute();
  const entry = { at: now, incidents };
  cached = entry;
  incidents.catch(() => {
    if (cached === entry) cached = undefined;
  });
  return incidents;
}

/** Forgets the computed incidents, after something they rest on was changed. */
export const incidentsChanged = (): void => {
  cached = undefined;
};

export async function incidentOverview(
  days: IncidentPeriod,
  now = Date.now(),
): Promise<IncidentOverview> {
  const from = new Date(now - days * 86_400_000).toISOString().slice(0, 10);
  const incidents = (await allIncidents(now)).filter((i) => incidentDay(i) >= from);
  return { days, incidents, generatedAt: new Date(now).toISOString() };
}
