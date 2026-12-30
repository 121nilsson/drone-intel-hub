/**
 * Alias intake policy: what a catalog entry may carry as an alias.
 *
 * A model-suggested alias must be distinctive. A bare generic noun phrase ("interceptor drones",
 * "attack drones", "cruise missile-drone") names a class of systems, not one system - once
 * accepted it resolves every later mention of that class onto this entry's dossier, which is how
 * a Defense Express Patriot post was filed under Bars (its alias list held "interceptor drones",
 * Oct 2026). An alias with a real stem ("Bars interceptor drones") stays: the stem carries the
 * identity and the generic tail only widens the form.
 *
 * Domain data, not configuration: closed word lists like the capability adjectives in
 * heuristics/names.ts, kept pure so promote, the merge path and match-time resolution share one
 * definition of "generic".
 */

import { phoneticKey } from "./name-key";

/** Category head nouns a class phrase ends with ("… drones", "loitering munitions"). */
const CATEGORY_HEADS = new Set(
  (
    "drone drones droni dron drony uav uavs uas usv usvs ugv ugvs cuav " +
    // Ukrainian and Russian class words: "дрони" folds to "droni" and would name a system "Droni".
    "дрон дрони дрона дронів дронов дроном дроні бпла безпілотник безпілотники беспилотник беспилотники " +
    "missile missiles rocket rockets munition munitions " +
    "aircraft airframe vehicle vehicles system systems platform platforms " +
    "target targets swarm swarms"
  ).split(" "),
);

/**
 * Capability and context descriptors that chain in front of a head. Alone, or before a head, they
 * describe a class; they never carry identity ("Clark Interceptor" stays distinct because "Clark"
 * survives stripping).
 */
const CAPABILITY_WORDS = new Set(
  (
    "attack strike strikes kamikaze suicide loitering " +
    "one way jet powered cruise ballistic hypersonic supersonic subsonic " +
    "combat tactical strategic operational " +
    "reconnaissance recon surveillance " +
    "aerial air airborne aviation naval maritime surface ground " +
    "unmanned autonomous armed crewed " +
    "small light heavy fast slow " +
    "fpv first person view " +
    "interceptor interceptors " +
    "defense defence " +
    "russian ukrainian iranian iran army military forces " +
    "new"
  ).split(" "),
);

/** Words that glue a phrase together and cannot rescue a stripped tail ("family of …"). */
const FILLERS = new Set(["a", "an", "the", "of", "and", "or", "for"]);

/** Words of an alias after folding to lowercase letter/digit tokens ("one-way" = two words). */
function words(alias: string): string[] {
  return alias
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/gu)
    .filter(Boolean);
}

/**
 * The distinctive prefix of an alias: everything left after consuming the trailing chain of
 * category heads and capability words. Empty when the alias is a bare generic phrase.
 */
export function aliasStem(alias: string): string {
  const w = words(alias);
  let i = w.length;
  while (i > 0 && (CATEGORY_HEADS.has(w[i - 1]!) || CAPABILITY_WORDS.has(w[i - 1]!))) i--;
  return w
    .slice(0, i)
    .filter((x) => !FILLERS.has(x))
    .join(" ");
}

/**
 * What a variant is called whoever makes it. "Extended Range", the long form of "ER" on Erieye ER,
 * filed the MQ-9A Extended Range's 34 hours under the radar aircraft (2026-12-25). Whole phrase
 * only: "Extended Range Attack Munition" is one system's name.
 */
const VARIANT_PHRASE =
  /^(?:extended|increased|enhanced|long(?:er)?|short|medium)[\s-]+(?:range|endurance)(?:\s+(?:variant|version|model|uav|drone|\([a-z]{1,4}\)))?$/i;

/**
 * A production standard without the system it is of: "Block 5", "Increment 4". Every maker numbers them, so
 * alone it names none: 3 of the 12 posts with "Block 5" on 2026-12-30 were about another system, a Falcon 9
 * among them. "Mk 48" is not one: there the number is the system's name.
 */
const PRODUCTION_STANDARD =
  /^(?:block|batch|tranche|increment|flight|lot|mod|блок)[\s-]*(?:\d+|[ivx]+)[a-z]?(?:[./]\d+)?$/iu;

export const isProductionStandard = (name: string): boolean =>
  PRODUCTION_STANDARD.test(name.trim());

/** True when the alias is a bare generic class phrase with no distinctive stem. */
export function isGenericAlias(alias: string): boolean {
  if (VARIANT_PHRASE.test(alias.trim())) return true;
  const stem = aliasStem(alias);
  return stem === "" && words(alias).length > 0;
}

/**
 * Words that qualify a name without naming anything: "Shahed-type", "older Shaheds",
 * "turbojet-powered Shahed variants", "Iranian-designed Shahed drones". With the capability words
 * and category heads above they make up a description. Closed list, domain data.
 */
