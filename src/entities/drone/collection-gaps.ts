import { gapCollected } from "@/entities/dispatch/gap-collected";
import type { RawDispatch } from "@/entities/dispatch/types";
import { outletKey } from "@/entities/source/outlet-record";
import { aliasNameIndex, aliasStandings, isSetAside } from "./alias-standing";
import { catalogNames } from "./catalog-names";
import { claimGrade, isSearchOnly } from "./claim-review";
import { headlineMeasures, HEADLINE_MEASURES, inCatalogueScope } from "./headline-count";
import { HEADLINE_ORDER_BY_KIND, headlineKind } from "./headline-figure";
import { canonicalId, retiredInForce } from "./identity-group";
import { mentionsName, phoneticKey } from "./name-key";
import { scopeAutoInForce } from "./scope-class";
import { attributeSemantic } from "./spec-engine";
import type { Drone, DroneScope, SpecClaim } from "./types";
import { claimReason } from "./unconfirmed-reason";

/**
 * What the system knows it is missing, as things to search the web for. Pure: the loop
 * (shared/infra/sources/gap-collection.server.ts) supplies the catalogue, the briefs' next checks,
 * the recall report's missing systems and its own ledger events, and does every fetch and write.
 *
 * Seven kinds. Four are about what the catalogue lacks: a figure for an entry in the news that has
 * no confirmed one, a brief's own next check, a reference system no kept post ever named, and a propulsion
 * that is still "Unknown". Three are about what a loop waits for: a second outlet for a new name
 * only one outlet has reported (the queue), a second independent source for an alias one source
 * ties to an entry (the alias loop), and a second for a scope one source gives an entry (the
 * scope loop). Half of a run's slots go to missing figures while there are any; every other kind
 * with something to search keeps one, and the rest go to the kinds whose searches have filled their
 * gaps (`kindRates`).
 */

export const GAP_KINDS = [
  "missing_figure",
  "next_check",
  "never_seen",
  "new_name",
  "alias_second_source",
  "scope_second_source",
  "missing_propulsion",
] as const;
export type GapKind = (typeof GAP_KINDS)[number];

/**
 * The kinds that look for a witness an identity gate counts. A page from an outlet known only
 * through such searches is never that witness (verification-sources.ts), so the loop fetches
 * results from established outlets first for these.
 */
export const WITNESS_KINDS: ReadonlySet<GapKind> = new Set<GapKind>([
  "alias_second_source",
  "scope_second_source",
]);

export interface GapTarget {
  kind: GapKind;
  /** The catalogue entry the search is for; absent for a system the catalogue lacks. */
  droneId?: string;
  name: string;
  /** Plain words only, with a maker's address before them on a `site` search: all that leaves the server. */
  query: string;
  reason: string;
  /** What the loop remembers a search under (the ledger event's target id). */
  key: string;
  /** The key figure sought, for `missing_figure`. */
  figure?: string;
  /** The other name a page must carry, for `alias_second_source`: the alias itself. */
  alias?: string;
  /**
   * The outlet keys that already reported what is sought (the new name, the alias, the scope). A
   * result from one of them proves nothing, so the loop skips it.
   */
  outletKeys?: string[];
  /** The entry has its Wikipedia article already: another copy of it says nothing new. */
  skipWikipedia?: boolean;
  /**
   * Its place among the missing figures the search may take now, with the radar's week and without it.
   * Absent for one that rests, and when no week was given.
   */
  place?: { with: number; without: number };
  /** The separate outlets that named it in the radar's week, when its place is earlier for them. */
  attention?: number;
  /** The maker's own site the search is kept to, and the Wikidata item it came from (maker-site.ts). */
  site?: string;
  siteItem?: string;
}

/** The figures a reader looks for first, as the attribute families they are filed under. */
export const KEY_FIGURES = [
  { id: "range", prefix: "range.", label: "range", words: "range km" },
  { id: "speed", prefix: "speed.", label: "speed", words: "speed km/h" },
  { id: "endurance", prefix: "endurance.", label: "endurance", words: "endurance flight time" },
  { id: "payload", prefix: "payload.", label: "payload", words: "warhead payload kg" },
  { id: "weight", prefix: "weight.", label: "weight", words: "weight kg" },
  { id: "altitude", prefix: "altitude.", label: "ceiling", words: "ceiling altitude m" },
  { id: "dimension", prefix: "dimension.", label: "size", words: "wingspan length m" },
] as const;
export type KeyFigureId = (typeof KEY_FIGURES)[number]["id"];

