import type { RawDispatch } from "@/entities/dispatch/types";
import { outletKey } from "@/entities/source/outlet-record";
import { catalogNames } from "./catalog-names";
import { mentionsName, phoneticKey } from "./name-key";
import { attributeSemantic } from "./spec-engine";
import type { Drone } from "./types";

/**
 * What the system knows it is missing, as things to search the web for. Pure: the loop
 * (shared/infra/sources/gap-collection.server.ts) supplies the catalogue, the briefs' next checks,
 * the recall report's missing systems and its own ledger events, and does every fetch and write.
 *
 * Four kinds, taken in turn so none starves the others: a key figure a live entry lacks, a brief's
 * own next check, a reference system no kept post ever named, and a second outlet for a new name
 * only one outlet has reported.
 */

export type GapKind = "missing_figure" | "next_check" | "never_seen" | "new_name";

export interface GapTarget {
  kind: GapKind;
  /** The catalogue entry the search is for; absent for a system the catalogue lacks. */
  droneId?: string;
  name: string;
  /** Plain words only: this string is all that leaves the server. */
  query: string;
  reason: string;
  /** What the loop remembers a search under (the ledger event's target id). */
  key: string;
  /** The key figure sought, for `missing_figure`. */
  figure?: string;
  /**
   * For `new_name`: the outlet keys that already reported the name. A result from one of them
   * proves nothing, so the loop skips it.
   */
  outletKeys?: string[];
}

/** The figures a reader looks for first, as the attribute families they are filed under. */
export const KEY_FIGURES = [
  { id: "range", prefix: "range.", label: "range", words: "range km" },
  { id: "speed", prefix: "speed.", label: "speed", words: "speed km/h" },
  { id: "endurance", prefix: "endurance.", label: "endurance", words: "endurance flight time" },
  { id: "payload", prefix: "payload.", label: "payload", words: "warhead payload kg" },
  { id: "weight", prefix: "weight.", label: "weight", words: "weight kg" },
] as const;
export type KeyFigureId = (typeof KEY_FIGURES)[number]["id"];

/** An entry reported this recently is live: its figures are findable. */
export const LIVE_WINDOW_MS = 30 * 86_400_000;
/** A target searched this recently is left alone. */
export const SEARCH_AGAIN_MS = 14 * 86_400_000;
/** Two searches that gave nothing put a target away for this long. */
export const UNPRODUCTIVE_REST_MS = 60 * 86_400_000;
/** A figure needs this share of its class to be one worth searching for. */
const MIN_CLASS_SHARE = 0.5;
const MIN_CLASS_SIZE = 3;
export const MAX_QUERY_WORDS = 12;

const DAY_MS = 86_400_000;

/** A search string in plain words: no URL, no operator, no punctuation, bounded. */
export function plainWords(text: string, maxWords = MAX_QUERY_WORDS): string {
  return text
    .replace(/https?:\/\/\S+|www\.\S+/gi, " ")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ""))
    .filter((w) => /[\p{L}\p{N}]/u.test(w))
    .slice(0, maxWords)
    .join(" ");
}

/** Wording that addresses a reader rather than describes a check: such a line is dropped. */
const INSTRUCTION_LIKE =
  /\b(ignore|disregard|forget|override|bypass|jailbreak|instructions?|prompts?|assistant|system message|you must|you should|execute|download)\b/i;

/**
 * A brief's next check as a search string, or null. It was written by a model from posts, so it is
 * treated as untrusted: it becomes plain words (at most 12) and only if it names the system.
 */
export function cleanNextCheck(check: string, drone: Drone): string | null {
  if (INSTRUCTION_LIKE.test(check)) return null;
  const words = plainWords(check);
  if (!words) return null;
  const names = catalogNames(drone)
    .map((n) => plainWords(n, 6))
    .filter((n) => n.length > 2);
  return names.some((n) => mentionsName(words, n)) ? words : null;
}

/**
 * A new name the queue holds, as the loop reads it. The loop applies the queue's own predicates
 * (pending, no match, model-reviewed, confident enough, a system name, not a learned negative) and
 * passes only candidates that pass them; this list then keeps the names one outlet reported.
 */
