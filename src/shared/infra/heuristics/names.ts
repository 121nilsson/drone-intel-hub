/**
 * System-name detection and catalog resolution. Pure text logic: exact token boundaries keep
 * variant numbers strict ("Geran-2" never matches "Geran-5"), phonetic keys bridge scripts.
 */
import {
  inflectedNumbered,
  mentions,
  mentionsName,
  phoneticKey,
  phoneticText,
} from "@/entities/drone/name-key";
import { catalogNames, NAME_STOPWORDS } from "@/entities/drone/catalog-names";
import type { DetectedSystem, Drone } from "@/entities/drone/types";
import { alt } from "@/shared/lexicons";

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

/** Where a name stands in the text, and as what. */
interface Span {
  start: number;
  end: number;
  text: string;
}

/** A system to look for in a text, by every name it goes by. */
export interface Named {
  names: readonly string[];
  /** Its catalogue entry; without one the first of the names is its own. */
  entry?: Pick<Drone, "name" | "cyrillic">;
}

interface Hit<T extends Named> {
  system: T;
  /** The first of the system's names the text holds. */
  name: string;
  spans: Span[];
}

/** Finds where names stand: the matcher (name-key.ts) only says that a text names a system. */
function spanFinder(raw: string) {
  const words = [...raw.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    key: phoneticText(m[0]),
  }));
  return (name: string): Span[] => {
    const own = name.match(/[\p{L}\p{N}]+/gu) ?? [];
    const head = phoneticText(own[0] ?? "").slice(0, 3);
    const out: Span[] = [];
    for (let i = 0; i + own.length <= words.length; i++) {
      if (!words[i]!.key.startsWith(head)) continue;
      const start = words[i]!.start;
      const end = words[i + own.length - 1]!.end;
      const text = raw.slice(start, end);
      if (text.length <= 3 * name.length + 8 && mentionsName(text, name))
        out.push({ start, end, text });
    }
    return out;
  };
}

const NICKNAME = new RegExp(`^${alt((l) => l.nicknames)}`, "u");

/**
 * True for a word written as any other word is: in small letters, or with the capital that opens
 * a sentence where the name itself is all capitals ("Power comes from a piston engine").
 */
function isPlainWord(raw: string, { start, text }: Span, name: string): boolean {
  if (/\p{N}/u.test(text)) return false;
  if (text === text.toLowerCase()) return !NICKNAME.test(text);
  const capitals = name === name.toUpperCase() && text !== text.toUpperCase();
  return (
    capitals &&
    text.slice(1) === text.slice(1).toLowerCase() &&
    /(?:^|[.!?:;\n]["”»)]?)\s*["“«(]?$/.test(raw.slice(Math.max(0, start - 6), start))
  );
}

/** How surely a mention means this entry: its whole name, one of its names, a family's alias. */
function claimOn({ names, entry }: Named, text: string): number {
  const d = entry ?? { name: names[0]!, cyrillic: undefined };
  const key = phoneticKey(text);
  if (phoneticKey(d.name) === key) return 3;
  if ([d.cyrillic ?? "", ...d.name.split(/\s*\/\s*/)].some((n) => phoneticKey(n) === key)) return 2;
  // An alias of several: "Shahed" is the family, "Shahed-136" one of its numbered variants.
  return /\d/.test(d.name) === /\d/.test(text) ? 1 : 0;
}

/**
 * The systems a text names, in the order given: one mention, one system. The matcher asks of each
 * name alone whether the text holds it, so on its own it also finds "power" for POWER, IRIS in
 * "IRIS-T", and three entries for one "Shahed". On 1,534 posts scored against the AI reading,
 * those were right 42 times of 511, 54 of 601 and 83 of 360. A mention is therefore dropped when it
 *  - is written as an ordinary word (isPlainWord), unless the entry's name is;
 *  - stands inside a longer mention of another entry;
 *  - is the same words as another entry's mention that names it more surely (claimOn).
 */
export function namedIn<T extends Named>(raw: string, systems: readonly T[]): Hit<T>[] {
  const found = systems.flatMap((system) => {
    const held = system.names.filter((n) => mentionsName(raw, n));
    return held.length ? [{ system, held }] : [];
  });
  if (!found.length) return [];
  // After the search: the matcher remembers one text, and this asks it about many short ones.
  const spansOf = spanFinder(raw);
  const hits: Hit<T>[] = found.map(({ system, held }) => ({
    system,
    name: held[0]!,
    spans: held.flatMap(spansOf),
  }));
  const known = hits.filter((h) => h.spans.length);
  for (const h of known)
    h.spans = h.spans.filter((span) => h.name === span.text || !isPlainWord(raw, span, h.name));
  const all = known
    .flatMap(({ system, spans }) =>
      spans.map((span) => ({ system, span, claim: claimOn(system, span.text) })),
    )
    .sort((a, b) => a.span.start - b.span.start || b.span.end - a.span.end);
  const lost = new Set<Span>();
  // Sorted by start, the longest first: what covers a mention stands before it, and near.
  let open: typeof all = [];
  for (const x of all) {
    open = open.filter((o) => o.span.end >= x.span.end);
    for (const o of open) {
      if (o.system === x.system) continue;
      const same = o.span.start === x.span.start && o.span.end === x.span.end;
      if (!same || o.claim > x.claim) lost.add(x.span);
      else if (x.claim > o.claim) lost.add(o.span);
    }
    open.push(x);
  }
  // A match whose place was not found cannot be weighed against the others, so it stands.
  return hits.filter((h) => !known.includes(h) || h.spans.some((span) => !lost.has(span)));
}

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
  const entries = catalog.map((entry) => ({ entry, names: catalogNames(entry) }));
  // 1. Catalog mentions, in any script or romanisation ("Ланцет" finds Lancet)
  for (const {
    system: { entry: d },
    name: hit,
  } of namedIn(raw, entries)) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const nameForms = [d.name, d.cyrillic, ...d.name.split(/\s*\/\s*/)];
    const matchedVia = nameForms.includes(hit)
      ? "name"
      : ruleAliases?.get(d.id)?.includes(hit)
        ? "rule_alias"
        : "alias";
    systems.push({ name: hit, matchId: d.id, matchedVia });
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
        (e) => seen.has(e.entry.id) && e.names.some((o) => inflectedNumbered(n, o).includes(n)),
      )
    )
      continue;
    // Two names are variants when any of their splits share a stem and differ in the variant.
    splits ??= entries.map((e) => ({ id: e.entry.id, splits: e.names.flatMap(keyedBases) }));
    const own = keyedBases(n);
    const parent = splits.find((e) =>
      e.splits.some((y) => own.some((x) => x.stem === y.stem && x.variant !== y.variant)),
    );
    systems.push({ name: n, ...(parent ? { variantOf: parent.id } : {}) });
  }
  return systems;
}