/** An entry reported this recently is live: its figures are findable. */
export const LIVE_WINDOW_MS = 30 * 86_400_000;
/** A system named in a post this recently is one whose figures are worth a search. */
export const REPORTED_WINDOW_MS = 60 * 86_400_000;
/** A target searched this recently is left alone. */
export const SEARCH_AGAIN_MS = 14 * 86_400_000;
/** Two searches that gave nothing put a target away for this long. */
export const UNPRODUCTIVE_REST_MS = 60 * 86_400_000;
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
    .find((n) => {
      const other = n.toLowerCase();
      return n.length > 2 && !own.includes(other) && !other.includes(own);
    });
}

/** The posts that name an entry lately, as `missingFigureTargets` ranks them. */
export interface EntryReports {
  outlets: number;
  posts: number;
}

/**
 * How many posts and outlets named each entry in the last REPORTED_WINDOW_MS. Posts our own searches
 * stored are left out, or a search would keep its own target alive.
 */
export function recentReports(
  drones: readonly Drone[],
  posts: readonly Pick<
    RawDispatch,
    "droneIds" | "sourceName" | "createdAt" | "publishedAt" | "collectedBy"
  >[],
  now: number,
): Map<string, EntryReports> {
  const byId = new Map(drones.map((d) => [d.id, d]));
  const outlets = new Map<string, Set<string>>();
  const count = new Map<string, number>();
  for (const p of posts) {
    if (gapCollected(p) || !p.droneIds?.length) continue;
    if (!(now - Date.parse(p.publishedAt ?? p.createdAt) <= REPORTED_WINDOW_MS)) continue;
    for (const id of new Set(p.droneIds.map((d) => canonicalId(d, byId)))) {
      count.set(id, (count.get(id) ?? 0) + 1);
      outlets.set(id, (outlets.get(id) ?? new Set()).add(outletKey(p.sourceName)));
    }
  }
  return new Map([...count].map(([id, n]) => [id, { posts: n, outlets: outlets.get(id)!.size }]));
}

/** The figure a semantic belongs to, among the ones that say what a system can do. */
const keyFigureOf = (semantic: string) =>
  HEADLINE_MEASURES.has(semantic)
    ? KEY_FIGURES.find((f) => semantic.startsWith(f.prefix))
    : undefined;

/** What a claim is waiting for that a search is not needed for: the second reader or its vote. */
const waitsForReader = (c: SpecClaim) => {
  // No reader's vote confirms a figure from a page only our own search knows.
  if (isSearchOnly(c)) return false;
  // One held where the vote is closed (`vote_closed`) is searched for: only a new report can confirm it.
  const w = claimReason(c)?.waitsFor;
  return w === "reader" || w === "reader_vote";
};

/**
 * The figure to search for: the first in the order for what the entry is. One the second reader may
 * still settle is passed by, and so is one two searches in a row did not find.
 */
function figureToSeek(d: Drone, barren: (figure: KeyFigureId) => boolean) {
  const seen = new Set<KeyFigureId>();
  for (const semantic of HEADLINE_ORDER_BY_KIND[headlineKind(d)]) {
    const f = keyFigureOf(semantic);
    if (!f || seen.has(f.id)) continue;
    seen.add(f.id);
    const waiting = d.specs.some(
      (s) => keyFigureOf(attributeSemantic(s))?.id === f.id && s.claims.some(waitsForReader),
    );
    if (!waiting && !barren(f.id)) return f;
  }
  return undefined;
}