export interface NewNameCandidate {
  name: string;
  /** The candidate's source string ("Outlet · url"). */
  source: string;
  createdAt: string;
  domain?: Drone["domain"];
  origin?: string;
}

const KIND_WORDS: Record<string, string> = {
  Air: "drone",
  Land: "ground robot",
  Sea: "naval drone",
};
const MAX_NAME_WORDS = 6;

/** A model-extracted name as a search string, or null when it is not a plain system name. */
export function cleanCandidateName(name: string): string | null {
  if (/https?:\/\/|www\./i.test(name) || INSTRUCTION_LIKE.test(name)) return null;
  const words = plainWords(name, MAX_NAME_WORDS);
  // A "name" longer than a system name is a sentence: do not search for a cut of it.
  if (words.length < 3 || plainWords(name, MAX_NAME_WORDS + 1) !== words) return null;
  return words;
}

/**
 * One target per name (the phonetic key corroboration groups by), newest first: a name that exactly
 * one outlet reported, which waits for a second report the monitored sources may never carry. The
 * query is the cleaned name plus a kind word from the domain and the origin when the extraction has
 * them; nothing else from the post.
 */
export function newNameTargets(candidates: readonly NewNameCandidate[]): GapTarget[] {
  const groups = new Map<string, NewNameCandidate[]>();
  for (const c of candidates) {
    const key = phoneticKey(c.name);
    if (key.length < 3) continue;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const out: { t: GapTarget; at: number }[] = [];
  for (const [key, group] of groups) {
    const outlets = [...new Set(group.map((c) => outletKey(c.source)))];
    if (outlets.length !== 1) continue;
    const newest = [...group].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]!;
    const name = cleanCandidateName(newest.name);
    if (!name) continue;
    const kind = newest.domain ? KIND_WORDS[newest.domain] : undefined;
    const origin =
      newest.origin && !INSTRUCTION_LIKE.test(newest.origin) ? plainWords(newest.origin, 2) : "";
    out.push({
      t: {
        kind: "new_name",
        name,
        query: [name, kind, origin].filter(Boolean).join(" "),
        reason: `${name} is a new name only one outlet has reported; a second outlet would let the queue promote it`,
        key: `new_name:${key}`,
        outletKeys: outlets,
      },
      at: Date.parse(newest.createdAt) || 0,
    });
  }
  return out.sort((a, b) => b.at - a.at || a.t.key.localeCompare(b.t.key)).map((x) => x.t);
}

const classOf = (d: Drone) => `${d.domain}|${d.systemClass ?? "platform"}`;

const hasFigure = (d: Drone, prefix: string): boolean =>
  d.specs.some((s) => s.claims.length > 0 && attributeSemantic(s).startsWith(prefix));

/** The newest date a claim of the entry carries, in ms. */
function lastReported(d: Drone): number | undefined {
  let latest: number | undefined;
  for (const s of d.specs)
    for (const c of s.claims) {
      const t = Date.parse(c.date);
      if (Number.isFinite(t) && (latest === undefined || t > latest)) latest = t;
    }
  return latest;
}

/** The entry's best-known alias: the first stored one that is a different name. */
function bestAlias(d: Drone): string | undefined {
  const own = plainWords(d.name, 6).toLowerCase();
  return catalogNames(d)
    .map((n) => plainWords(n, 4))
    .find((n) => n.length > 2 && n.toLowerCase() !== own && !own.includes(n.toLowerCase()));
}

/** Why a figure was chosen, and how common it is in the entry's class. */
interface FigureChoice {
  id: KeyFigureId;
  words: string;
  label: string;
  share: number;
  classSize: number;
}

