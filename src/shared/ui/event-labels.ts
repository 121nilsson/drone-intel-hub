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
