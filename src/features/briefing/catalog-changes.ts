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
/** Written by the pipeline when a model did not answer, on its own or after the rationale. */
const DEGRADED = /^tier-\d AI unavailable — /;
const SPLIT = /^Split from /;
/** One intake writes both of its events within this time. */
const SAME_INTAKE_MS = 5 * 60_000;

function read(e: Event): CatalogChange {
  const parts = e.description
    .replace(MERGED, "")
    .split(" · ")
    .map((n) => n.trim())
    .filter(Boolean);
  const notes = parts.filter((n) => !DEGRADED.test(n));
  const kind: ChangeKind =
    e.description === PROMOTED || SPLIT.test(e.description)
      ? "new"
      : MERGED.test(e.description) || e.kind === "mention"
        ? "report"
        : "other";
  return {
    // Not the position in the list: a newer event would move it, and an opened item would close.
    key: [e.drone.id, e.date, e.source, e.description].join("|"),
    drone: e.drone,
    kind,
    date: e.date,
    notes,
    summary:
      notes.find((n) => !/^Tier \d screening:/.test(n)) ?? notes[0] ?? "No rationale was recorded.",
    degraded: parts.filter((n) => DEGRADED.test(n)),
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
  const seen = new Map<string, number>();
  const all = events.map(read).map((c) => {
    const n = seen.get(c.key) ?? 0;
    seen.set(c.key, n + 1);
    return n ? { ...c, key: `${c.key}|${n}` } : c;
  });
  const folded = new Set<CatalogChange>();
  for (const promoted of all) {
    if (promoted.notes[0] !== PROMOTED) continue;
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
  const days = new Map<string, CatalogChange[]>();
  for (const c of changes) {
    const day = localDay(c.date);
    const list = days.get(day);
    if (list) list.push(c);
    else days.set(day, [c]);
  }
  return [...days]
    .map(([day, list]) => ({ day, changes: list }))
    .sort((a, b) => b.day.localeCompare(a.day));
}