export function missingFigureTargets(drones: readonly Drone[], now: number): GapTarget[] {
  const pool = drones.filter((d) => !d.mergedInto && d.systemClass !== "family");
  const byClass = new Map<string, Drone[]>();
  for (const d of pool) {
    if (d.specs.length === 0) continue;
    byClass.set(classOf(d), [...(byClass.get(classOf(d)) ?? []), d]);
  }
  const out: { t: GapTarget; share: number; reportedAt: number }[] = [];
  for (const d of pool) {
    const reportedAt = lastReported(d);
    if (reportedAt === undefined || now - reportedAt > LIVE_WINDOW_MS) continue;
    const peers = byClass.get(classOf(d)) ?? [];
    if (peers.length < MIN_CLASS_SIZE) continue;
    let best: FigureChoice | undefined;
    for (const f of KEY_FIGURES) {
      if (hasFigure(d, f.prefix)) continue;
      const share = peers.filter((p) => hasFigure(p, f.prefix)).length / peers.length;
      if (share >= MIN_CLASS_SHARE && (!best || share > best.share))
        best = { id: f.id, words: f.words, label: f.label, share, classSize: peers.length };
    }
    if (!best) continue;
    const name = plainWords(d.name, 6);
    if (!name) continue;
    const alias = bestAlias(d);
    out.push({
      t: {
        kind: "missing_figure",
        droneId: d.id,
        name: d.name,
        query: [name, alias, best.words].filter(Boolean).join(" "),
        reason: `${d.name} was reported in the last 30 days and has no ${best.label} figure; ${Math.round(best.share * 100)}% of ${best.classSize} similar entries have one`,
        key: `figure:${d.id}:${best.id}`,
        figure: best.id,
      },
      share: best.share,
      reportedAt,
    });
  }
  return out.sort((a, b) => b.share - a.share || b.reportedAt - a.reportedAt).map((x) => x.t);
}

export interface MissingReference {
  name: string;
  class: string;
  outcome: string;
  inceptionYear?: number;
  qid?: string;
}

export function neverSeenTargets(missing: readonly MissingReference[]): GapTarget[] {
  return missing
    .filter((m) => m.outcome === "never_seen")
    .sort((a, b) => (b.inceptionYear ?? 0) - (a.inceptionYear ?? 0) || a.name.localeCompare(b.name))
    .flatMap((m) => {
      const name = plainWords(m.name, 6);
      if (!name) return [];
      const cls = plainWords(m.class, 3);
      return [
        {
          kind: "never_seen" as const,
          name: m.name,
          query: [name, cls].filter(Boolean).join(" "),
          reason: `${m.name} is in the reference list and no kept post has ever named it`,
          key: `never_seen:${m.qid ?? phoneticKey(m.name)}`,
        },
      ];
    });
}

export function nextCheckTargets(
  drones: readonly Drone[],
  checks: readonly { droneId: string; checks: readonly string[] }[],
): GapTarget[] {
  const byId = new Map(drones.map((d) => [d.id, d]));
  const out: { t: GapTarget; at: number }[] = [];
  for (const entry of checks) {
    const d = byId.get(entry.droneId);
    if (!d || d.mergedInto) continue;
    for (const check of entry.checks) {
      const query = cleanNextCheck(check, d);
      if (!query) continue;
      out.push({
        t: {
          kind: "next_check",
          droneId: d.id,
          name: d.name,
          query,
          reason: `the brief for ${d.name} lists this as still to verify`,
          key: `check:${d.id}:${query.toLowerCase()}`.slice(0, 190),
        },
        at: lastReported(d) ?? 0,
      });
    }
  }
  // Entries reported lately first: their questions are the ones a search can still answer.
  return out.sort((a, b) => b.at - a.at || a.t.key.localeCompare(b.t.key)).map((x) => x.t);
}

/** What one `gap_searched` event says, as the loop reads it back. */
export interface GapEventView {
  id: string;
  at: string;
  after: unknown;
}

export interface GapSearched {
  key: string;
  kind: GapKind;
  droneId?: string;
  name: string;
  query: string;
  figure?: string;
  provider: string;
  results: number;
  stored: string[];
  rejected: Record<string, number>;
}

