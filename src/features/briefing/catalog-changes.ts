import type { Drone, EvolutionEvent } from "@/entities/drone/types";

/**
 * The week's history events as a timeline: the intake's bookkeeping words become a kind, the notes
 * about a model that did not answer are taken out of the sentence, and the two events one intake
 * writes for a new system (promoted, then merged) become one. Pure.
 */

export type ChangeKind = "new" | "report" | "other";

export interface CatalogChange {
  key: string;
  drone: Drone;
  kind: ChangeKind;
  /** ISO, as stored. */
  date: string;
  /** What the change rested on: the rationale, then any notes later steps added to it. */
  notes: string[];
  /** The first note that says something about the system, for one line. */
  summary: string;
  /** Which model step was skipped and what was kept instead, in the pipeline's words. */
  degraded: string[];
  source: string;
}

export interface ChangeDay {
  /** Local day, YYYY-MM-DD. */
  day: string;
  changes: CatalogChange[];
}

type Event = EvolutionEvent & { drone: Drone };

const PROMOTED = "Promoted from intake queue";
const MERGED = /^Merged intake:\s*/;
const DEGRADED = /\s*·\s*(tier-\d AI unavailable — kept [\w -]+?)(?=\s*(?:·|$))/g;
/** One intake writes both of its events within this time. */
const SAME_INTAKE_MS = 5 * 60_000;

function read(e: Event, i: number): CatalogChange {
  const degraded = [...e.description.matchAll(DEGRADED)].map((m) => m[1]!);
  const kind: ChangeKind =
    e.description === PROMOTED ? "new" : MERGED.test(e.description) ? "report" : "other";
  const notes = e.description
    .replace(DEGRADED, "")
    .replace(MERGED, "")
    .split(" · ")
    .map((n) => n.trim())
    .filter(Boolean);
  return {
    key: `${e.drone.id}|${e.date}|${i}`,
    drone: e.drone,
    kind,
    date: e.date,
    notes,
    summary: notes.find((n) => !/^Tier \d screening:/.test(n)) ?? notes[0] ?? "",
    degraded,
    source: e.source,
  };
}

const p = (n: number) => String(n).padStart(2, "0");

/** The local day of a stored date; a date without a time is that day everywhere. */
export function localDay(iso: string): string {
  const t = Date.parse(iso);
  if (iso.length <= 10 || !Number.isFinite(t)) return iso.slice(0, 10);
  const d = new Date(t);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "15:42", or nothing when the stored date has no time. */
export function localTime(iso: string): string {
  const t = Date.parse(iso);
  if (iso.length <= 10 || !Number.isFinite(t)) return "";
  const d = new Date(t);
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Newest first in, newest first out. */
export function catalogChanges(events: readonly Event[]): CatalogChange[] {
  const all = events.map(read);
  const folded = new Set<CatalogChange>();
  for (const promoted of all) {
    if (promoted.kind !== "new") continue;
    const at = Date.parse(promoted.date);
    const merge = all
      .filter(
        (c) =>
          c.kind === "report" &&
          c.drone.id === promoted.drone.id &&
          c.source === promoted.source &&
          Math.abs(Date.parse(c.date) - at) <= SAME_INTAKE_MS,
      )
      .at(-1);
    if (!merge) continue;
    merge.kind = "new";
    folded.add(promoted);
  }
  return all.filter((c) => !folded.has(c));
}

export function changesByDay(changes: readonly CatalogChange[]): ChangeDay[] {
  const days: ChangeDay[] = [];
  for (const c of changes) {
    const day = localDay(c.date);
    const last = days.at(-1);
    if (last?.day === day) last.changes.push(c);
    else days.push({ day, changes: [c] });
  }
  return days;
}
