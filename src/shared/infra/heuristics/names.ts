/**
 * System-name detection and catalog resolution. Pure text logic: exact token boundaries keep
 * variant numbers strict ("Geran-2" never matches "Geran-5"), phonetic keys bridge scripts.
 */
import { inflectedNumbered, mentions, mentionsName, phoneticKey } from "@/entities/drone/name-key";
import { catalogNames, NAME_STOPWORDS } from "@/entities/drone/catalog-names";
import type { DetectedSystem, Drone } from "@/entities/drone/types";

// The matchers live in the entity layer so the verifier uses the same definition of identity.
export { mentions, mentionsName } from "@/entities/drone/name-key";

/**
 * Quoted names, each quote kind closed by its own kind. A single quote counts only where no
 * letter touches its outer side: read as quotes, the apostrophes in "the operator's Lancet-3 hit
 * the army's depot" made one name of "s Lancet-3 hit the army", which then dropped the real
 * Lancet-3 as contained in it.
 */
const QUOTED: RegExp[] = [
  /["“„]([^"“”„«»\n]{2,40})["”“]/g,
  /«([^«»\n]{2,40})»/g,
  /(?<![\p{L}\p{N}])['‘]([^'‘’"“”«»\n]{2,40})['’](?![\p{L}\p{N}])/gu,
];

/** Find proper nouns, acronyms and model designations without requiring quotes. */
export function detectNames(raw: string, extraStop?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const isStop = (w: string) => NAME_STOPWORDS.has(w) || !!extraStop?.has(w);
  const add = (s: string) => {
    const words = s
      .trim()
      .replace(/[.,;:!?)]+$/, "")
      .split(/\s+/);
    while (words.length > 1 && isStop(words[0]!.toLowerCase())) words.shift();
    const n = words.join(" ");
    if (n.length < 2 || isStop(n.toLowerCase())) return;
    if (n.split(/\s+/).every((w) => isStop(w.toLowerCase()))) return;
    if (!out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n);
  };
  for (const re of QUOTED) for (const m of raw.matchAll(re)) add(m[1]!);
  // Designations: Geran-5, Molniya-1, FP-1, Lancet-3M, Shahed-238, \u041B\u0430\u043D\u0446\u0435\u0442-3\u041C. Lookarounds rather
  // than \b, which only knows ASCII letters and so never matched before a Cyrillic name.
  for (const m of raw.matchAll(
    /(?<![\p{L}\p{N}])([A-Z\u0410-\u042F][\p{L}]*(?:\s[A-Z\u0410-\u042F][\p{L}]+)?-\p{N}+[A-Za-z\u0410-\u044F]?)(?![\p{L}\p{N}])/gu,
  )) {
    // A capability adjective is not part of the designation: "SUPERSONIC UAV-300" describes the
    // UAV-300 in a headline, and naming it whole promoted a munition as its own catalog entry.
    add(m[1]!.replace(CAPABILITY_ADJECTIVE, ""));
  }
  // Acronym names, optionally with a single-letter variant: STING S, MAGURA V5
  for (const m of raw.matchAll(/\b([A-Z]{3,}(?:\s(?:[A-Z]\d*|V\d+)\b)?)/g)) {
    if (isTitleLine(raw, m.index)) continue;
    add(m[1]!);
  }
  // Capitalised 1–2 word phrases not at sentence start: Baba Yaga, Bars, Magura V5. A Roman
  // numeral stays with its name ("Lightning II", "Reaper III"): read without it, the name is
  // a different one, and a report using only the nickname proposed an entry called "Lightning".
  for (const m of raw.matchAll(
    /\b([A-Z][a-z]{2,}\s(?:[A-Z][a-z]{2,}|[A-Z]\d+)(?:\s(?:II|III|IV)(?![\p{L}\p{N}]))?)\b/gu,
  )) {
    if (isTitleLine(raw, m.index)) continue;
    add(m[1]!);
  }
  for (const m of raw.matchAll(
    /(?<=[a-z0-9,;:()]\s)([A-Z][a-z]{2,}(?:\s(?:II|III|IV)(?![\p{L}\p{N}]))?)\b/gu,
  )) {
    if (isTitleLine(raw, m.index)) continue;
    add(m[1]!);
  }
  // Drop names that are prefixes of a longer detected designation (Geran vs Geran-5)
  return dropContained(out, out);
}

/**
 * The adjectives that describe a capability rather than name a system. Every drone headline
 * contains at least one, and "SUPERSONIC UAV-300" is the failure this list exists for: the
 * adjective and the designation were read as one name.
 */
const CAPABILITY_ADJECTIVE =
  /^(?:SUPERSONIC|HYPERSONIC|LOITERING|KAMIKAZE|STEALTH|INTERCEPTOR|ONE[- ]WAY|COMBAT|TACTICAL|STRATEGIC)\s+/i;

/**
 * True when the match sits on a line carrying three or more capitalised tokens - a headline,
 * not a sentence. "AKINCI STRIKES WITH SUPERSONIC UAV-300 MISSILE!" reads STRIKES, WITH and
 * MISSILE as system names otherwise, which is how a munition from one press-release title was
 * promoted into the catalog as its own entry. Body prose ("The AKINCI carried the UAV-300
 * missile") has two such tokens and is unaffected; a sentence written entirely in capitals is
 * the cost of the rule, and under-detecting a name there is the safe direction to fail.
 */
