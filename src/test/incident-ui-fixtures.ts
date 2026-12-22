import type { Incident, IncidentPlace } from "@/entities/incident/types";
import type { IncidentOverview } from "@/shared/contracts/incidents";

/** Incidents for the tests of the map and the Events page. */

export const place = (over: Partial<IncidentPlace> = {}): IncidentPlace => ({
  id: "703845",
  name: "Kramatorsk",
  country: "UA",
  lat: 48.72,
  lon: 37.56,
  precision: "town",
  ...over,
});

export const overview = (over: Partial<IncidentOverview> = {}): IncidentOverview => ({
  days: 7,
  incidents: [],
  nights: [],
  unreadDays: [],
  yearOnly: 0,
  setAside: 0,
  generatedAt: "2026-12-22T12:00:00Z",
  ...over,
});

export const incident = (over: Partial<Incident> = {}): Incident => ({
  id: "inc_1",
  kind: "strike",
  weapons: ["drone"],
  reportedOn: "2026-12-21",
  systems: [],
  reports: [
    {
      postId: "rybar|1",
      source: "Rybar · https://t.me/rybar/1",
      quote: "A drone hit the depot.",
      reportedOn: "2026-12-21",
      readBy: "extraction",
    },
  ],
  outlets: 1,
  ...over,
});
