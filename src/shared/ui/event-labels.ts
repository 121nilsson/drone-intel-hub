import {
  CircleDot,
  Crosshair,
  Eye,
  Factory,
  Flag,
  FlaskConical,
  ShieldX,
  Sparkles,
  Truck,
  type LucideIcon,
} from "lucide-react";
import type {
  Incident,
  IncidentPlace,
  IncidentWeapon,
  UnplacedReason,
} from "@/entities/incident/types";
import { countryName } from "@/entities/normalization/country";
import { normalizeDate } from "@/entities/normalization/dates";
import type { ReportedEvent, ReportedEventKind } from "@/entities/drone/types";

/** How a reported event reads on the dossier and in the briefing. */

export const EVENT_KIND_LABEL: Record<ReportedEventKind, string> = {
  sighting: "Sighting",
  strike: "Strike",
  shootdown: "Shot down",
  capture: "Captured",
  test: "Test",
  unveiling: "Unveiled",
  delivery: "Delivery",
  production: "Production",
  other: "Event",
};

/** In the order a list grouped by kind shows them; what has no kind of its own comes last. */
export const EVENT_KIND_ICON: Record<ReportedEventKind, LucideIcon> = {
  strike: Crosshair,
  shootdown: ShieldX,
  capture: Flag,
  sighting: Eye,
  test: FlaskConical,
  unveiling: Sparkles,
  delivery: Truck,
  production: Factory,
  other: CircleDot,
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Mar 2025", "Mar 2025" or "2025", as far as the report dated it. */
export function eventDateText(e: Pick<ReportedEvent, "date" | "dateLabel">): string {
  const d = e.date;
  if (!d) return "date not stated";
  const [y, m, day] = d.split("-");
  const month = m ? MONTHS[Number(m) - 1] : undefined;
  if (!month) return y ?? d;
  return day ? `${Number(day)} ${month} ${y}` : `${month} ${y}`;
}

/** "12 Mar 2025" for an ISO day, "Mar 2025" for a month, "2025" for a year. */
export const dayText = (date: string): string => eventDateText({ date });

/** The heading over a day, a month or a year: "21 December 2026", "December 2026", "2026". */
export function periodText(period: string): string {
  const [y, m, day] = period.split("-");
  if (!m) return period;
  return new Date(Date.UTC(Number(y), Number(m) - 1, Number(day ?? 1))).toLocaleDateString(
    "en-GB",
    {
      ...(day ? { day: "numeric" } : {}),
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    },
  );
}

/**
 * The report's own wording of the date, where it says something the resolved date does not: "first
 * quarter of 2030" beside 2030, "14-16 December" or "by 16 December" beside 16 Dec 2026, "over the
 * past 24 hours" beside no date at all. Not "16 December" beside 16 Dec 2026, nor "in December 2026"
 * beside Dec 2026. "Today" is the report's today, so beside its day it only misleads.
 */
export function eventWording(e: Pick<ReportedEvent, "date" | "dateLabel">): string | undefined {
  const wording = e.dateLabel?.trim();
  if (!wording || !e.date) return wording || undefined;
  const said = wording.toLowerCase().replace(/^(?:in|during|on)\s+/, "");
  if (e.date.length === 10) {
    if (/^(?:today|yesterday)$/.test(said)) return undefined;
    const day = said.replace(/(\d)(?:st|nd|rd|th)\b/, "$1");
    const read = normalizeDate(day) ?? normalizeDate(`${day} ${e.date.slice(0, 4)}`);
    return read === e.date ? undefined : wording;
  }
  const same = [e.date, dayText(e.date), periodText(e.date)].map((t) => t.toLowerCase());
  return same.includes(said) ? undefined : wording;
}

/* Incidents: what happened, on the Events page and wherever one is shown. */

export const WEAPON_LABEL: Record<IncidentWeapon, string> = {
  drone: "Drone",
  missile: "Missile",
  artillery: "Artillery",
  other: "Other",
  not_stated: "Weapon not stated",
};

/** Why an incident is listed and not drawn, in plain words. */
export const UNPLACED_LABEL: Record<UnplacedReason, string> = {
  no_place: "No place is stated",
  country_only: "Only a country is stated",
  several_places: "Several places are named together",
  launch_site: "Names the launch site, not where it hit",
  ambiguous: "Several places have this name",
  unknown: "The place name is not in our register",
};

/** Names that already say what kind of area they are. */
const SELF_EXPLAINING =
  /\b(?:region|oblast|krai|republic|okrug|province|governorate|district|raion|county|state|city|emirate|crimea|sevastopol|strip|west bank)\b/i;

/** "Kharkiv region", "Krasnodar Krai", "Crimea". */
export const regionWords = (name: string): string =>
  SELF_EXPLAINING.test(name) ? name : `${name} region`;

/** A place with its precision in words: "Bakhmut", "near Robotyne", "Kharkiv region". */
export function placeWords(p: Pick<IncidentPlace, "name" | "precision" | "country">): string {
  if (p.precision === "near") return /\bsector\b/i.test(p.name) ? p.name : `near ${p.name}`;
  if (p.precision === "district")
    return SELF_EXPLAINING.test(p.name) ? p.name : `${p.name} district`;
  // Open water has no country and is called by its own name.
  if (p.precision === "region") return p.country ? regionWords(p.name) : p.name;
  return p.name;
}

/** Where an incident was, as far as it is known: the place, the report's wording, or the country. */
export function incidentPlaceText(
  i: Pick<Incident, "place" | "placeText" | "country" | "unplaced">,
): string {
  if (i.place) return placeWords(i.place);
  return i.placeText ?? (i.country ? countryName(i.country) : "Place not stated");
}

/**
 * The report's own words for the place, where the mark on the map stands for a whole region or
 * district: "near Mysove in occupied Crimea" beside Crimea. Nothing when they only repeat its name.
 */
export function incidentPlaceWording(i: Pick<Incident, "place" | "placeText">): string | undefined {
  const { place, placeText } = i;
  if (!place || !placeText || (place.precision !== "region" && place.precision !== "district"))
    return undefined;
  const bare = (s: string) =>
    s
      .toLowerCase()
      .replace(/\b(?:the|region|oblast|district|occupied|temporarily|of|in)\b|[^\p{L}\d]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  return bare(placeText) === bare(place.name) ? undefined : placeText;
}

/** "20 Dec 2026" as a report dates it, "reported 21 Dec 2026" when none does. */
export function incidentDateText(i: Pick<Incident, "date" | "reportedOn">): string {
  if (i.date) return dayText(i.date);
  return i.reportedOn ? `reported ${dayText(i.reportedOn)}` : "date not stated";
}

export const outletsText = (n: number): string => `${n} ${n === 1 ? "outlet" : "outlets"}`;

export const eventsText = (n: number): string => `${n} ${n === 1 ? "event" : "events"}`;