/**
 * Systems in the news without a confirmed headline figure (the count on the Engine health page).
 * Those known to be unmanned or counter-drone come first: an unclassed entry is often an aircraft, a
 * company or a word. Then the ones not searched for yet, or longest ago, or the first few would take
 * every slot; among them the most reported.
 *
 * `attention` is how many separate outlets named each entry in the radar's newest week. It orders
 * only targets that are alike in both: the same class, and never searched for or last searched for on
 * the same day. Without it the order is what it was. A target says its place both ways (`place`), and
 * `attention` only where the first is earlier: one can pass another and still stand later than before,
 * because more have passed it. The Radar page and the ledger row of a search both read this.
 */
export function missingFigureTargets(
  view: readonly Drone[],
  reports: ReadonlyMap<string, EntryReports>,
  memory: ReadonlyMap<string, { lastAt: number; barren: number }>,
  now: number,
  attention?: ReadonlyMap<string, number>,
): GapTarget[] {
  const out: {
    t: GapTarget;
    scoped: boolean;
    seen: EntryReports;
    searchedAt: number;
    named: number;
  }[] = [];
  const searchedAt = new Map<string, number>();
  for (const [key, m] of memory) {
    const id = /^figure:(.+):[^:]+$/.exec(key)?.[1];
    if (id) searchedAt.set(id, Math.max(searchedAt.get(id) ?? 0, m.lastAt));
  }
  for (const d of view) {
    if (!inCatalogueScope(d) || d.systemClass === "family" || retiredInForce(d)) continue;
    const seen = reports.get(d.id);
    if (!seen || headlineMeasures(d).confirmed.size > 0) continue;
    const key = (figure: KeyFigureId) => `figure:${d.id}:${figure}`;
    const figure = figureToSeek(d, (f) => {
      const m = memory.get(key(f));
      return !!m && m.barren >= 2 && now - m.lastAt < UNPRODUCTIVE_REST_MS;
    });
    const name = plainWords(d.name, 6);
    if (!figure || !name) continue;
    // Never the value we hold: that finds the pages that repeat it.
    const maker = d.manufacturer ? plainWords(d.manufacturer, 3) : "";
    const known = maker && !mentionsName(name, maker) && !/^unknown/i.test(maker) ? maker : "";
    out.push({
      t: {
        kind: "missing_figure",
        droneId: d.id,
        name: d.name,
        // The maker tells a common name apart; without one a second name does.
        query: [name, known || bestAlias(d), figure.words].filter(Boolean).join(" "),
        reason: `${d.name} was named in ${seen.posts} post(s) by ${seen.outlets} outlet(s) in the last 60 days and has no confirmed key figure; looking for its ${figure.label}`,
        key: key(figure.id),
        figure: figure.id,
        ...(d.reference ? { skipWikipedia: true } : {}),
      },
      scoped: d.scope === "unmanned" || d.scope === "counter_uas",
      seen,
      searchedAt: searchedAt.get(d.id) ?? 0,
      named: attention?.get(d.id) ?? 0,
    });
  }
  type Row = (typeof out)[number];
  const day = (x: Row) => Math.floor(x.searchedAt / DAY_MS);
  const classes = (a: Row, b: Row) => Number(b.scoped) - Number(a.scoped) || day(a) - day(b);
  const usual = (a: Row, b: Row) =>
    a.searchedAt - b.searchedAt ||
    b.seen.outlets - a.seen.outlets ||
    b.seen.posts - a.seen.posts ||
    a.t.key.localeCompare(b.t.key);
  out.sort((a, b) => classes(a, b) || usual(a, b));
  if (!attention) return out.map((x) => x.t);
  const places = () => {
    const open = out.filter((x) => !restingTarget(memory, x.t.key, now));
    return new Map(open.map((x, i) => [x, i + 1]));
  };
  const before = places();
  out.sort((a, b) => classes(a, b) || b.named - a.named || usual(a, b));
  const after = places();
  return out.map((x) => {
    const place = { with: after.get(x) ?? 0, without: before.get(x) ?? 0 };
    if (!place.with) return x.t;
    return { ...x.t, place, ...(place.with < place.without ? { attention: x.named } : {}) };
  });
}

/** How an entry says nobody has reported its propulsion: promotion writes "Unknown". */
const PROPULSION_UNKNOWN = /^(unknown|n\/a|\?+)$/i;

