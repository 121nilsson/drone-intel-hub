import type { ReportedEventKind } from "@/entities/drone/types";
import type { EventRow } from "@/features/briefing/week-events";
import type { FigureChange } from "@/features/briefing/week-figures";
import { EVENT_KIND_LABEL } from "@/shared/ui/event-labels";

/** The most reasons one row has room for. */
const REASONS = 2;

/** Kinds whose label is not the noun a count needs: "3 shot down". */
const COUNTED: Partial<Record<ReportedEventKind, string>> = {
  strike: "strikes",
  sighting: "sightings",
  test: "tests",
  delivery: "deliveries",
};

function eventsInWords(kind: ReportedEventKind, n: number): string {
  const one = EVENT_KIND_LABEL[kind].toLowerCase();
  return n === 1 ? one : `${n} ${COUNTED[kind] ?? one}`;
}

/**
 * Why a system was in the news, in a few words from what the week's reports gave: what happened
 * to it, a purchase, a new figure. Empty when they only named it, which is said by saying nothing.
 */
export function whyReported(
  id: string,
  week: {
    events: readonly EventRow[];
    figures: readonly FigureChange[];
    /** Systems a contract of the week names. */
    bought: ReadonlySet<string>;
  },
): string {
  const kinds = new Map<ReportedEventKind, number>();
  for (const e of week.events)
    // "Event" says nothing about why.
    if (e.kind !== "other" && e.systems.some((s) => s.id === id))
      kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
  const mine = week.figures.filter((f) => f.drone.id === id && !f.implausible);
  const figure = mine.find((f) => !f.unconfirmed) ?? mine[0];
  const reasons = [
    ...[...kinds].sort((a, b) => b[1] - a[1]).map(([kind, n]) => eventsInWords(kind, n)),
    ...(week.bought.has(id) ? ["purchase"] : []),
    ...(figure ? [`new figure: ${figure.spec.label.toLowerCase()}`] : []),
  ];
  // One of each sort before a second kind of event, so a purchase is not hidden by two strikes.
  const first = [reasons[0], ...reasons.slice(Math.max(1, kinds.size)), ...reasons.slice(1)];
  return [...new Set(first.filter((r): r is string => !!r))].slice(0, REASONS).join(", ");
}
