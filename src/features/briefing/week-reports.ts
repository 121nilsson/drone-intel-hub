import { postTime } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import { detectLanguagePreD0 } from "@/entities/normalization/language-legacy";
import type { Drone, NameOf } from "@/entities/drone/types";
import type { FigureChange } from "@/entities/briefing/week-figures";
import type { EventRow } from "@/features/briefing/week-events";
import { distinctOutlets } from "@/entities/briefing/outlets";
import { EVENT_KIND_LABEL, incidentPlaceText } from "@/shared/ui/event-labels";

/**
 * The week's reports by weight instead of by hour: how many outlets carry the story first, then
 * whether it gave a new figure or an event, then how new it is. Pure.
 */
export interface WeekReport {
  id: string;
  url: string;
  at: number;
  /** The outlet of the post shown, first; then the others that carry the story. */
  outlets: string[];
  systems: Drone[];
  /** An English line: the post's own first line, or what the system read out of it. */
  headline: string;
  /** The line is the post's own; otherwise the original is in another language. */
  own: boolean;
  /** The post as written, for the reader who opens it. */
  original: string;
}

const HEADLINE_CHARS = 150;
const ORIGINAL_CHARS = 700;

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** The first line that says something; some feeds open with the outlet's own name. */
const firstLine = (text: string, outlet: string) =>
  text
    .split(/\n+/)
    .find((l) => /\p{L}{3}/u.test(l) && !(l.length < 80 && l.trim().startsWith(outlet))) ?? "";

/** "strike, Kharkiv", as the Events page words it. */
export function eventWords(row: EventRow): string {
  const place = row.incident
    ? row.incident.place || row.incident.placeText
      ? incidentPlaceText(row.incident)
      : ""
    : (row.event?.place ?? "");
  const kind = EVENT_KIND_LABEL[row.kind].toLowerCase();
  return place ? `${kind}, ${place}` : kind;
}

const postsOf = (row: EventRow): string[] => [
  ...new Set(
    row.incident
      ? row.incident.reports.flatMap((r) => r.postId ?? [])
      : (row.event?.sources ?? []).flatMap((s) => s.sourceId ?? []),
  ),
];

function said(
  systems: readonly Drone[],
  figures: readonly FigureChange[],
  events: EventRow[],
  nameOf: NameOf,
) {
  const parts = [
    ...figures.slice(0, 2).map((f) => `${nameOf(f.drone)} ${f.spec.label.toLowerCase()} ${f.now}`),
    ...events.slice(0, 2).map(eventWords),
  ];
  if (parts.length) return parts.join("; ");
  const names = systems.slice(0, 3).map(nameOf);
  return `Names ${names.join(", ")}${systems.length > 3 ? ` and ${systems.length - 3} more` : ""}`;
}

export function weekReports({
  posts,
  from,
  resolve,
  drones,
  figures,
  events,
  nameOf = (d) => d.name,
}: {
  /** The loaded posts, duplicates included: a duplicate is another outlet with the same story. */
  posts: readonly RawDispatch[];
  from: number;
  resolve: (id: string) => string | undefined;
  drones: readonly Drone[];
  figures: readonly FigureChange[];
  events: readonly EventRow[];
  /** What a line made up here calls a system. */
  nameOf?: NameOf;
}): WeekReport[] {
  const byId = new Map(drones.map((d) => [d.id, d]));
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
    const of = map.get(key);
    if (of) of.push(value);
    else map.set(key, [value]);
  };
  const copies = new Map<string, string[]>();
  for (const p of posts)
    if (p.status === "duplicate" && p.duplicateOf) push(copies, p.duplicateOf, p.sourceName);
  const figuresOf = new Map<string, FigureChange[]>();
  for (const f of figures) for (const id of f.postIds) push(figuresOf, id, f);
  const eventsOf = new Map<string, EventRow[]>();
  for (const e of events) for (const id of postsOf(e)) push(eventsOf, id, e);
  const sourcesOf = (e: EventRow) =>
    (e.incident?.reports ?? e.event?.sources ?? []).map((r) => r.source);

  const found: (WeekReport & { gave: boolean; story: string[] })[] = [];
  for (const p of posts) {
    const at = postTime(p);
    if (p.status !== "processed" || at < from) continue;
    const systems = [...new Set((p.droneIds ?? []).flatMap((id) => resolve(id) ?? []))].flatMap(
      (id) => byId.get(id) ?? [],
    );
    const mine = figuresOf.get(p.id) ?? [];
    const happened = eventsOf.get(p.id) ?? [];
    if (!systems.length && !mine.length && !happened.length) continue;
    // A digest lists many strikes and would be carried by every outlet that reports one of them.
    const story = happened.length === 1 ? happened : [];
    const own = detectLanguagePreD0(p.text) === "en";
    const line = own
      ? firstLine(p.text, p.sourceName.replace(/\s*\(.*?\)/g, ""))
          .replace(/\s+/g, " ")
          .trim()
      : "";
    found.push({
      id: p.id,
      url: p.url,
      at,
      outlets: distinctOutlets([
        p.sourceName,
        ...(copies.get(p.id) ?? []),
        ...story.flatMap(sourcesOf),
      ]),
      systems,
      headline: cut(line || said(systems, mine, happened, nameOf), HEADLINE_CHARS),
      own: !!line,
      original: cut(p.text.trim(), ORIGINAL_CHARS),
      gave: mine.length + happened.length > 0,
      story: story.map((e) => e.key),
    });
  }
  found.sort(
    (a, b) => b.outlets.length - a.outlets.length || Number(b.gave) - Number(a.gave) || b.at - a.at,
  );
  // One story once: the best-placed post stands for the others that report the same event.
  const told = new Set<string>();
  const out: WeekReport[] = [];
  for (const { gave: _gave, story, ...report } of found) {
    if (story.some((s) => told.has(s))) continue;
    for (const s of story) told.add(s);
    out.push(report);
  }
  return out;
}
