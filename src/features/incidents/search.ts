import {
  INCIDENT_KINDS,
  INCIDENT_WEAPONS,
  type IncidentKind,
  type IncidentWeapon,
} from "@/entities/incident/types";
import { INCIDENT_PERIODS, type IncidentPeriod } from "@/shared/contracts/incidents";

/** What the Events page shows, as its address. A period of 7 days is the default and left out. */
export interface EventsSearch {
  days?: IncidentPeriod;
  kind?: IncidentKind;
  weapon?: IncidentWeapon;
  /** The first and last of the days shown, as ISO days; together or not at all. */
  from?: string;
  to?: string;
  /** ISO country. */
  country?: string;
  /** A system's id. */
  system?: string;
  /** At least this many outlets reported it. */
  outlets?: MinOutlets;
  /** A place's id: chosen on the map. */
  place?: string;
  /** An incident's id: opened in the list. */
  incident?: string;
}

export const MIN_OUTLETS = [2, 3, 5] as const;
export type MinOutlets = (typeof MIN_OUTLETS)[number];

export const DEFAULT_DAYS: IncidentPeriod = 7;

const LONGEST_ID = 200;
/** The router reads "703448" in an address as a number, and a place's id can be one. */
const id = (v: unknown): string | undefined => {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  return s && s.length <= LONGEST_ID ? s : undefined;
};

/** A day that exists: "2026-02-30" does not. */
const day = (v: unknown): string | undefined => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().startsWith(v) ? v : undefined;
};

/** Anything unknown is dropped, so a bad link opens the page instead of breaking it. */
export function parseEventsSearch(s: Record<string, unknown>): EventsSearch {
  const days = INCIDENT_PERIODS.find((p) => p === Number(s["days"]));
  const kind = INCIDENT_KINDS.find((k) => k === s["kind"]);
  const weapon = INCIDENT_WEAPONS.find((w) => w === s["weapon"]);
  const country = id(s["country"])?.toUpperCase();
  const system = id(s["system"]);
  const outlets = MIN_OUTLETS.find((n) => n === Number(s["outlets"]));
  const [from, to] = [day(s["from"]), day(s["to"])];
  const place = id(s["place"]);
  const incident = id(s["incident"]);
  return {
    ...(days && days !== DEFAULT_DAYS ? { days } : {}),
    ...(from && to && from <= to ? { from, to } : {}),
    ...(kind ? { kind } : {}),
    ...(weapon ? { weapon } : {}),
    ...(country && /^[A-Z]{2}$/.test(country) ? { country } : {}),
    ...(system ? { system } : {}),
    ...(outlets ? { outlets } : {}),
    ...(place ? { place } : {}),
    ...(incident ? { incident } : {}),
  };
}

/** The search with some of it changed; `undefined` or "" takes a part away. */
export function withSearch(
  s: EventsSearch,
  change: { [K in keyof EventsSearch]?: EventsSearch[K] | "" | undefined },
): EventsSearch {
  return parseEventsSearch({ ...s, ...change });
}