/**
 * A live entry whose propulsion nobody has reported. Entries outside the catalogue's subject
 * (scope `other`) are left: what drives a surface-to-air missile is not what the catalogue is for.
 */
export function missingPropulsionTargets(drones: readonly Drone[], now: number): GapTarget[] {
  const out: { t: GapTarget; reportedAt: number }[] = [];
  for (const d of drones) {
    if (d.mergedInto || d.systemClass === "family" || d.scope === "other") continue;
    if (!PROPULSION_UNKNOWN.test((d.propulsion ?? "").trim())) continue;
    const reportedAt = lastReported(d);
    if (reportedAt === undefined || now - reportedAt > LIVE_WINDOW_MS) continue;
    const name = plainWords(d.name, 6);
    if (!name) continue;
    out.push({
      t: {
        kind: "missing_propulsion",
        droneId: d.id,
        name: d.name,
        query: [name, bestAlias(d), "engine propulsion"].filter(Boolean).join(" "),
        reason: `${d.name} was reported in the last 30 days and its propulsion is unknown`,
        key: `propulsion:${d.id}`,
      },
      reportedAt,
    });
  }
  return out.sort((a, b) => b.reportedAt - a.reportedAt).map((x) => x.t);
}

/**
 * An alias one independent source ties to an entry: the alias loop waits for a second
 * (alias-standing.ts `awaiting_second_source`, with the count its last look found). `view` is the
 * catalogue as readers see it. The alias was read by a model from a post, so it is cleaned as a
 * new name is, and the query is the entry's name and the alias in plain words, nothing else.
 */
export function aliasSecondSourceTargets(view: readonly Drone[], now: number): GapTarget[] {
  const index = aliasNameIndex(view);
  const out: { t: GapTarget; at: number }[] = [];
  for (const d of view) {
    const name = plainWords(d.name, 6);
    if (!name) continue;
    const standings = aliasStandings(d, index, { now });
    for (const c of d.aliasClaims ?? []) {
      if (standings.get(c.id)?.standing !== "awaiting_second_source" || isSetAside(c)) continue;
      if (c.autoSupport?.equivalenceSources !== 1 || c.autoSupport.rivalSources > 0) continue;
      const alias = cleanCandidateName(c.alias);
      if (!alias || mentionsName(name, alias)) continue;
      // A name the system review proposed carries "AI review · provider · outlet": the outlet is last.
      const said = /^AI review\b/i.test(c.source ?? "")
        ? (c.source!.split(" · ").pop() ?? "")
        : (c.source ?? "");
      const outlet = said ? outletKey(said) : "";
      out.push({
        t: {
          kind: "alias_second_source",
          droneId: d.id,
          name: d.name,
          alias,
          query: `${name} ${alias}`,
          reason: `one independent source ties the name ${alias} to ${d.name}; a second would approve it as an alias`,
          key: `alias:${d.id}:${c.id}`.slice(0, 190),
          ...(outlet ? { outletKeys: [outlet] } : {}),
        },
        at: Date.parse(c.firstSeen) || 0,
      });
    }
  }
  return out.sort((a, b) => b.at - a.at || a.t.key.localeCompare(b.t.key)).map((x) => x.t);
}

const SCOPE_WORDS: Record<DroneScope, string> = {
  unmanned: "drone",
  counter_uas: "counter drone system",
  other: "",
};

/** The scope one source gives an entry and no source contradicts, from the scope loop's last look. */
export function scopeAwaited(d: Drone): DroneScope | undefined {
  const seen = d.scopeSeen;
  if (!seen || d.scope || d.scopeReview || d.mergedInto || retiredInForce(d)) return undefined;
  const { unmanned, counter_uas, other } = seen.sources;
  if (other === 0 && seen.inScope === 1)
    return unmanned === 1 ? "unmanned" : counter_uas === 1 ? "counter_uas" : undefined;
  if (seen.inScope === 0 && other === 1) return "other";
  return undefined;
}

/**
 * An entry the scope loop looked at and could not settle because one source describes it and a
 * scope needs two (scope-class.ts). The query is the entry's name with a word for what the one
 * source called it; whether a page binds a descriptor to the name is the gate's to decide.
 */
