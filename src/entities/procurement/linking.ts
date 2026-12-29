import { catalogNames } from "@/entities/drone/catalog-names";
import { mentionsName } from "@/entities/drone/name-key";
import type { Drone } from "@/entities/drone/types";
import { ordinaryNames } from "@/entities/drone/verification-ordinary";
import { dealKind, dealQuote } from "./deal-kind";
import { isProductionFigure } from "./display";
import { asideIn } from "./passing-mention";
import type { DealLinks, Procurement } from "./types";

/**
 * Which systems a deal is about. A post about a contract often names a dozen systems - the ones
 * the buyer already fields, the competitor that lost, the programme's history - and linking all
 * of them to the deal made one contract show up on ten dossiers. The sentence that states the
 * figure is the claim's own evidence, so the systems it names are the ones the deal is about.
 *
 * A sentence often names none ("The contract is worth 450 million euros"). Then the deal is the
 * report's subject's only where the headline names one system and no other, and the sum is not of a
 * kind that belongs to no one system (`headlineSpeaksFor`); it is marked (`linkedBy`), and in every
 * other case the deal is filed under no system. Read by hand on 2026-12-29: the post's first system,
 * which such a deal used to get, was mostly wrong ("Japan's budget" under Spectre), also where the
 * post named only that one system.
 */
export interface SystemRef {
  name: string;
  id?: string;
  aliases?: readonly string[];
  /** The catalogue entry, whose own names are then the ones looked for. */
  entry?: Drone;
}

export const entryRef = (entry: Drone, name = entry.name): SystemRef => ({
  name,
  id: entry.id,
  entry,
});

/**
 * An entry whose every name is a class word has none the catalogue matches by: "Droni" stays that
 * way, but "Naval Strike Missile" is words only that system is called by.
 */
function namesOf(s: SystemRef): readonly string[] {
  if (!s.entry) return [s.name, ...(s.aliases ?? [])];
  const names = catalogNames(s.entry);
  return names.length || !s.entry.name.includes(" ") ? names : [s.entry.name];
}

const norm = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

/** Whether a stored system name is one the entry is called, its aliases included. */
export const hasName = (d: Drone, name: string): boolean =>
  [d.name, d.cyrillic ?? "", ...d.aliases].some((n) => n && norm(n) === norm(name));

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `name` as a whole word in `text`: "Tyr" is not in "Tyrant", "Akash" is in "Akash-NG". */
export function mentions(text: string, name: string): boolean {
  const n = name.trim();
  // Two letters match too much prose ("Ka", "FP") to say a sentence names a system.
  if (n.length < 3) return false;
  // Absent as plain text it is no whole word either, and a pattern costs far more to build.
  if (!text.toLowerCase().includes(n.toLowerCase())) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escape(n)}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

