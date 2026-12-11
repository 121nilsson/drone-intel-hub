import { isGenericAlias } from "./alias-policy";
import { catalogNames } from "./catalog-names";
import { designationRelation } from "./designation";
import { catalogueView } from "./identity-group";
import { phoneticKey } from "./name-key";
import type { Drone, ReferenceCard } from "./types";

/**
 * Recall: of the systems an independent reference lists, how many does the catalogue hold, and for
 * the rest, did the archive ever name them? Every other metric here is precision over what was
 * ingested; this one asks what was never seen.
 *
 * Matching is no looser than ingest. A reference name matches an entry when it has the same
 * phonetic key as one of the names the entry is recognised by (`catalogNames`, the extractor's own
 * list), or when the entry carries the reference's Wikidata id. A match by name is refused when
 * the two designations differ (Shahed-131 is not Shahed-136). No fuzzy matcher is written here.
 */

export interface ReferenceSystem {
  qid: string;
  /** The label in each language the reference gives it in. */
  labels: { en?: string; ru?: string; uk?: string };
  aliases: string[];
  /** ISO code of the country of origin, "??" when the reference gives none we can map. */
  origin: string;
  inceptionYear?: number;
  /** The reference class it was listed under (Domain of the vehicle class). */
  class: string;
}

export type RecallOutcome =
  | "catalogued"
  | "catalogued_by_import"
  | "seen_not_catalogued"
  | "never_seen"
  /** Not catalogued, and the archive could not say (no SQL backend, or past the per-run limit). */
  | "missing";

export type ArchiveState = "named" | "not_named" | "unknown";

export const MISSING_OUTCOMES: readonly RecallOutcome[] = [
  "seen_not_catalogued",
  "never_seen",
  "missing",
];

export type InceptionBucket = "before 2015" | "2015-2019" | "2020-2022" | "2023+" | "unknown";
export const INCEPTION_BUCKETS: readonly InceptionBucket[] = [
  "before 2015",
  "2015-2019",
  "2020-2022",
  "2023+",
  "unknown",
];

export function inceptionBucket(year: number | undefined): InceptionBucket {
  if (year === undefined || !Number.isFinite(year)) return "unknown";
  if (year < 2015) return "before 2015";
  if (year < 2020) return "2015-2019";
  if (year < 2023) return "2020-2022";
  return "2023+";
}

/** A ratio always travels with its numerator and denominator; an empty denominator has none. */
export interface Ratio {
  num: number;
  den: number;
  ratio: number | null;
}

export function ratio(num: number, den: number): Ratio {
  return { num, den, ratio: den > 0 ? num / den : null };
}

export interface RecallMatch {
  system: ReferenceSystem;
  /** The entry that holds the system, when one does. */
  droneId?: string;
  by?: "wikidata" | "name";
  imported: boolean;
}

/** The entry the reference import itself created: its first history event says so. */
export function isReferenceImport(d: Drone): boolean {
  const first = d.evolution[0];
  if (!first) return false;
  return (
    /^Imported from (?:Wikipedia|Wikidata)/.test(first.description) ||
    /wikipedia\.org|wikidata\.org/i.test(first.source)
  );
}

