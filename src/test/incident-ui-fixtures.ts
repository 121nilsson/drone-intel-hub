import type { Incident, IncidentPlace } from "@/entities/incident/types";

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