const CYRILLIC = /\p{Script=Cyrillic}/u;
/** One word of letters with a capital of its own: the only names prose can write by chance. */
const WORD_NAME = /^(?=.*\p{Lu})\p{L}+$/u;
const SENTENCE_START = /(?:^|[.!?:…\n]["'“”«»‘’)\]]*)\s*["'“„«‘([]*$/u;

/** Typographic hyphens are hyphens: "AIM‑9X" is "AIM-9X". */
const plain = (s: string) => s.replace(/[‐‑]/g, "-");
/** Without what spellings differ in: "Leopard-2A8" and "Leopard 2A8", a hard space, a line break. */
const loosened = (s: string) =>
  plain(s)
    .toLowerCase()
    .replace(/[-\s]+/g, " ")
    .trim();
/** One text is read for every name of the catalogue in a row, so the last one is kept. */
let lastText = "";
let lastLoose = "";
const loose = (text: string) => {
  if (text !== lastText) [lastText, lastLoose] = [text, loosened(text)];
  return lastLoose;
};

const patterns = new Map<string, RegExp>();
/**
 * The name as whole words, with an English plural; "Shahed-136" is also written "Shahed 136". A name
 * of one or two letters keeps its hyphen: "с 400 до 600 тысяч" is no С-400.
 */
function patternOf(name: string): RegExp {
  let re = patterns.get(name);
  if (!re) {
    const letters = name.match(/\p{L}/gu)?.length ?? 0;
    const body = name
      .split(/([-\s]+)/)
      .map((part, i) =>
        i % 2 === 0 ? escape(part) : letters < 3 && /-/.test(part) ? "-" : "[-\\s]+",
      )
      .join("");
    re = new RegExp(`(?<![\\p{L}\\p{N}])(${body})((?:['’]?s)?)(?![\\p{L}\\p{N}])`, "giu");
    patterns.set(name, re);
  }
  return re;
}

/**
 * Whether `written`, found at `at`, is the name and not a common word that spells it: "will power"
 * is no POWER, and neither is "Ahead of the announcement" AHEAD nor "Grant Program" GrANT. The
 * name's own spelling or all capitals is the name. A capital that starts a sentence or stands
 * beside another capitalised word is what any word gets there, so it says nothing, and nor do
 * capitals between others in a line without small letters: "IN AID AHEAD OF THE SUMMIT".
 */
function writtenAsName(text: string, at: number, written: string, name: string): boolean {
  if (!WORD_NAME.test(name)) return true;
  // Only the words beside it matter, and a post is a stranger's: never scan all that came before.
  const before = text.slice(Math.max(0, at - 60), at);
  const after = text.slice(at + written.length, at + written.length + 60);
  if (written === name.toUpperCase() && !/\p{Ll}/u.test(before + after))
    return !(/(?<!\p{L})\p{Lu}{2,}\s+$/u.test(before) && /^\s+\p{Lu}{2,}(?!\p{L})/u.test(after));
  if (written === name || written === name.toUpperCase()) return true;
  if (!/\p{Lu}/u.test(written) || SENTENCE_START.test(before)) return false;
  return !/\p{Lu}[\p{L}\p{N}-]*\s+$/u.test(before) && !/^\s+\p{Lu}/u.test(after);
}

/** What a number after a space may count or date instead: "Lancet 3 million", "Герань 5 листопада". */
const COUNTS_OR_DATES =
  /^\s+(?:thousand|million|billion|trillion|mln|bn|тис|тыс|млн|млрд|міль|милл|jan|feb|mar(?:ch)?\b|apr|may\b|june?\b|july?\b|aug|sept?|oct|nov|dec|січн|лют|берез|квіт|трав|черв|лип|серп|верес|жовт|листоп|груд|январ|феврал|март|апрел|мая|июн|июл|август|сентяб|октяб|нояб|декаб)/iu;

/** Whether the name written at `from`..`to` says nothing of what the text is about. */
type Aside = (from: number, to: number) => boolean;

/** How a text writes a name in its own script: as the name, only as a common word, or not at all. */
function writing(text: string, name: string, aside?: Aside): "name" | "word" | undefined {
  const n = plain(name).trim();
  if (n.length < 3 || !loose(text).includes(loosened(n))) return undefined;
  const t = plain(text);
  let found: "word" | undefined;
  for (const m of t.matchAll(patternOf(n))) {
    // "Su-27S" is another variant, not two of them.
    if (m[2] === "S" && /\p{N}$/u.test(n)) continue;
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 60);
    // "IRIS-T" is not the IRIS satellite, nor "SHARK-M" a Shark; "Patriot-based" is Patriot.
    const longer = /^-[\p{Lu}\p{N}]/u.test(after);
    const counted = /\s\p{N}+$/u.test(m[1]!) && COUNTS_OR_DATES.test(after);
    const named = !longer && !counted && writtenAsName(t, m.index, m[1]!, n);
    if (named && !aside?.(m.index, m.index + m[0].length)) return "name";
    found = "word";
  }
  return found;
}

/**
 * A name in another script or in a case form ("Шахедів", "Tor-M2DT"). Only where Cyrillic is
 * involved: between two Latin words the folding reads "SMEs" as SMETs and "Triumph" as Triumf. Not
 * for a name of one or two letters, whose hyphen it drops: "с 400 до 600 тысяч" is no С-400.
 */
const writesFolded = (text: string, name: string, entry: Drone) =>
  (CYRILLIC.test(text) || CYRILLIC.test(name)) &&
  (name.match(/\p{L}/gu)?.length ?? 0) >= 3 &&
  mentionsName(text, name) &&
  !ordinaryNames(text, [entry]).own.has(name);

/** Where a system's name written at `from`..`to` ends, all its names read: "MQ-9" in "MQ-9 Reaper". */
function wholeNameEnd(text: string, names: readonly string[], from: number, to: number): number {
  const at = (start: number, n: string) =>
    text.slice(start, start + n.length).toLowerCase() === n.toLowerCase() ? start + n.length : to;
  return Math.max(to, ...names.flatMap((n) => [at(from, n), at(to + 1, n)]));
}

/** The systems among `systems` that `text` names, elsewhere than where `aside` says it counts not. */
export function namedIn(text: string, systems: readonly SystemRef[], aside?: Aside): SystemRef[] {
  return systems.filter((s) => {
    const names = namesOf(s);
    const whole: Aside | undefined =
      aside && ((from, to) => aside(from, wholeNameEnd(text, names.map(plain), from, to)));
    const written = names.map((n) => writing(text, n, whole));
    if (written.includes("name")) return true;
    // Folding would read the common word or the date just refused as the name after all.
    const { entry } = s;
    return !!entry && !written.includes("word") && names.some((n) => writesFolded(text, n, entry));
  });
}

const same = (a: SystemRef, b: SystemRef) =>
  a.id || b.id ? a.id === b.id : loosened(a.name) === loosened(b.name);

/**
 * The name to store for a system `text` names: the entry's own, or for a system the catalogue lacks
 * the one the text uses, so that a later reading of the record finds it there again.
 */
export const nameToStore = (s: SystemRef, text: string): string =>
  s.entry?.name ?? namesOf(s).find((n) => writing(text, n) === "name") ?? s.name;

/**
 * The one system a headline names, or undefined when it names none or several. The longest name
 * wins where one is part of another: "IRIS-T SLM" is not the IRIS satellite. Read in its own
 * spelling only: folded, "Morocco" named Morok.
 */
export function headlineSubject(
  headline: string,
  pool: readonly SystemRef[],
): SystemRef | undefined {
  const hits = pool.flatMap((ref) =>
    [...new Set(namesOf(ref))]
      .filter((name) => writing(headline, name) === "name")
      .map((name) => ({ ref, name: plain(name).trim() })),
  );
  const whole = hits.filter(
    (h) => !hits.some((o) => o.name.length > h.name.length && mentions(o.name, h.name)),
  );
  const first = whole[0]?.ref;
  return first && whole.every((h) => same(h.ref, first)) ? first : undefined;
}

/** A post's headline: its first line with words in it. */
export const headlineOf = (post: string): string =>
  post.split("\n").find((line) => /\p{L}/u.test(line)) ?? "";

type DealText = Pick<Procurement, "amount" | "notes" | "customer" | "currency">;

/** The report's own words; empty for a record filed with a label and no quote. */
const quoteOf = (p: DealText) => (p.notes?.includes(":") ? dealQuote(p).quote : "");

/**
 * Whether the headline's one system may stand for a sum whose sentence names none. Not for an aid
 * package, a company's funding round or its own investments, which a report on one system mentions
 * in passing, nor for a record without a quote: of 94 headline links read by hand 14 were wrong, and
 * leaving these out took 9 of them and one right one.
 */
const headlineSpeaksFor = (p: DealText) => {
  if (!quoteOf(p)) return false;
  const kind = dealKind(p);
  return kind === "contract" || kind === "budget" || kind === "unstated" || isProductionFigure(p);
};

/** The systems a deal's quote says it is about, and does not only mention (passing-mention.ts). */
export const dealtIn = (deal: DealText, systems: readonly SystemRef[]): SystemRef[] =>
  namedIn(quoteOf(deal), systems, asideIn(deal));

/**
 * The systems of `systems` a deal belongs to: those its quote is about, else the one its headline is
 * about. `pool` is every system the headline could name, so that one naming two decides nothing.
 */
export function linkedSystems(
  deal: DealText,
  headline: string | undefined,
  systems: readonly SystemRef[],
  pool: readonly SystemRef[],
): { systems: SystemRef[]; linkedBy?: "headline" } {
  const quote = quoteOf(deal);
  const named = dealtIn(deal, systems);
  if (named.length || !headline || !headlineSpeaksFor(deal)) return { systems: named };
  const subject = headlineSubject(headline, pool);
  const linked = subject ? systems.filter((s) => same(s, subject)) : [];
  // A sentence that names another system tells of that one's deal, whatever the headline says.
  if (!linked.length || namedIn(quote, pool).length) return { systems: [] };
  return { systems: linked, linkedBy: "headline" };
}

/**
 * The entry a name written without an id stands for: one of `own`, the deal's other systems, when it
 * is a name of theirs, else the one entry of the catalogue called that. A post writes "APKWS" for the
 * Advanced Precision Kill Weapon System; left unresolved, the two would be rivals in a headline that
 * names one system. Undefined for a name no entry has, and for an alias two entries share.
 */
export function entryNamer(catalog: readonly Drone[]) {
  const byName = new Map<string, Drone>();
  const byAlias = new Map<string, Drone | null>();
  for (const d of catalog) {
    const own = loosened(d.name);
    if (!byName.has(own)) byName.set(own, d);
    for (const key of new Set(catalogNames(d).map(loosened)))
      byAlias.set(key, byAlias.has(key) ? null : d);
  }
  return (name: string, own: readonly SystemRef[] = []): Drone | undefined => {
    const key = loosened(name);
    const linked = own.find((s) => s.entry && namesOf(s).some((n) => loosened(n) === key));
    return linked?.entry ?? byName.get(key) ?? byAlias.get(key) ?? undefined;
  };
}

/** What a stored record's links are read against. */
export interface LinkContext {
  /** The entry a stored id stands for. */
  entryFor: (id: string) => Drone | undefined;
  /** The entry a stored name stands for (`entryNamer`). */
  entryNamed: (name: string, own?: readonly SystemRef[]) => Drone | undefined;
  /** Every system a headline could name. */
  pool: readonly SystemRef[];
  /** The headline of the record's post; undefined when the post's text is not kept. */
  headlineFor: (p: Procurement) => string | undefined;
}

export const linksOf = (p: Procurement): DealLinks => ({
  ...(p.systemIds?.length ? { systemIds: p.systemIds } : {}),
  ...(p.systemNames?.length ? { systemNames: p.systemNames } : {}),
  ...(p.product ? { product: p.product } : {}),
});

/** The record with these links instead of its own. */
export function withLinks(p: Procurement, links: DealLinks, linkedBy?: "headline"): Procurement {
  const { systemIds: _i, systemNames: _n, product: _p, linkedBy: _b, ...rest } = p;
  return {
    ...rest,
    ...(links.systemIds?.length ? { systemIds: links.systemIds } : {}),
    ...(links.systemNames?.length ? { systemNames: links.systemNames } : {}),
    ...(links.product ? { product: links.product } : {}),
    ...(linkedBy ? { linkedBy } : {}),
  };
}

/** What a record's stored ids and names stand for, in the order they are stored. */
function refsOf(p: Procurement, ctx: Pick<LinkContext, "entryFor" | "entryNamed">) {
  const ids = (p.systemIds ?? []).map((id): SystemRef => {
    const entry = ctx.entryFor(id);
    return entry ? entryRef(entry) : { name: id, id };
  });
  const names = (p.systemNames ?? []).map((name): SystemRef => {
    const entry = ctx.entryNamed(name, ids);
    return entry ? entryRef(entry) : { name };
  });
  return { ids, names };
}

/** Whether only its post's headline can say if a record keeps its links: its quote names none. */
export function needsHeadline(
  p: Procurement,
  ctx: Pick<LinkContext, "entryFor" | "entryNamed">,
): boolean {
  if (p.linksKept || !((p.systemIds?.length ?? 0) + (p.systemNames?.length ?? 0))) return false;
  const { ids, names } = refsOf(p, ctx);
  return !dealtIn(p, [...ids, ...names]).length;
}

/**
 * A stored record with the links today's rule gives it, from among those it has: nothing is added.
 * Ids and names were collected separately and do not line up, so each is judged by what it stands
 * for. Undefined when nothing changes, when an analyst put the links back (`linksKept`), and for a
 * quote that names none of them when the post's text is gone, since its headline cannot be read.
 */
export function narrowLinks(p: Procurement, ctx: LinkContext): Procurement | undefined {
  const ids = p.systemIds ?? [];
  const names = p.systemNames ?? [];
  if (p.linksKept || !(ids.length + names.length)) return undefined;
  const { ids: idRefs, names: nameRefs } = refsOf(p, ctx);
  const refs = [...idRefs, ...nameRefs];
  const headline = ctx.headlineFor(p);
  const pool = [...ctx.pool, ...refs.filter((r) => !r.id)];
  const linked = linkedSystems(p, headline, refs, pool);
  if (!linked.systems.length && !headline) return undefined;
  const kept = (ref: SystemRef) => linked.systems.some((s) => same(s, ref));
  const systemIds = ids.filter((_, i) => kept(idRefs[i]!));
  const systemNames = names.filter((_, i) => kept(nameRefs[i]!));
  if (
    systemIds.length === ids.length &&
    systemNames.length === names.length &&
    p.linkedBy === linked.linkedBy
  )
    return undefined;
  const product = p.product === names.join(", ") ? systemNames.join(", ") : p.product;
  return withLinks(p, { systemIds, systemNames, ...(product ? { product } : {}) }, linked.linkedBy);
}
