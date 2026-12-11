import type { Drone } from "@/entities/drone/types";

export const DRONE_HINT =
  /drone|uav|ugv|usv|fpv|shahed|geran|lancet|bpla|бла|бпла|дрон|квадрокоптер|ланцет|герань|шахед|мавик|молния|курьер|термит|катран|магура|баба яга|interceptor|loitering|unmanned|jammer|РЭБ|EW\b|c-?uas|counter-?drone|anti-?drone|антидрон|протидрон|перехват|shorad|зрк|зрпк|pantsir|панцир|tunguska|тунгуск|gepard|гепард|volnorez|волнорез|skywiper|edm4s|stupor|ступор|harpoon-?3|гарпун|tsukorok|цукорок|bulat|булат|(?<![\p{L}])(?:tor-?m\d?|тор-?м\d?|osa-?akm|оса-?акм)(?![\p{L}])/iu;

/**
 * Terms the gate learned from posts it wrongly dropped (relevance-hints.server.ts keeps this fresh
 * from the ledger). A snapshot read synchronously, because the gate runs inside ingest, which must
 * survive a database outage: a failed refresh leaves the last good list, and an empty list is the
 * gate as it was written.
 */
let learned: { term: string; re: RegExp }[] = [];

/** Literal terms only: each is escaped and matched at the start of a word, never as a pattern. */
export function setLearnedHints(terms: readonly string[]): void {
  learned = terms
    .filter((t) => /^\p{L}{4,}$/u.test(t))
    .map((term) => ({
      term,
      re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(term)}`, "iu"),
    }));
}

export const learnedHintTerms = (): string[] => learned.map((l) => l.term);

/** The learned term that matches `text`, if any. */
export function learnedHintIn(text: string): string | undefined {
  return learned.find((l) => l.re.test(text))?.term;
}

/**
 * Whether the gate keeps a post, and when only a learned term did, which one: the post is then
 * tracked under it so a term whose posts rarely name a system can be withdrawn.
 */
export function gateVerdict(
  text: string,
  catalogPattern: RegExp | null,
): { relevant: boolean; admittedBy?: string } {
  if (DRONE_HINT.test(text) || (catalogPattern?.test(text) ?? false)) return { relevant: true };
  const term = learnedHintIn(text);
  return term ? { relevant: true, admittedBy: term } : { relevant: false };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Build a regex from every drone's name, cyrillic spelling, and aliases.
 * This grows automatically as the catalog expands — new systems are caught
 * without any code changes. Returns null when the catalog is empty.
 */
export function buildCatalogPattern(drones: Drone[]): RegExp | null {
  const terms = new Set<string>();
  for (const d of drones) {
    if (d.name) terms.add(escapeRegex(d.name));
    if (d.cyrillic) terms.add(escapeRegex(d.cyrillic));
    for (const a of d.aliases) terms.add(escapeRegex(a));
  }
  if (terms.size === 0) return null;
  return new RegExp([...terms].join("|"), "i");
}
