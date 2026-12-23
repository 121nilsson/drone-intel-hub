import type { AutonomyEvent } from "@/shared/contracts/verification";
import { changeOf } from "./ledger-change";

/**
 * How the ledger lays out the rows it has loaded: by day, with runs of the same routine decision
 * folded into one line, and the system a row is about read from the row itself. Display only: the
 * rows and their order are the server's.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const localDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "Today, Saturday 19 December", "Yesterday, ...", "Thursday 17 December", with the year only when it is not this one. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === now.getFullYear();
  const text = d.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  // en-GB puts a comma after the weekday; the header reads better without it.
  const plain = text.replace(",", "");
  const days = Math.round((localDay(now) - localDay(d)) / DAY_MS);
  if (days === 0) return `Today, ${plain}`;
  if (days === 1) return `Yesterday, ${plain}`;
  return plain;
}

/** The clock time of a row, in the reader's own zone. */
export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/** A moment as a figure: the clock time today, else the date and the time. */
export function whenText(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (localDay(d) === localDay(now)) return clockTime(iso);
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${clockTime(iso)}`;
}

export interface LedgerSubject {
  /** The system's name, or the collection in plain words. */
  name: string;
  /** The dossier id for a link, when the row is about one catalogue entry. */
  droneId?: string;
  /** The second entry of a pair ("A and B are two systems"). */
  otherDroneId?: string;
  /** The spec field the row changed, as words ("payload capacity"). */
  field?: string;
  /** The id of what the row is about, when it is not a catalogue entry. */
  id?: string;
}

const COLLECTION_NAMES: Record<string, string> = {
  dispatches: "Dispatch",
  candidates: "Intake queue",
  media: "Media",
  sources: "Source",
  dynamic_rules: "Rule",
  spec_keys: "Spec key",
  model_routes: "Model route",
  extraction_hints: "Extraction hint",
  relevance_hints: "Relevance hint",
  verifier_paths: "Verifier path",
  verifier_controls: "Verifier control",
  taxonomy_candidates: "Taxonomy candidate",
  notifications: "Notification",
  eval_corpus: "Known answer",
};

const words = (s: string) => s.replace(/_/g, " ");
const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** A collection's name for the page: a known one in words, else its own name made readable. */
export function collectionName(c: string): string {
  return COLLECTION_NAMES[c] ?? sentence(words(c));
}

const WHOLE = new Set(["catalogue", "aliases"]);
const DRONE_ID = /^[\p{L}\p{N}-]+-[0-9a-f]{4}$/u;
const SPEC_KEY = /^[a-z][a-z0-9_]*$/;
// A prefix that holds one of these is a sentence about the entry, not its name.
const SENTENCE = /\s(is|are|of|off|flies|and|was|has)\s/i;

/** Writers start the reason with "Name: " when the row is about one entry; read it back. */
function namePrefix(e: AutonomyEvent): string | undefined {
  if (e.targetCollection !== "drones" || WHOLE.has(e.targetId)) return undefined;
  const m = e.reason?.match(/^([^:\n]{1,60}): /);
  const name = m?.[1]?.trim();
  return name && !SENTENCE.test(` ${name} `) ? name : undefined;
}

export function subjectOf(e: AutonomyEvent): LedgerSubject {
  if (e.targetCollection !== "drones") {
    const name = collectionName(e.targetCollection);
    // "queue" on the intake queue says nothing the name does not.
    const repeats = name.toLowerCase().split(" ").includes(e.targetId.toLowerCase());
    return repeats ? { name } : { name, id: e.targetId };
  }
  if (WHOLE.has(e.targetId)) return { name: sentence(e.targetId) };
  const [first, second] = e.targetId.split("/");
  return {
    name: namePrefix(e) ?? first!,
    droneId: first!,
    ...(second && DRONE_ID.test(second) ? { otherDroneId: second } : {}),
    ...(second && SPEC_KEY.test(second) ? { field: words(second) } : {}),
  };
}

/** The reason without the "Name: " it starts with, when that name is already shown beside it. */
export function reasonText(e: AutonomyEvent): string | undefined {
  if (!e.reason) return undefined;
  const rest = namePrefix(e) ? e.reason.slice(e.reason.indexOf(": ") + 2) : e.reason;
  return sentence(rest) || undefined;
}

/** A long id (an image hash) cut to its first characters; the whole id stays in the tooltip. */
export function shortId(id: string): string {
  return id.length > 24 ? `${id.slice(0, 12)}…` : id;
}

export type LedgerLine =
  | { type: "one"; event: AutonomyEvent }
  /** Consecutive rows that say the same thing about different entries, in the same minute. */
  | { type: "fold"; events: AutonomyEvent[] };

/**
 * A row can be folded only when everything the page shows of it, apart from the entry it names and
 * the source it rests on, is the same as its neighbour's: one catalogue entry, not taken back, no
 * coverage to draw and nothing to act on.
 */
function foldable(e: AutonomyEvent): boolean {
  return (
    e.targetCollection === "drones" &&
    !WHOLE.has(e.targetId) &&
    !e.targetId.includes("/") &&
    !e.reversedBy &&
    coverageOf(e) === undefined &&
    namePrefix(e) !== undefined
  );
}

const changeKey = (e: AutonomyEvent) => {
  const c = changeOf(e);
  return c ? `${c.from ?? ""}→${c.to}` : "";
};

const sameRun = (a: AutonomyEvent, b: AutonomyEvent) =>
  a.action === b.action &&
  a.actor === b.actor &&
  a.verdict === b.verdict &&
  a.at.slice(0, 16) === b.at.slice(0, 16) &&
  reasonText(a) === reasonText(b) &&
  changeKey(a) === changeKey(b);

export function foldLines(events: readonly AutonomyEvent[], fold: boolean): LedgerLine[] {
  const lines: LedgerLine[] = [];
  for (const e of events) {
    const last = lines[lines.length - 1];
    if (fold && last && foldable(e)) {
      const head = last.type === "fold" ? last.events[0]! : last.event;
      if (foldable(head) && sameRun(head, e)) {
        if (last.type === "fold") last.events.push(e);
        else lines[lines.length - 1] = { type: "fold", events: [last.event, e] };
        continue;
      }
    }
    lines.push({ type: "one", event: e });
  }
  return lines;
}

export interface LedgerDay {
  key: number;
  label: string;
  lines: LedgerLine[];
  /** Runs that day that changed nothing and are left out of `lines`. */
  quiet: number;
}

const dayName = (key: number) => {
  const d = new Date(key);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/**
 * Rows grouped under one header per local day; a day split across pages stays one group. `quiet`
 * is the number of runs left out per local day; a day that has nothing else still gets its header,
 * down to the oldest day loaded, so a gap is never read as a day the system stood still.
 */
export function groupByDay(
  events: readonly AutonomyEvent[],
  fold: boolean,
  now: Date = new Date(),
  quiet: Readonly<Record<string, number>> = {},
  more = false,
): LedgerDay[] {
  const days: { key: number; label: string; events: AutonomyEvent[] }[] = [];
  for (const e of events) {
    const key = localDay(new Date(e.at));
    const last = days[days.length - 1];
    if (last && last.key === key) last.events.push(e);
    else days.push({ key, label: dayLabel(e.at, now), events: [e] });
  }
  const oldest = days[days.length - 1]?.key ?? Infinity;
  for (const day of Object.keys(quiet)) {
    const [y, m, d] = day.split("-").map(Number);
    const at = new Date(y!, m! - 1, d);
    const key = at.getTime();
    if (days.some((x) => x.key === key) || (more && key < oldest)) continue;
    days.push({ key, label: dayLabel(at.toISOString(), now), events: [] });
  }
  return days
    .sort((a, b) => b.key - a.key)
    .map((d) => ({
      key: d.key,
      label: d.label,
      lines: foldLines(d.events, fold),
      quiet: quiet[dayName(d.key)] ?? 0,
    }));
}

export interface Coverage {
  verified: number;
  uncertain: number;
  rejected: number;
}

function readCoverage(v: unknown): Coverage | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const n = (k: string) => (typeof o[k] === "number" ? (o[k] as number) : undefined);
  const verified = n("verified");
  if (verified === undefined) return undefined;
  return { verified, uncertain: n("uncertain") ?? 0, rejected: n("rejected") ?? 0 };
}

/** A verification run's coverage after it, and before it when the row records that. */
export function coverageOf(e: AutonomyEvent): { after: Coverage; before?: Coverage } | undefined {
  const after = readCoverage(e.after);
  if (!after) return undefined;
  const before = readCoverage(e.before);
  return before ? { after, before } : { after };
}

export type RuleState = "shadow" | "live" | "stopped";

export interface RuleSegment {
  state: RuleState;
  from: string;
  /** Undefined while it still holds. */
  to?: string;
}

export interface RuleDecisionRow {
  ruleId: string;
  decision: string;
  actor: string;
  note: string | null;
  at: string;
}

export interface RuleTrack {
  ruleId: string;
  /** "Add stopword" for a generated rule id, else undefined. */
  kind?: string;
  /** The short id shown in the list. */
  short: string;
  /** Each state the rule was in, oldest first; the last one holds now. */
  segments: RuleSegment[];
  state: RuleState;
  /** The newest decision, whose note says why. */
  last: RuleDecisionRow;
}

const STATE: Record<string, RuleState> = {
  shadowed: "shadow",
  activated: "live",
  auto_activated: "live",
  rejected: "stopped",
  quarantined: "stopped",
};

/**
 * One track per rule from its decisions, in time order: each decision starts a state that lasts
 * until the next one, so a rule sent back to shadow or stopped and started again reads right.
 */
export function ruleTracks(recent: readonly RuleDecisionRow[]): RuleTrack[] {
  const byRule = new Map<string, RuleDecisionRow[]>();
  for (const d of recent) {
    if (!STATE[d.decision]) continue;
    byRule.set(d.ruleId, [...(byRule.get(d.ruleId) ?? []), d]);
  }
  const tracks: RuleTrack[] = [];
  for (const [ruleId, rows] of byRule) {
    const ordered = [...rows].sort((a, b) => a.at.localeCompare(b.at));
    const segments: RuleSegment[] = ordered.map((d, i) => ({
      state: STATE[d.decision]!,
      from: d.at,
      ...(ordered[i + 1] ? { to: ordered[i + 1]!.at } : {}),
    }));
    const m = ruleId.match(/^hyp-([a-z_]+)-([a-z0-9]+)$/);
    tracks.push({
      ruleId,
      ...(m ? { kind: sentence(words(m[1]!)) } : {}),
      short: m ? m[2]! : ruleId,
      segments,
      state: segments[segments.length - 1]!.state,
      last: ordered[ordered.length - 1]!,
    });
  }
  return tracks.sort((a, b) => b.segments[0]!.from.localeCompare(a.segments[0]!.from));
}

/** Whole days a rule spent in shadow, counting a shadow that still holds up to now. */
export function shadowDays(t: RuleTrack, nowIso: string): number | undefined {
  const shadows = t.segments.filter((s) => s.state === "shadow");
  if (!shadows.length) return undefined;
  const ms = shadows.reduce(
    (sum, s) => sum + Math.max(0, Date.parse(s.to ?? nowIso) - Date.parse(s.from)),
    0,
  );
  return Math.round(ms / DAY_MS);
}