const DESCRIPTOR_WORDS = new Set(
  (
    "type types typed variant variants version versions model models modification modifications " +
    "modified upgraded improved updated latest older oldest newer newest early earlier late later " +
    "original family series class line copy copies clone clones analogue analog analogues analogs " +
    "derivative derivatives derived based designed design made built produced manufactured " +
    "propeller push pusher piston engine engined engines reactive turbojet propelled driven " +
    "style like similar other others some several many all both such these those " +
    "russia ukraine chinese china turkish american us north korean israeli german"
  ).split(" "),
);

/** Cyrillic stems of the same kind (Russian and Ukrainian), matched as a prefix of a word. */
const DESCRIPTOR_STEMS = [
  "тип",
  "реактив",
  "модифік",
  "модифиц",
  "модифицир",
  "нов",
  "старш",
  "старі",
  "стары",
  "росій",
  "россий",
  "російськ",
  "российск",
  "іранськ",
  "иранск",
  "ірансь",
  "ударн",
  "дрон",
  "безпілотн",
  "беспилотн",
  "бпла",
  "ракет",
];

function isQualifier(word: string): boolean {
  if (CATEGORY_HEADS.has(word) || CAPABILITY_WORDS.has(word) || DESCRIPTOR_WORDS.has(word))
    return true;
  if (FILLERS.has(word) || word === "with" || word === "to" || word === "from" || word === "in")
    return true;
  if (word.length > 3 && word.endsWith("s") && DESCRIPTOR_WORDS.has(word.slice(0, -1))) return true;
  return DESCRIPTOR_STEMS.some((s) => word.startsWith(s));
}

/** Words that say a phrase is about a kind: "Shahed-type", "variants of", "дрони типу". */
const KIND_WORDS = new Set(
  (
    "type types typed variant variants version versions family series class style like " +
    "analogue analog analogues analogs derivative derivatives copy copies clone clones"
  ).split(" "),
);
const KIND_STEMS = ["тип", "дрон", "безпілотн", "беспилотн", "бпла", "ракет"];

/** Whether the text has a class noun or a kind word ("drones", "-type"), not only an adjective. */
export const hasKindWord = (text: string): boolean =>
  words(text).some(
    (w) => CATEGORY_HEADS.has(w) || KIND_WORDS.has(w) || KIND_STEMS.some((s) => w.startsWith(s)),
  );

/** "Mavic Air", "Arrow Light": a name followed by an adjective is a product's name as often as not. */
export const endsInAdjective = (text: string): boolean =>
  CAPABILITY_WORDS.has(words(text).at(-1) ?? "");

/** The words of a name as the folded keys `descriptionOf` looks up: "Geran-2" is "geran 2". */
export function nameTokenKeys(name: string): string[] {
  return words(name).map((w) => aliasFold(w) || w);
}

/**
 * The name a description is made of, with its qualifier words: "older Shaheds" is "Shahed" and
 * ["older"]. A description is a run of words that is a known name (`names`, folded keys joined by
 * a space, to the name as written), with only qualifier words around it and at least one of them.
 * A name with a digit or a letter the lists do not know ("Geran-2", "Lancet-3M") is never a
 * description, and a bare name in another form ("Shaheds", "шахіди") is not one either: that is the
 * same name inflected, which waits under the ordinary rules.
 */
export function descriptionOf(
  alias: string,
  names: ReadonlyMap<string, string>,
): { name: string; qualifiers: string[] } | undefined {
  const w = words(alias);
  if (w.length < 2) return undefined;
  const keys = w.map((x) => aliasFold(x) || x);
  let best: { from: number; to: number; name: string } | undefined;
  for (let from = 0; from < w.length; from++)
    for (let to = from + 1; to <= w.length; to++) {
      const run = keys.slice(from, to);
      const last = run[run.length - 1]!;
      for (const alt of [last, ...pluralIdentities(last)]) {
        const hit = names.get([...run.slice(0, -1), alt].join(" "));
        if (hit && (!best || to - from > best.to - best.from)) best = { from, to, name: hit };
      }
    }
  if (!best) return undefined;
  const rest = [...w.slice(0, best.from), ...w.slice(best.to)];
  if (!rest.length || !rest.some((x) => !FILLERS.has(x))) return undefined;
  if (!rest.every(isQualifier)) return undefined;
  return { name: best.name, qualifiers: rest.filter((x) => !FILLERS.has(x)) };
}

/**
 * The family names an entry's own designation implies: "F-35" for "F-35A" (and for
 * "F-35A Lightning II"). The variant letter is what makes the designation this entry; without
 * it the name fits every sibling - F-35B and F-35C answer to "F-35" just as well.
 */