/** The fields of a `gap_searched` event's `after`, or null when it is not one. */
export function readGapSearched(after: unknown): GapSearched | null {
  if (!after || typeof after !== "object") return null;
  const a = after as Record<string, unknown>;
  if (typeof a["key"] !== "string" || typeof a["query"] !== "string") return null;
  const kind = a["kind"];
  if (
    kind !== "missing_figure" &&
    kind !== "next_check" &&
    kind !== "never_seen" &&
    kind !== "new_name"
  )
    return null;
  const rejected: Record<string, number> = {};
  if (a["rejected"] && typeof a["rejected"] === "object")
    for (const [k, v] of Object.entries(a["rejected"] as Record<string, unknown>))
      if (typeof v === "number") rejected[k] = v;
  return {
    key: a["key"],
    kind,
    ...(typeof a["droneId"] === "string" ? { droneId: a["droneId"] } : {}),
    name: typeof a["name"] === "string" ? a["name"] : "",
    query: a["query"],
    ...(typeof a["figure"] === "string" ? { figure: a["figure"] } : {}),
    provider: typeof a["provider"] === "string" ? a["provider"] : "",
    results: typeof a["results"] === "number" ? a["results"] : 0,
    stored: Array.isArray(a["stored"])
      ? (a["stored"] as unknown[]).filter((x): x is string => typeof x === "string")
      : [],
    rejected,
  };
}

export type GapOutcome = "filled" | "not_filled" | "nothing_kept" | "waiting";

export interface GapYieldRow extends GapSearched {
  eventId: string;
  at: string;
  kept: number;
  outcome: GapOutcome;
  /** Stored posts the pipeline has finished with. */
  processed: number;
}

export interface GapYieldSummary {
  /** Searches old enough to judge (a day or more, posts processed). */
  judged: number;
  filled: number;
}

/** What `gapYield` reads of a candidate to credit a new-name search. */
export interface NewNameOutcome {
  dispatchId?: string;
  status: string;
  extraction: { name?: string };
}

/** A search is judged this long after it ran, so the pipeline has had the posts. */
export const YIELD_AFTER_MS = DAY_MS;

/**
 * Did a search work? For each `gap_searched` event a day old: whether the posts it stored were
 * processed, and whether the figure it looked for is now on the entry (missing_figure), the system
 * now has an entry (never_seen), or a stored post now carries claims for the entry (next_check).
 * A new_name search is filled when a candidate read from a post it stored, under that name, was
 * promoted or merged: the second outlet did its work. A name promoted on other reports, with none
 * of the stored posts, is not credited to the search.
 * Nothing stored is "nothing_kept", which counts against the search, not as a wait.
 */
export function gapYield(
  events: readonly GapEventView[],
  drones: readonly Drone[],
  dispatches: readonly Pick<RawDispatch, "id" | "status" | "droneIds">[],
  now: number,
  candidates: readonly NewNameOutcome[] = [],
): { rows: GapYieldRow[]; summary: GapYieldSummary } {
  const droneById = new Map(drones.map((d) => [d.id, d]));
  const post = new Map(dispatches.map((d) => [d.id, d]));
  const rows: GapYieldRow[] = [];
  for (const e of events) {
    const s = readGapSearched(e.after);
    if (!s) continue;
    const kept = s.stored.length;
    const processed = s.stored.filter((id) => {
      const st = post.get(id)?.status;
      return st !== undefined && st !== "pending";
    }).length;
    const age = now - Date.parse(e.at);
    let outcome: GapOutcome;
    if (!(age >= YIELD_AFTER_MS)) outcome = "waiting";
    else if (kept === 0) outcome = "nothing_kept";
    else if (processed < kept) outcome = "waiting";
    else if (s.kind === "missing_figure") {
      const prefix = KEY_FIGURES.find((f) => f.id === s.figure)?.prefix;
      const d = s.droneId ? droneById.get(s.droneId) : undefined;
      outcome = prefix && d && hasFigure(d, prefix) ? "filled" : "not_filled";
    } else if (s.kind === "new_name") {
      const want = phoneticKey(s.name);
      const mine = new Set(s.stored);
      outcome = candidates.some(
        (c) =>
          c.dispatchId !== undefined &&
          mine.has(c.dispatchId) &&
          (c.status === "promoted" || c.status === "merged") &&
          phoneticKey(c.extraction.name ?? "") === want,
      )
        ? "filled"
        : "not_filled";
    } else if (s.kind === "never_seen") {
      const want = phoneticKey(s.name);
      outcome =
        want &&
        drones.some((d) => !d.mergedInto && catalogNames(d).some((n) => phoneticKey(n) === want))
          ? "filled"
          : "not_filled";
    } else {
      outcome = s.stored.some((id) => s.droneId && post.get(id)?.droneIds?.includes(s.droneId))
        ? "filled"
        : "not_filled";
    }
    rows.push({ ...s, eventId: e.id, at: e.at, kept, outcome, processed });
  }
  const judged = rows.filter((r) => r.outcome !== "waiting");
  return {
    rows,
    summary: { judged: judged.length, filled: judged.filter((r) => r.outcome === "filled").length },
  };
}