export function scopeSecondSourceTargets(drones: readonly Drone[]): GapTarget[] {
  const out: { t: GapTarget; at: number }[] = [];
  for (const d of drones) {
    const scope = scopeAwaited(d);
    if (!scope) continue;
    const name = plainWords(d.name, 6);
    if (!name) continue;
    const word = scope === "unmanned" ? (KIND_WORDS[d.domain] ?? "drone") : SCOPE_WORDS[scope];
    out.push({
      t: {
        kind: "scope_second_source",
        droneId: d.id,
        name: d.name,
        query: [name, bestAlias(d), word].filter(Boolean).join(" "),
        reason: `one independent source says what ${d.name} is (${scope.replace("_", "-")}); a second would set its scope`,
        key: `scope:${d.id}`,
        ...(d.scopeSeen?.outlets.length ? { outletKeys: [...d.scopeSeen.outlets] } : {}),
      },
      at: lastReported(d) ?? 0,
    });
  }
  return out.sort((a, b) => b.at - a.at || a.t.key.localeCompare(b.t.key)).map((x) => x.t);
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
  /** The search was taken back. */
  undone?: boolean;
}

export interface GapSearched {
  key: string;
  kind: GapKind;
  droneId?: string;
  name: string;
  query: string;
  figure?: string;
  alias?: string;
  /** The maker's own site the search was kept to. */
  site?: string;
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
  const kind = GAP_KINDS.find((k) => k === a["kind"]);
  if (!kind) return null;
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
    ...(typeof a["alias"] === "string" ? { alias: a["alias"] } : {}),
    ...(typeof a["site"] === "string" ? { site: a["site"] } : {}),
    provider: typeof a["provider"] === "string" ? a["provider"] : "",
    results: typeof a["results"] === "number" ? a["results"] : 0,
    stored: Array.isArray(a["stored"])
      ? (a["stored"] as unknown[]).filter((x): x is string => typeof x === "string")
      : [],
    rejected,
  };
}

export type GapOutcome = "filled" | "not_filled" | "nothing_kept" | "waiting" | "taken_back";

export interface GapYieldRow extends GapSearched {
  eventId: string;
  at: string;
  kept: number;
  outcome: GapOutcome;
  /** Stored posts the pipeline has finished with. */
  processed: number;
  /** For a missing figure: whether the figure it gave is confirmed now. */
  confirmed?: boolean;
}

export interface GapYieldSummary {
  /** Searches old enough to judge (a day or more, posts processed). */
  judged: number;
  filled: number;
  /** The searches for a figure, whatever their age: systems searched for, and what they gained. */
  figures: {
    searched: number;
    pages: number;
    gained: number;
    confirmed: number;
    takenBack: number;
    /** Of them, the searches kept to a maker's own site. */
    onMakerSites: { searched: number; gained: number };
  };
}

/** What `gapYield` reads of a candidate to credit a new-name search. */
export interface NewNameOutcome {
  dispatchId?: string;
  status: string;
  extraction: { name?: string };
}

/** A search is judged this long after it ran, so the pipeline has had the posts. */
export const YIELD_AFTER_MS = DAY_MS;

/** The entry a stored document is read as: itself, or the keeper at the end of its merges. */
function keeperOf(d: Drone, byId: ReadonlyMap<string, Drone>): string {
  let at = d;
  for (let i = 0; i < 8 && at.mergedInto; i++) {
    const next = byId.get(at.mergedInto);
    if (!next) return at.mergedInto;
    at = next;
  }
  return at.id;
}

/** Every key figure read from a page a search stored, with the entry it is read on. */
function searchedFigures(drones: readonly Drone[], byId: ReadonlyMap<string, Drone>) {
  return drones.flatMap((d) =>
    d.specs.flatMap((spec) => {
      const figure = keyFigureOf(attributeSemantic(spec))?.id;
      return figure
        ? spec.claims.flatMap((claim) =>
            claim.sourceId ? [{ claim, figure, droneId: keeperOf(d, byId) }] : [],
          )
        : [];
    }),
  );
}

/**
 * The figures a search looked for that its own pages gave its entry. A search on the maker's own site
 * asks with the name alone, so any key figure is what it looked for.
 */