function familyFolds(names: readonly (string | undefined)[]): string[] {
  const out: string[] = [];
  for (const name of names)
    for (const m of (name ?? "").matchAll(
      /(?<![\p{L}\p{N}])(\p{L}+[- ]?\p{N}+)\p{L}{1,2}(?![\p{L}\p{N}])/gu,
    )) {
      const fold = aliasFold(m[1]!);
      if (fold) out.push(fold);
    }
  return out;
}

/**
 * True when the alias is the entry's designation without its variant letter ("F-35" or
 * "F-35s" on F-35A): a family name, which an alias would turn into a claim that every sibling's
 * report is about this one entry. The family belongs on a parent entry, if anywhere.
 */
export function isFamilyAlias(alias: string, ownNames: readonly (string | undefined)[]): boolean {
  const fold = aliasFold(alias);
  if (!fold) return false;
  const families = familyFolds(ownNames);
  return families.includes(fold) || pluralIdentities(fold).some((p) => families.includes(p));
}

/**
 * The catalog form of an alias list: trimmed, de-duplicated case-insensitively, closed over
 * generic phrases, and (optionally) not the entry's own name. Existing lists pass through
 * unchanged in content - order is preserved - so a cleaned list only ever removes entries.
 */
export function cleanAliasList(list: readonly string[], notName?: string): string[] {
  const seen = new Set<string>();
  const ownName = notName?.trim().toLowerCase();
  const out: string[] = [];
  for (const item of list) {
    const alias = item.trim();
    if (!alias || isGenericAlias(alias)) continue;
    const key = alias.toLowerCase();
    if (seen.has(key)) continue;
    if (ownName && key === ownName) continue;
    seen.add(key);
    out.push(alias);
  }
  return out;
}

/**
 * Cyrillic case endings of a system name, so Ukrainian "Шахедів/Шахедах", Russian
 * "Шахедов/Шахедом" and their dative forms all reduce to the one stored lemma ("Шахед").
 * Long endings must leave a stem of at least 3 characters, bare vowels at least 4, so
 * "Шахеда" trims but a 3-letter name ("Сеч", "Оса") never disappears into its ending.
 */
const LONG_ENDINGS = [
  "ами",
  "ями",
  "ого",
  "его",
  "ому",
  "ему",
  "ими",
  "ыми",
  "ів",
  "ах",
  "ях",
  "ов",
  "ев",
  "ей",
  "ою",
  "ею",
  "их",
  "ых",
  "ом",
  "ем",
  "ам",
  "ям",
  "ой",
];
const VOWEL_ENDINGS = ["и", "і", "а", "я", "у", "ю", "е", "о", "ы"];

/** Latin look-alikes of the Cyrillic letters most often pasted with one wrong glyph. */
const HOMOGLYPHS: Record<string, string> = {
  a: "а",
  c: "с",
  e: "е",
  o: "о",
  p: "р",
  x: "х",
  y: "у",
};

/**
 * The alias without its trailing Slavic case endings. Latin words pass through untouched; an
 * alias that is already mixed-script ("Шелахaх" with a Latin a) is a look-alike artifact, not
 * a Latin word, so its Latin letters are read as the Cyrillic ones they were pasted as before
 * its endings are matched.
 */
export function aliasLemma(alias: string): string {
  let s = alias.trim();
  if (!s) return s;
  if (/[а-яёіїєґ]/i.test(s))
    s = s.replace(/[aceopxy]/gi, (ch) => HOMOGLYPHS[ch.toLowerCase()] ?? ch);
  for (;;) {
    const lower = s.toLowerCase();
    const long = LONG_ENDINGS.find((e) => lower.endsWith(e) && s.length - e.length >= 3);
    const vowel = VOWEL_ENDINGS.find((e) => lower.endsWith(e) && s.length - e.length >= 4);
    const cut = long ? long.length : vowel ? vowel.length : 0;
    if (!cut) return s;
    s = s.slice(0, s.length - cut);
  }
}

/**
 * Dedupe/migration key for an alias: the phonetic key of its lemma, so "Шахедів" and
 * "Шахедах" share one claim and the Latin-a lookalike "Шелахaх" folds into "Шелахах".
 */
export function aliasFold(alias: string): string {
  return phoneticKey(aliasLemma(alias));
}

/**
 * The folded keys a name's bare singular and plural share. The t/s tail swap covers the fold
 * itself: folds turn "Patriots" into "patrios" ("ts"→"s"), so "patriot" cannot reach it by
 * appending an "s" alone. Shared by duplicate bridging and alias conflict checks.
 */
export function pluralIdentities(key: string): string[] {
  const alts: string[] = [];
  if (key.endsWith("s")) {
    const base = key.slice(0, -1);
    alts.push(base, `${base}t`);
  } else {
    alts.push(`${key}s`);
    if (key.endsWith("t")) alts.push(`${key.slice(0, -1)}s`);
  }
  return alts;
}