export function systemNames(s: ReferenceSystem): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of [s.labels.en, s.labels.ru, s.labels.uk, ...s.aliases]) {
    const name = n?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Which catalogue entry, if any, holds each reference system. */
export function matchReference(
  reference: readonly ReferenceSystem[],
  rawCatalogue: readonly Drone[],
): RecallMatch[] {
  const drones = catalogueView(rawCatalogue);
  const byQid = new Map<string, Drone>();
  const byKey = new Map<string, { drone: Drone; name: string }[]>();
  for (const d of drones) {
    for (const id of [d.reference?.wikidataId, ...(d.reference?.alsoIds ?? [])]) {
      if (id && !byQid.has(id)) byQid.set(id, d);
    }
    for (const name of catalogNames(d)) {
      const key = phoneticKey(name);
      if (key.length < 3) continue;
      const list = byKey.get(key) ?? [];
      list.push({ drone: d, name });
      byKey.set(key, list);
    }
  }
  return reference.map((system) => {
    const direct = byQid.get(system.qid);
    if (direct) {
      return { system, droneId: direct.id, by: "wikidata", imported: isReferenceImport(direct) };
    }
    for (const name of systemNames(system)) {
      for (const hit of byKey.get(phoneticKey(name)) ?? []) {
        // The designation guard the merge gate uses: equal phonetic keys do not make a numbered
        // sibling the same system.
        const rel = designationRelation(name, hit.name);
        if (rel !== "same" && rel !== "unrelated") continue;
        return {
          system,
          droneId: hit.drone.id,
          by: "name",
          imported: isReferenceImport(hit.drone),
        };
      }
    }
    return { system, imported: false };
  });
}

/** Shortest term worth asking the archive about: shorter ones name anything. */
const MIN_TERM_LENGTH = 4;
/** Terms asked per missing system, labels first. */
export const TERMS_PER_SYSTEM = 3;

/** The strings to look for in the archive for one system, in the order they are worth asking. */
export function archiveTerms(s: ReferenceSystem): string[] {
  return systemNames(s)
    .filter((n) => phoneticKey(n).length >= MIN_TERM_LENGTH && !isGenericAlias(n))
    .slice(0, TERMS_PER_SYSTEM);
}

export interface MissingSystem {
  name: string;
  labels: { en?: string; ru?: string; uk?: string };
  qid: string;
  origin: string;
  inceptionYear?: number;
  class: string;
  outcome: Exclude<RecallOutcome, "catalogued" | "catalogued_by_import">;
}

export interface RecallRow {
  key: string;
  total: number;
  catalogued: number;
  catalogued_by_import: number;
  seen_not_catalogued: number;
  never_seen: number;
  missing: number;
  /** catalogued / total: what the pipeline earned. */
  recall: Ratio;
  /** (catalogued + seen_not_catalogued) / total. A lower bound while `missing` > 0. */
  seen: Ratio;
}

export interface RecallReport {
  generatedAt: string;
  referenceCount: number;
  /** Whether the reference list hit its row limit, so more systems exist than were compared. */
  truncated: boolean;
  /** Names the archive was asked about, and whether it could answer at all. */
  archive: { asked: number; answered: boolean };
  overall: RecallRow;
  byCountry: RecallRow[];
  byInception: RecallRow[];
  missing: MissingSystem[];
}

function emptyRow(key: string): RecallRow {
  return {
    key,
    total: 0,
    catalogued: 0,
    catalogued_by_import: 0,
    seen_not_catalogued: 0,
    never_seen: 0,
    missing: 0,
    recall: ratio(0, 0),
    seen: ratio(0, 0),
  };
}

function finish(row: RecallRow): RecallRow {
  return {
    ...row,
    recall: ratio(row.catalogued, row.total),
    seen: ratio(row.catalogued + row.seen_not_catalogued, row.total),
  };
}

/** The outcome of one system, given the archive's answer for the ones the catalogue lacks. */
export function outcomeOf(match: RecallMatch, archive: ArchiveState | undefined): RecallOutcome {
  if (match.droneId) return match.imported ? "catalogued_by_import" : "catalogued";
  if (archive === "named") return "seen_not_catalogued";
  if (archive === "not_named") return "never_seen";
  return "missing";
}

/**
 * The report. `archive` maps a Wikidata id to what the archive said about its names; an id it
 * does not hold is unknown, which is never read as "never seen".
 */
export function buildRecallReport(
  matches: readonly RecallMatch[],
  archive: ReadonlyMap<string, ArchiveState>,
  meta: { generatedAt: string; truncated: boolean; asked: number; answered: boolean },
): RecallReport {
  const overall = emptyRow("all");
  const countries = new Map<string, RecallRow>();
  const buckets = new Map<string, RecallRow>(INCEPTION_BUCKETS.map((b) => [b, emptyRow(b)]));
  const missing: MissingSystem[] = [];
  for (const m of matches) {
    const outcome = outcomeOf(m, archive.get(m.system.qid));
    const country = m.system.origin && m.system.origin !== "??" ? m.system.origin : "unknown";
    const rows = [
      overall,
      countries.get(country) ?? countries.set(country, emptyRow(country)).get(country)!,
      buckets.get(inceptionBucket(m.system.inceptionYear))!,
    ];
    for (const row of rows) {
      row.total++;
      row[outcome]++;
    }
    if (outcome !== "catalogued" && outcome !== "catalogued_by_import") {
      const name = systemNames(m.system)[0] ?? m.system.qid;
      missing.push({
        name,
        labels: m.system.labels,
        qid: m.system.qid,
        origin: m.system.origin,
        ...(m.system.inceptionYear !== undefined ? { inceptionYear: m.system.inceptionYear } : {}),
        class: m.system.class,
        outcome,
      });
    }
  }
  return {
    generatedAt: meta.generatedAt,
    referenceCount: matches.length,
    truncated: meta.truncated,
    archive: { asked: meta.asked, answered: meta.answered },
    overall: finish(overall),
    byCountry: [...countries.values()].map(finish).sort((a, b) => b.total - a.total),
    byInception: [...buckets.values()].map(finish),
    missing,
  };
}

/**
 * The missing system a name is, by the matching `matchReference` uses: the same phonetic key, and
 * never a numbered sibling (equal keys with differing designations are refused). The missing row
 * carries its labels but not the reference's aliases, so only those are compared.
 */
export function missingSystemNamed(
  name: string,
  missing: readonly MissingSystem[],
): MissingSystem | undefined {
  const key = phoneticKey(name);
  if (key.length < 3) return undefined;
  return missing.find((m) =>
    [m.name, m.labels.en, m.labels.ru, m.labels.uk].some((n) => {
      if (!n?.trim() || phoneticKey(n) !== key) return false;
      const rel = designationRelation(name, n);
      return rel === "same" || rel === "unrelated";
    }),
  );
}

/** A reference card as a system to compare; the label language is read from the script. */
export function referenceSystemFromCard(
  card: ReferenceCard,
  inceptionYear: number | undefined,
): ReferenceSystem {
  const labels: ReferenceSystem["labels"] = {};
  const place = (name: string) => {
    if (!/[Ѐ-ӿ]/.test(name)) labels.en ??= name;
    else if (/[іїєґІЇЄҐ]/.test(name)) labels.uk ??= name;
    else labels.ru ??= name;
  };
  place(card.name);
  if (card.cyrillic) place(card.cyrillic);
  return {
    qid: card.wikidataId,
    labels,
    aliases: card.aliases,
    origin: card.origin,
    ...(inceptionYear !== undefined ? { inceptionYear } : {}),
    class: card.domain,
  };
}