const givenFigures = (s: GapSearched, figures: ReturnType<typeof searchedFigures>) =>
  figures
    .filter(
      (f) =>
        f.droneId === s.droneId &&
        (!!s.site || f.figure === s.figure) &&
        s.stored.includes(f.claim.sourceId!),
    )
    .map((f) => f.claim);

/** Searches the brake looks back over, how many it needs, and the share taken back that stops it. */
export const BRAKE_WINDOW = 40;
export const BRAKE_MIN = 20;
export const BRAKE_SHARE = 0.1;

/**
 * Why no more figures are searched for: of the last 40 searches that gave one, more than a tenth were
 * taken back, or had their figure rejected by an analyst. Under 20 it is too few to tell. Only the last
 * 30 days count, so a stopped kind, which makes no new record, starts again when they have passed.
 */
export function figureBrake(rows: readonly GapYieldRow[], now: number): string | undefined {
  const decided = rows
    .filter(
      (r) =>
        r.kind === "missing_figure" &&
        (r.outcome === "filled" || r.outcome === "taken_back") &&
        now - Date.parse(r.at) <= YIELD_WINDOW_MS,
    )
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, BRAKE_WINDOW);
  const wrong = decided.filter((r) => r.outcome === "taken_back").length;
  return decided.length >= BRAKE_MIN && wrong / decided.length > BRAKE_SHARE
    ? `${wrong} of the last ${decided.length} searches that gave a figure or were taken back were wrong`
    : undefined;
}

/**
 * Did a search work? For each `gap_searched` event a day old: whether the posts it stored were
 * processed, and whether a post it stored gave the entry the figure it looked for (missing_figure;
 * one an analyst or the checks rejected is not given), the system
 * now has an entry (never_seen), or a stored post now carries claims for the entry (next_check).
 * A new_name search is filled when a candidate read from a post it stored, under that name, was
 * promoted or merged: the second outlet did its work. A name promoted on other reports, with none
 * of the stored posts, is not credited to the search. An alias search is filled when the alias
 * loop has approved the alias on the entry, a scope search when the scope loop has set a scope
 * that stands (an analyst's decision is not the search's doing), and a propulsion search when the
 * entry's propulsion is known and a post the search stored was filed under it.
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
  const figureClaims = searchedFigures(drones, droneById);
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
    let confirmed: boolean | undefined;
    if (e.undone) outcome = "taken_back";
    else if (!(age >= YIELD_AFTER_MS)) outcome = "waiting";
    else if (kept === 0) outcome = "nothing_kept";
    else if (processed < kept) outcome = "waiting";
    else if (s.kind === "missing_figure") {
      const given = givenFigures(s, figureClaims);
      const standing = given.filter(
        (c) => c.review?.verdict !== "rejected" && c.verification?.state !== "rejected",
      );
      outcome = standing.length
        ? "filled"
        : given.some((c) => c.review?.verdict === "rejected")
          ? "taken_back"
          : "not_filled";
      confirmed = standing.some((c) => claimGrade(c) === "confirmed");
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
    } else if (s.kind === "alias_second_source") {
      // Filled is the alias loop's own approval: an analyst's is not the search's doing.
      const claimId = s.droneId ? s.key.slice(`alias:${s.droneId}:`.length) : "";
      outcome = drones.some(
        (d) =>
          keeperOf(d, droneById) === s.droneId &&
          (d.aliasClaims ?? []).some(
            (c) =>
              c.id === claimId &&
              c.status === "verified" &&
              !!c.auto &&
              !c.auto.revokedAt &&
              !c.review,
          ),
      )
        ? "filled"
        : "not_filled";
    } else if (s.kind === "scope_second_source") {
      // Filled is a scope the scope loop set and that stands: an analyst's is not the search's doing,
      // nor is one two readers gave from the reports already filed.
      const d = s.droneId ? droneById.get(s.droneId) : undefined;
      outcome = d && scopeAutoInForce(d) && !d.scopeAuto?.basis ? "filled" : "not_filled";
    } else if (s.kind === "missing_propulsion") {
      const d = s.droneId ? droneById.get(s.droneId) : undefined;
      outcome =
        d &&
        !PROPULSION_UNKNOWN.test((d.propulsion ?? "").trim()) &&
        s.stored.some((id) => post.get(id)?.droneIds?.includes(d.id))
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
    rows.push({
      ...s,
      eventId: e.id,
      at: e.at,
      kept,
      outcome,
      processed,
      ...(confirmed === undefined ? {} : { confirmed }),
    });
  }
  const judged = rows.filter((r) => r.outcome !== "waiting");
  const figures = rows.filter((r) => r.kind === "missing_figure");
  const systems = (of: readonly GapYieldRow[]) => new Set(of.map((r) => r.droneId)).size;
  return {
    rows,
    summary: {
      judged: judged.length,
      filled: judged.filter((r) => r.outcome === "filled").length,
      figures: {
        searched: systems(figures),
        pages: figures.reduce((n, r) => n + r.kept, 0),
        gained: systems(figures.filter((r) => r.outcome === "filled")),
        confirmed: systems(figures.filter((r) => r.confirmed)),
        takenBack: figures.filter((r) => r.outcome === "taken_back").length,
        onMakerSites: {
          searched: systems(figures.filter((r) => r.site)),
          gained: systems(figures.filter((r) => r.site && r.outcome === "filled")),
        },
      },
    },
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
    const outcome = outcomes.get(e.id);
    const undone = outcome === "taken_back";
    const barren = undone || s.stored.length === 0 || outcome === "not_filled";
    const held = out.get(s.key);
    // One that was taken back rests as long as two that found nothing.
    if (!held) out.set(s.key, { lastAt: at, barren: undone ? 2 : barren ? 1 : 0 });
    else if (!done.has(s.key) && barren) held.barren++;
    // The run of barren searches ends at the first search that gave something.
    if (!barren) done.add(s.key);
  }
  return out;
}

/** Searches judged and gaps filled, per kind, over the window the loop allots slots on. */
export type KindYield = Partial<Record<GapKind, { judged: number; filled: number }>>;

