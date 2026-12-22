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
