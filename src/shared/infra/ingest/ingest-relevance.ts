import { mentionsPhonetic, systemSlug } from "@/entities/drone/name-key";
import type { Drone } from "@/entities/drone/types";

/**
 * The words that make a post worth analysing. Most are long enough to match anywhere, so an
 * inflected or compounded form counts. The short ones are held to word boundaries: "EW" stands in
 * "new" and "few", "бла" in "область" and "bulat" in "ambulatory", and each of those alone sent
 * general news to the extractor.
 */
export const DRONE_HINT =
  /drone|uav|ugv|usv|fpv|shahed|geran|(?<!\p{L})геран|lancet|bpla|(?<!\p{L})бла(?!\p{L})|бпла|дрон|квадрокоптер|ланцет|шахед|мавик|молния|курьер|термит|катран|магура|баба яга|беспилот|безпілот|безэкипаж|безекіпаж|роботизирован|роботизован|uncrewed|remotely operated|autonomous (?:surface|ground|underwater|aerial|vehicle|vessel|aircraft|truck|boat)|ground robot|interceptor|loitering|unmanned|jammer|РЭБ|(?<!\p{L})(?:РЕБ|(?:БЭК|БЕК|НРК)(?:а|и|у|ом|ов|ів|ами)?)(?!\p{L})|(?<![\p{L}\p{N}])EW(?![\p{L}\p{N}])|c-?uas|(?<!\p{L})s?uass?(?!\p{L})|air.?defen[cs]e|(?<!\p{L})(?:ПВО|ППО)(?!\p{L})|counter-?drone|anti-?drone|антидрон|протидрон|перехват|shorad|зрк|зрпк|pantsir|панцир|tunguska|тунгуск|gepard|гепард|volnorez|волнорез|skywiper|edm4s|stupor|ступор|harpoon-?3|гарпун|tsukorok|цукорок|(?<!\p{L})(?:bulat|булат)|(?<![\p{L}])(?:tor-?m\d?|тор-?м\d?|osa-?akm|оса-?акм)(?![\p{L}])/iu;

/**
 * Which gate judged a post (`RawDispatch.gateVersion`). Raise it with every change that lets other
 * posts through or stops others: the radar compares weeks only under one version, and a change
 * without a new one reads as a change in the reporting (it happened on 2026-12-30). The catalogue's
 * names and the learned terms move the gate too, without a version; the dropped share shows that.
 */
export const GATE_VERSION = "gate/1";
/**
 * The fingerprint of that version: what the gate says of the texts in
 * `src/test/gate-version.test.ts`, and its own words. Never change it without raising the version.
 */
export const GATE_FINGERPRINT = "ee4527ed66b98734";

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
  catalogPattern: CatalogueNames | null,
): { relevant: boolean; admittedBy?: string } {
  if (DRONE_HINT.test(text) || (catalogPattern?.test(text) ?? false)) return { relevant: true };
  const term = learnedHintIn(text);
  return term ? { relevant: true, admittedBy: term } : { relevant: false };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Tells whether a text names a system of the catalogue. */
export interface CatalogueNames {
  test(text: string): boolean;
}

const CYRILLIC_END = /\p{Script=Cyrillic}$/u;
const LATIN_WORD = /^[A-Za-z]+$/;

/** Names in the catalogue that with only a capital start a sentence or name a person. */
const ORDINARY = new Set(["ahead", "power"]);

/** How a one-word Latin name is written: as catalogued, in capitals, and with one capital. */
const casings = (name: string): string[] => {
  const one = name[0]!.toUpperCase() + name.slice(1).toLowerCase();
  return [name, name.toUpperCase(), ...(ORDINARY.has(one.toLowerCase()) ? [] : [one])];
};

/**
 * What may follow a name: a case ending in Cyrillic, a plural s in Latin, and a model number written
 * without a space ("SMArt155"). A name that ends in a digit takes no further digit.
 */
const ending = (name: string): string => {
  if (/\p{N}$/u.test(name)) return "(?!\\p{N})";
  if (CYRILLIC_END.test(name)) return "\\p{L}{0,3}(?!\\p{L})";
  return "s?(?!\\p{L})";
};

const anyOf = (names: readonly string[], flags: string): RegExp | null =>
  names.length
    ? new RegExp(
        `(?<![\\p{L}\\p{N}])(?:${names.map((n) => escapeRegex(n) + ending(n)).join("|")})`,
        flags,
      )
    : null;

/**
 * Every name, cyrillic spelling and alias in the catalogue, matched as whole words, so a new system
 * is caught without a code change. As parts of words they let nearly everything through: "Tor"
 * stands in "history", "San" in "thousand". A name that is one Latin word must also be written
 * with a capital, because many are ordinary words ("power", "ahead"). An entry that
 * joins two names ("SCALP EG/Storm Shadow") counts for either. A name with a digit is also found in
 * the other script ("Су-30СМ2" for Su-30SM2). Returns null when the catalog is empty.
 */
export function buildCatalogPattern(drones: Drone[]): CatalogueNames | null {
  const names = new Set<string>();
  for (const d of drones)
    for (const n of [d.name, d.cyrillic, ...d.aliases]) {
      if (!n?.trim()) continue;
      names.add(n.trim());
      for (const part of n.split("/").map((p) => p.trim())) if (part.length >= 4) names.add(part);
    }
  if (names.size === 0) return null;
  const all = [...names];
  // A name the catalogue has only in Cyrillic, as English writes it: "Triton" for "Тритон".
  const romanised = all
    .filter((n) => /^\p{Script=Cyrillic}{5,}$/u.test(n))
    .map((n) => systemSlug(n))
    .map((n) => n[0]!.toUpperCase() + n.slice(1));
  const anyCase = anyOf(
    all.filter((n) => !LATIN_WORD.test(n)),
    "iu",
  );
  const asWritten = anyOf(
    [...new Set([...all, ...romanised].filter((n) => LATIN_WORD.test(n)).flatMap(casings))],
    "u",
  );
  const numbered = all.filter((n) => n.length >= 4 && /\d/.test(n));
  return {
    test: (text) =>
      (anyCase?.test(text) ?? false) ||
      (asWritten?.test(text) ?? false) ||
      numbered.some((n) => mentionsPhonetic(text, n)),
  };
}