export const YIELD_WINDOW_MS = 30 * DAY_MS;
/** How many judged searches the average stands in for: a kind with few of its own leans on it. */
const YIELD_PRIOR = 5;

/** What each kind's searches of the last 30 days came to. */
export function kindYield(rows: readonly GapYieldRow[], now: number): KindYield {
  const out: KindYield = {};
  for (const r of rows) {
    if (r.outcome === "waiting" || !(now - Date.parse(r.at) <= YIELD_WINDOW_MS)) continue;
    const k = (out[r.kind] ??= { judged: 0, filled: 0 });
    k.judged++;
    if (r.outcome === "filled") k.filled++;
  }
  return out;
}

/**
 * The share of a kind's searches that filled their gap, smoothed towards the average of all
 * kinds, so a kind nobody has judged yet starts at the average and one bad week does not
 * silence a kind. Never zero: a kind always keeps a claim on a slot.
 */
export function kindRates(y: KindYield = {}): Record<GapKind, number> {
  const all = Object.values(y);
  const judged = all.reduce((n, k) => n + k.judged, 0);
  const filled = all.reduce((n, k) => n + k.filled, 0);
  const average = judged ? filled / judged : 0.5;
  return Object.fromEntries(
    GAP_KINDS.map((kind) => {
      const k = y[kind] ?? { judged: 0, filled: 0 };
      return [kind, Math.max(0.01, (k.filled + YIELD_PRIOR * average) / (k.judged + YIELD_PRIOR))];
    }),
  ) as Record<GapKind, number>;
}