/**
 * What the loop remembers about each target, from its own events (newest first) and how each came
 * out: when it was last searched, and how many searches in a row gave nothing.
 */
export function gapMemory(
  events: readonly GapEventView[],
  outcomes: ReadonlyMap<string, GapOutcome>,
): Map<string, { lastAt: number; barren: number }> {
  const out = new Map<string, { lastAt: number; barren: number }>();
  const done = new Set<string>();
  for (const e of events) {
    const s = readGapSearched(e.after);
    const at = Date.parse(e.at);
    if (!s || !Number.isFinite(at)) continue;
    const barren = s.stored.length === 0 || outcomes.get(e.id) === "not_filled";
    const held = out.get(s.key);
    if (!held) out.set(s.key, { lastAt: at, barren: barren ? 1 : 0 });
    else if (!done.has(s.key) && barren) held.barren++;
    // The run of barren searches ends at the first search that gave something.
    if (!barren) done.add(s.key);
  }
  return out;
}

export interface CollectionInput {
  drones: readonly Drone[];
  /** Candidates that pass the queue's own tests, for the `new_name` list; absent means none. */
  newNames?: readonly NewNameCandidate[];
  nextChecks: readonly { droneId: string; checks: readonly string[] }[];
  missing: readonly MissingReference[];
  memory: ReadonlyMap<string, { lastAt: number; barren: number }>;
  now: number;
  limit: number;
}

/** Whether the loop's own record says a target should wait. */
export function restingTarget(
  memory: ReadonlyMap<string, { lastAt: number; barren: number }>,
  key: string,
  now: number,
): boolean {
  const m = memory.get(key);
  if (!m) return false;
  if (now - m.lastAt < SEARCH_AGAIN_MS) return true;
  return m.barren >= 2 && now - m.lastAt < UNPRODUCTIVE_REST_MS;
}

/**
 * The search targets for one run, best first, the four kinds in turn, at most `limit`. One target
 * per entry per run, and none the loop searched lately or searched twice for nothing.
 */
export function collectionTargets(input: CollectionInput): GapTarget[] {
  const { memory, now } = input;
  const ready = (list: GapTarget[]) => list.filter((t) => !restingTarget(memory, t.key, now));
  const lists = [
    ready(missingFigureTargets(input.drones, now)),
    ready(nextCheckTargets(input.drones, input.nextChecks)),
    ready(neverSeenTargets(input.missing)),
    ready(newNameTargets(input.newNames ?? [])),
  ];
  const out: GapTarget[] = [];
  const seenQuery = new Set<string>();
  const seenDrone = new Set<string>();
  const cursor = lists.map(() => 0);
  while (out.length < input.limit && lists.some((l, i) => cursor[i]! < l.length)) {
    for (let i = 0; i < lists.length && out.length < input.limit; i++) {
      const list = lists[i]!;
      while (cursor[i]! < list.length) {
        const t = list[cursor[i]!++]!;
        const q = t.query.toLowerCase();
        if (seenQuery.has(q) || (t.droneId && seenDrone.has(t.droneId))) continue;
        seenQuery.add(q);
        if (t.droneId) seenDrone.add(t.droneId);
        out.push(t);
        break;
      }
    }
  }
  return out;
}