function isTitleLine(raw: string, at: number | undefined): boolean {
  if (at === undefined) return false;
  const from = raw.lastIndexOf("\n", at) + 1;
  const to = raw.indexOf("\n", at);
  const line = raw.slice(from, to === -1 ? raw.length : to);
  return (line.match(/\b[A-Z][A-Z0-9-]{2,}\b/g) ?? []).length >= 3;
}

/** Remove names that are a word-part of a longer name (Geran ⊂ Geran-5, Yaga ⊂ Baba Yaga). */
function dropContained(names: string[], against: string[]) {
  return names.filter(
    (n) =>
      !against.some(
        (o) =>
          o.toLowerCase() !== n.toLowerCase() &&
          mentions(o.replace(/-/g, " "), n.replace(/-/g, " ")) &&
          o.length > n.length,
      ),
  );
}

/**
 * The ways a designation splits into a family stem and a variant, for "is this new name a
 * variant of a catalog entry?". Two names are variants when any of their splits share a stem
 * and differ in the variant.
 * - "Orlan-30" → orlan / 30. The stem must carry identity: two letters at least, since a
 *   one-letter mission prefix is not a family ("F" in F-16 and F-35, "B" in B-52).
 * - "F-35B" → f-35 / b. A trailing letter after the number is the variant of that designation.
 * - "F-35" → f-35 / (none). A bare designation is the family its lettered variants belong to.
 */
const bases = (n: string): { stem: string; variant: string }[] => {
  const s = n.toLowerCase().trim();
  const out: { stem: string; variant: string }[] = [];
  const numbered = s.match(/^(.*?)-(\p{N}+\w*)$/u);
  if (numbered && (numbered[1]!.match(/\p{L}/gu)?.length ?? 0) >= 2)
    out.push({ stem: numbered[1]!, variant: numbered[2]! });
  const lettered = s.match(/^(.*\p{L}.*\p{N})(\p{L}{1,2})$/u);
  if (lettered) out.push({ stem: lettered[1]!, variant: lettered[2]! });
  if (/\p{L}.*\p{N}$/u.test(s)) out.push({ stem: s, variant: "" });
  return out;
};
/** A name's splits with the stem as its phonetic key, so scripts compare as one. */
const keyedBases = (n: string) =>
  bases(n).map((b) => ({ stem: phoneticKey(b.stem), variant: b.variant }));

export function resolveSystems(
  raw: string,
  catalog: Drone[],
  extraStop?: ReadonlySet<string>,
  /** Aliases the active rule snapshot adds per catalog id, to tell them from stored aliases. */
  ruleAliases?: ReadonlyMap<string, readonly string[]>,
): DetectedSystem[] {
  const systems: DetectedSystem[] = [];
  const seen = new Set<string>();
  // The catalogue's names, read once: step 2 compares every detected name against all of them.
  const entries = catalog.map((d) => ({ d, names: catalogNames(d) }));
  // 1. Catalog mentions, in any script or romanisation ("Ланцет" finds Lancet)
  for (const { d, names } of entries) {
    const hit = names.find((n) => mentionsName(raw, n));
    if (hit && !seen.has(d.id)) {
      seen.add(d.id);
      const nameForms = [d.name, d.cyrillic, ...d.name.split(/\s*\/\s*/)];
      const matchedVia = nameForms.includes(hit)
        ? "name"
        : ruleAliases?.get(d.id)?.includes(hit)
          ? "rule_alias"
          : "alias";
      systems.push({ name: hit, matchId: d.id, matchedVia });
    }
  }
  // Built on the first detected name that needs them: most posts name only catalogued systems.
  let catalogKeys: Set<string> | undefined;
  let splits: Array<{ id: string; splits: ReturnType<typeof keyedBases> }> | undefined;
  // 2. Detected names not already covered — check for variant-of relations
  for (const n of dropContained(
    detectNames(raw, extraStop),
    systems.map((s) => s.name),
  )) {
    // Compared by phonetic key, so a Cyrillic spelling of a matched system is not a new one.
    const key = phoneticKey(n);
    if (systems.some((s) => phoneticKey(s.name) === key)) continue;
    catalogKeys ??= new Set(entries.flatMap((e) => e.names.map(phoneticKey)));
    if (catalogKeys.has(key)) continue;
    // Nor is a matched system in another case: «Герани-5» is Geran-5, «Герани-5 Сикер» is not.
    if (
      entries.some(
        (e) => seen.has(e.d.id) && e.names.some((o) => inflectedNumbered(n, o).includes(n)),
      )
    )
      continue;
    // Two names are variants when any of their splits share a stem and differ in the variant.
    splits ??= entries.map((e) => ({ id: e.d.id, splits: e.names.flatMap(keyedBases) }));
    const own = keyedBases(n);
    const parent = splits.find((e) =>
      e.splits.some((y) => own.some((x) => x.stem === y.stem && x.variant !== y.variant)),
    );
    systems.push({ name: n, ...(parent ? { variantOf: parent.id } : {}) });
  }
  return systems;
}