export interface CollectionInput {
  drones: readonly Drone[];
  /** Who was in the news (`recentReports`); absent means no missing-figure targets. */
  reports?: ReadonlyMap<string, EntryReports>;
  /** The catalogue as readers see it, for the alias kind; absent means no alias targets. */
  view?: readonly Drone[];
  /** What each kind's searches came to lately; absent means every kind counts the same. */
  yield?: KindYield;
  /** Candidates that pass the queue's own tests, for the `new_name` list; absent means none. */
  newNames?: readonly NewNameCandidate[];
  nextChecks: readonly { droneId: string; checks: readonly string[] }[];
  missing: readonly MissingReference[];
  memory: ReadonlyMap<string, { lastAt: number; barren: number }>;
  now: number;
  limit: number;
  /** Separate outlets per entry in the radar's newest week (`missingFigureTargets`). */
  attention?: ReadonlyMap<string, number> | undefined;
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
 * The search targets for one run, at most `limit`. One target per entry per run, and none the
 * loop searched lately or searched twice for nothing. Half the slots go to missing figures while
 * there are any. Of the others every kind with a target gets one slot before any gets a second; after
 * that each slot goes to the kind with the highest rate for the
 * slots it already holds (its rate divided by one more than them), so the slots follow what
 * filled gaps and no kind is starved. With no record every kind counts the same and the kinds
 * are taken in turn.
 */
export function collectionTargets(input: CollectionInput): GapTarget[] {
  const { memory, now } = input;
  const ready = (list: GapTarget[]) => list.filter((t) => !restingTarget(memory, t.key, now));
  const lists: Record<GapKind, GapTarget[]> = {
    missing_figure: ready(
      missingFigureTargets(
        input.view ?? input.drones,
        input.reports ?? new Map(),
        input.memory,
        now,
        input.attention,
      ),
    ),
    next_check: ready(nextCheckTargets(input.drones, input.nextChecks)),
    never_seen: ready(neverSeenTargets(input.missing)),
    new_name: ready(newNameTargets(input.newNames ?? [])),
    alias_second_source: ready(aliasSecondSourceTargets(input.view ?? [], now)),
    scope_second_source: ready(scopeSecondSourceTargets(input.drones)),
    // Read from the catalogue as readers see it, where there is one: a donor may know the propulsion.
    missing_propulsion: ready(
      missingPropulsionTargets(input.view?.length ? input.view : input.drones, now),
    ),
  };
  const rates = kindRates(input.yield);
  const out: GapTarget[] = [];
  const seenQuery = new Set<string>();
  const seenDrone = new Set<string>();
  const cursor = new Map<GapKind, number>(GAP_KINDS.map((k) => [k, 0]));
  const held = new Map<GapKind, number>(GAP_KINDS.map((k) => [k, 0]));
  /** The kind's next target that no earlier pick covers, or undefined when it has none left. */
  const next = (kind: GapKind): GapTarget | undefined => {
    const list = lists[kind];
    let i = cursor.get(kind)!;
    while (i < list.length) {
      const t = list[i]!;
      if (!seenQuery.has(t.query.toLowerCase()) && !(t.droneId && seenDrone.has(t.droneId))) break;
      i++;
    }
    cursor.set(kind, i);
    return list[i];
  };
  while (out.length < input.limit) {
    let best: { kind: GapKind; target: GapTarget; score: number } | undefined;
    const figuresFirst = held.get("missing_figure")! < Math.ceil(input.limit / 2);
    for (const kind of GAP_KINDS) {
      const target = next(kind);
      if (!target) continue;
      const have = held.get(kind)!;
      // Past its half, a missing figure takes only a slot no other kind has a use for.
      const score =
        kind === "missing_figure"
          ? figuresFirst
            ? Infinity
            : 0
          : have === 0
            ? Infinity
            : rates[kind] / (have + 1);
      if (kind === "missing_figure" && figuresFirst) {
        best = { kind, target, score };
        break;
      }
      // A tie goes to the kind with fewer slots, then to the one that filled more (so a run with
      // fewer slots than kinds drops the kinds that yield least), then to the earlier kind.
      const ahead =
        !best ||
        score > best.score ||
        (score === best.score &&
          (have < held.get(best.kind)! ||
            (have === held.get(best.kind)! && rates[kind] > rates[best.kind])));
      if (ahead) best = { kind, target, score };
    }
    if (!best) break;
    seenQuery.add(best.target.query.toLowerCase());
    if (best.target.droneId) seenDrone.add(best.target.droneId);
    held.set(best.kind, held.get(best.kind)! + 1);
    cursor.set(best.kind, cursor.get(best.kind)! + 1);
    out.push(best.target);
  }
  return out;
}
