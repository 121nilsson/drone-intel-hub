import { mentionsName, phoneticKey } from "@/entities/drone/name-key";
import { fold } from "@/entities/drone/verification-evidence";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { canonicalUnitForSemantic } from "@/entities/normalization/semantic";
import { convert } from "@/entities/normalization/units";
import { numbersClose } from "./compare";
import type { EvalFixture } from "./evaluation-types";

/**
 * External answers (loop `evaluation:external`): a catalogue figure that Wikidata also states
 * becomes a known answer the probes grade the chain against. Pure; the fetching and the writing are
 * in external-answers.server.ts.
 *
 * What comes from where, so the answer is not the catalogue grading itself (AGENTS.md principle 7):
 *  - the value and its unit: Wikidata's statement, converted to the semantic's canonical unit;
 *  - the system: a name Wikidata and the catalogue entry both answer to, as the post writes it;
 *  - the post: one whose claim quotes the figure, with the quote found in the post's own text.
 * The catalogue's claim only points at the post. No verdict is read, except an analyst's rejection
 * of that claim, which keeps the post out: the analyst outranks every automated reading.
 *
 * Matching is deterministic and conservative: a name key of at least four characters shared by the
 * Wikidata item and exactly one catalogue entry, the item a drone or counter-drone class (directly
 * at any depth when the search found the item, else up to three superclass steps), and, where both name a manufacturer, the two agreeing. A
 * statement is used only when it is the single value of its best rank, carries no qualifier and
 * has a unit this module converts.
 */

export const EXTERNAL_ANSWER_PREFIX = "external-wikidata-";
export const EXTERNAL_ACTOR = "evaluation:external";
export const EXTERNAL_TARGET = "eval_corpus";
export const WIKIDATA_ITEM_URL = "https://www.wikidata.org/wiki/";

export interface WikidataProperty {
  id: string;
  label: string;
  /**
   * The one catalogue semantic this property states. One, so the attribute an answer expects is
   * Wikidata's and never the key the extractor happened to file a claim under: "mass" (empty,
   * launch or take-off?) and a ceiling that could be two keys are left out for that reason.
   */
  semantic: string;
}

export const WIKIDATA_PROPERTIES: readonly WikidataProperty[] = [
  { id: "P2073", label: "vehicle range", semantic: "range.max" },
  { id: "P2052", label: "speed", semantic: "speed.max" },
  { id: "P2217", label: "cruise speed", semantic: "speed.cruise" },
  { id: "P2254", label: "maximum operating altitude", semantic: "altitude.max" },
  { id: "P4519", label: "payload mass", semantic: "payload.capacity" },
  { id: "P2050", label: "wingspan", semantic: "dimension.wingspan" },
  { id: "P2043", label: "length", semantic: "dimension.length" },
  { id: "P2048", label: "height", semantic: "dimension.height" },
  { id: "P2049", label: "width", semantic: "dimension.width" },
  { id: "P2386", label: "diameter", semantic: "dimension.diameter" },
];

const PROPERTY = new Map(WIKIDATA_PROPERTIES.map((p) => [p.id, p]));
export const propertyLabel = (id: string) => PROPERTY.get(id)?.label ?? id;

/** Wikidata unit items and the unit tokens of entities/normalization/units.ts. */
export const WIKIDATA_UNITS: Readonly<Record<string, string>> = {
  Q11573: "m",
  Q174728: "cm",
  Q174789: "mm",
  Q828224: "km",
  Q3710: "ft",
  Q218593: "in",
  Q253276: "mi",
  Q93318: "nmi",
  Q11570: "kg",
  Q41803: "g",
  Q191118: "t",
  Q100995: "lb",
  Q180154: "km/h",
  Q182429: "m/s",
  Q128822: "kn",
  Q211256: "mph",
};

/**
 * The classes an item must be an instance or subclass of (directly or through up to
 * `CLASS_DEPTH` superclass steps): unmanned aerial, surface, ground and underwater vehicles,
 * loitering munitions, and the counter-drone systems the catalogue also files.
 */
export const DRONE_CLASSES: ReadonlySet<string> = new Set([
  "Q484000", // unmanned aerial vehicle
  "Q15832656", // loitering munition
  "Q4419860", // unmanned surface vehicle
  "Q2031473", // unmanned ground vehicle
  "Q2496586", // unmanned underwater vehicle
  "Q25492593", // counter unmanned air system
  "Q142107948", // electronic warfare system
  "Q102068149", // air defense weapon
  "Q109924081", // surface-to-air missile system
  "Q1428849", // self-propelled anti-aircraft weapon
]);
export const CLASS_DEPTH = 3;

/** A name key shorter than this matches too much to tie an item to an entry by itself. */
export const MIN_NAME_KEY = 4;
/** Posts kept per item: enough to probe a system, not so many that one system fills the probes. */
export const POSTS_PER_ITEM = 3;

// ---------------------------------------------------------------------------------------------
// Wikidata items, as the loop reads them
// ---------------------------------------------------------------------------------------------

export interface WikidataFigure {
  property: string;
  amount: number;
  /** Unit token (units.ts). */
  unit: string;
  /** Whether the statement cites a reference. Shown, not required. */
  referenced: boolean;
}

export interface WikidataItem {
  id: string;
  label: string;
  /** Labels and aliases in the languages read. */
  names: string[];
  /** P31 and P279 values. */
  classes: string[];
  /** P176 values (item ids). */
  manufacturers: string[];
  /** One per property, where the property has a single usable value. */
  figures: WikidataFigure[];
  /** Properties read but left out, with why ("2 values", "qualified", "unit Q…"). */
  skipped: { property: string; why: string }[];
}

type Json = Record<string, unknown>;
const obj = (x: unknown): Json => (x && typeof x === "object" ? (x as Json) : {});
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const str = (x: unknown): string | undefined => (typeof x === "string" ? x : undefined);

const itemIdOf = (snak: Json): string | undefined =>
  str(obj(obj(snak["datavalue"])["value"])["id"]);

/** The statements of a property that count: the preferred ones if any, else the normal ones. */
function bestRank(statements: unknown[]): Json[] {
  const all = statements.map(obj).filter((s) => s["rank"] !== "deprecated");
  const preferred = all.filter((s) => s["rank"] === "preferred");
  return preferred.length ? preferred : all;
}

const itemValues = (claims: Json, property: string): string[] =>
  bestRank(arr(claims[property])).flatMap((s) => {
    const id = itemIdOf(obj(s["mainsnak"]));
    return id ? [id] : [];
  });

/** Parse one entity of a `wbgetentities` answer. Undefined for a missing or redirected item. */
export function parseWikidataEntity(raw: unknown): WikidataItem | undefined {
  const e = obj(raw);
  const id = str(e["id"]);
  if (!id || "missing" in e || e["redirects"]) return undefined;
  const labels = Object.values(obj(e["labels"])).flatMap((l) => {
    const v = str(obj(l)["value"]);
    return v ? [v] : [];
  });
  const aliases = Object.values(obj(e["aliases"])).flatMap((list) =>
    arr(list).flatMap((a) => {
      const v = str(obj(a)["value"]);
      return v ? [v] : [];
    }),
  );
  const claims = obj(e["claims"]);
  const figures: WikidataFigure[] = [];
  const skipped: WikidataItem["skipped"] = [];
  for (const p of WIKIDATA_PROPERTIES) {
    const statements = bestRank(arr(claims[p.id]));
    if (!statements.length) continue;
    const read: WikidataFigure[] = [];
    let why: string | undefined;
    for (const s of statements) {
      if (Object.keys(obj(s["qualifiers"])).length) {
        why = "qualified";
        break;
      }
      const snak = obj(s["mainsnak"]);
      if (snak["snaktype"] !== "value") {
        why = "no value";
        break;
      }
      const v = obj(obj(snak["datavalue"])["value"]);
      const amount = Number(str(v["amount"]));
      const unitUrl = str(v["unit"]) ?? "1";
      const unitItem = unitUrl.split("/").pop() ?? "";
      const unit = WIKIDATA_UNITS[unitItem];
      if (!unit) {
        why = `unit ${unitItem === "1" ? "none" : unitItem}`;
        break;
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        why = "not a positive amount";
        break;
      }
      read.push({ property: p.id, amount, unit, referenced: arr(s["references"]).length > 0 });
    }
    if (why) {
      skipped.push({ property: p.id, why });
      continue;
    }
    const first = read[0]!;
    const distinct = read.filter(
      (f) => !numbersClose(convert(f.amount, f.unit, first.unit) ?? Number.NaN, first.amount),
    ).length;
    if (distinct) {
      skipped.push({ property: p.id, why: `${read.length} values` });
      continue;
    }
    figures.push({ ...first, referenced: read.some((f) => f.referenced) });
  }
  const label = str(obj(obj(e["labels"])["en"])["value"]) ?? labels[0] ?? id;
  return {
    id,
    label,
    names: [...new Set([...labels, ...aliases])],
    classes: [...new Set([...itemValues(claims, "P31"), ...itemValues(claims, "P279")])],
    manufacturers: [...new Set(itemValues(claims, "P176"))],
    figures,
    skipped,
  };
}

/** The P279 values of a class item, for walking up to DRONE_CLASSES. */
export function superclassesOf(raw: unknown): string[] {
  return itemValues(obj(obj(raw)["claims"]), "P279");
}

/**
 * Whether an item is a drone or counter-drone class, given what is known of the superclasses
 * (`parents`: class id -> its P279 values; a class not in the map is unknown and not followed).
 */
export function isDroneClass(
  classes: readonly string[],
  parents: ReadonlyMap<string, readonly string[]>,
  depth = CLASS_DEPTH,
): boolean {
  let frontier = [...classes];
  const seen = new Set<string>();
  for (let step = 0; step <= depth && frontier.length; step++) {
    if (frontier.some((c) => DRONE_CLASSES.has(c))) return true;
    for (const c of frontier) seen.add(c);
    frontier = frontier.flatMap((c) => parents.get(c) ?? []).filter((c) => !seen.has(c));
  }
  return false;
}

/** The classes still to be read to decide `isDroneClass` one step further. */
export function unknownClasses(
  classes: readonly string[],
  parents: ReadonlyMap<string, readonly string[]>,
  depth = CLASS_DEPTH,
): string[] {
  const out = new Set<string>();
  let frontier = [...classes];
  const seen = new Set<string>();
  for (let step = 0; step < depth && frontier.length; step++) {
    if (frontier.some((c) => DRONE_CLASSES.has(c))) return [];
    for (const c of frontier) {
      seen.add(c);
      if (!parents.has(c)) out.add(c);
    }
    frontier = frontier.flatMap((c) => parents.get(c) ?? []).filter((c) => !seen.has(c));
  }
  return [...out];
}

// ---------------------------------------------------------------------------------------------
// Matching an item to a catalogue entry
// ---------------------------------------------------------------------------------------------

const keyLength = (k: string) => k.replace(/[^\p{L}\p{N}]/gu, "").length;

/** The names an entry answers to: its name, its Cyrillic spelling and its verified aliases. */
export const entryNames = (d: Pick<Drone, "name" | "cyrillic" | "aliases">): string[] =>
  [d.name, d.cyrillic ?? "", ...(d.aliases ?? [])].filter((n) => n.trim());

/** Name key -> the entries that answer to it, over the whole catalogue. */
export function nameIndex(catalogue: readonly Drone[]): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const d of catalogue)
    for (const n of entryNames(d)) {
      const k = phoneticKey(n);
      if (keyLength(k) < MIN_NAME_KEY) continue;
      let ids = index.get(k);
      if (!ids) index.set(k, (ids = new Set()));
      ids.add(d.id);
    }
  return index;
}

/** Words a company name carries that say nothing about which company it is. */
const COMPANY_WORDS = new Set(
  [
    "aerospace",
    "aviation",
    "aircraft",
    "company",
    "corporation",
    "corp",
    "defence",
    "defense",
    "group",
    "industries",
    "industry",
    "industrial",
    "systems",
    "system",
    "technologies",
    "technology",
    "tech",
    "limited",
    "ltd",
    "inc",
    "llc",
    "jsc",
    "ojsc",
    "manufacturing",
    "design",
    "bureau",
    "engineering",
    "international",
    "holding",
    "state",
    "the",
    "and",
  ].map((w) => phoneticKey(w)),
);

const companyWords = (s: string) =>
  new Set(
    s
      .split(/[^\p{L}\p{N}]+/u)
      .map((w) => phoneticKey(w))
      .filter((w) => w.length >= 3 && !COMPANY_WORDS.has(w)),
  );

/** Whether two company names share a distinctive word ("Baykar" / "Baykar Technologies"). */
export function sameMaker(a: string, b: string): boolean {
  const wa = companyWords(a);
  return [...companyWords(b)].some((w) => wa.has(w));
}

export type MatchResult =
  { matched: true; drone: Drone; keys: string[] } | { matched: false; why: string };

/**
 * The one catalogue entry a Wikidata item is, or why there is none. `makerLabels` are the labels
 * of the item's P176 values; `droneClass` is isDroneClass of its classes.
 */
export function matchItem(
  item: WikidataItem,
  catalogue: ReadonlyMap<string, Drone>,
  index: ReadonlyMap<string, ReadonlySet<string>>,
  makerLabels: readonly string[],
  droneClass: boolean,
): MatchResult {
  if (!droneClass) return { matched: false, why: "not a drone or counter-drone class" };
  const byEntry = new Map<string, string[]>();
  for (const n of item.names) {
    const k = phoneticKey(n);
    if (keyLength(k) < MIN_NAME_KEY) continue;
    for (const id of index.get(k) ?? []) {
      const keys = byEntry.get(id) ?? [];
      if (!keys.includes(k)) keys.push(k);
      byEntry.set(id, keys);
    }
  }
  if (byEntry.size === 0) return { matched: false, why: "no catalogue entry has its name" };
  if (byEntry.size > 1)
    return { matched: false, why: `its names are ${byEntry.size} catalogue entries'` };
  const [[id, keys]] = [...byEntry] as [[string, string[]]];
  const drone = catalogue.get(id);
  if (!drone) return { matched: false, why: "the entry is not in the catalogue" };
  const maker = drone.manufacturer?.trim();
  if (maker && makerLabels.length && !makerLabels.some((l) => sameMaker(maker, l)))
    return {
      matched: false,
      why: `manufacturer differs (${maker} / ${makerLabels.join(", ")})`,
    };
  return { matched: true, drone, keys };
}

// ---------------------------------------------------------------------------------------------
// From a matched item to known answers
// ---------------------------------------------------------------------------------------------

/** One figure of a known answer: Wikidata's statement in the semantic's canonical unit. */
export interface ExternalEntry {
  property: string;
  semantic: string;
  /** Canonical value and unit, as the probe expects them. */
  value: number;
  unit: string;
  /** As Wikidata states it. */
  amount: number;
  statedUnit: string;
  referenced: boolean;
}

/** What an external fixture carries beside the EvalFixture fields. */
export interface ExternalProvenance {
  source: "wikidata";
  item: string;
  itemLabel: string;
  droneId: string;
  droneName: string;
  postId: string;
  entries: ExternalEntry[];
}

export interface ExternalFixture extends EvalFixture {
  external: ExternalProvenance;
}

/** The identity of an answer apart from its figures: an owner's undo blocks the pair for good. */
export const pairKey = (item: string, postId: string) => `${item}|${postId}`;

/** A short stable hash, so a changed set of figures is a new answer and not a rewrite. */
function hash8(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * The answer's id: the item, a hash of the post id and a hash of its figures. The post id itself
 * stays in the fixture body: a web post's id is a URL, which would make the id too long to undo
 * and could carry a "~", which the probes read as a variant's mark.
 */
export function externalFixtureId(item: string, postId: string, entries: readonly ExternalEntry[]) {
  const sig = entries
    .map((e) => `${e.semantic}=${e.value}${e.unit}`)
    .sort()
    .join(";");
  return `${EXTERNAL_ANSWER_PREFIX}${item}-${hash8(postId)}${hash8(`~${postId}`)}-${hash8(sig)}`;
}

/** Wikidata's figure in the canonical unit of `semantic`, or undefined when it does not convert. */
export function canonicalFigure(
  f: Pick<WikidataFigure, "amount" | "unit">,
  semantic: string,
): { value: number; unit: string } | undefined {
  const unit = canonicalUnitForSemantic(semantic);
  if (!unit) return undefined;
  const value = convert(f.amount, f.unit, unit);
  return value === undefined ? undefined : { value, unit };
}

/** A claim that may point at a post: from a post, quoting a figure, not rejected by an analyst. */
const pointsAtPost = (c: SpecClaim): c is SpecClaim & { sourceId: string; evidence: string } =>
  !!c.sourceId &&
  !!c.evidence?.trim() &&
  /\p{N}/u.test(c.evidence) &&
  c.review?.verdict !== "rejected";

export interface PostPointer {
  postId: string;
  source: string;
  evidence: string;
  entry: ExternalEntry;
}

/** The claims of `drone` whose figure Wikidata's item also states, by the post they quote. */
export function pointers(drone: Drone, item: WikidataItem): PostPointer[] {
  const out: PostPointer[] = [];
  for (const f of item.figures) {
    const p = PROPERTY.get(f.property);
    if (!p) continue;
    for (const spec of drone.specs) {
      const semantic = spec.semantic ?? spec.key;
      if (p.semantic !== semantic) continue;
      const want = canonicalFigure(f, semantic);
      if (!want) continue;
      for (const c of spec.claims) {
        if (!pointsAtPost(c)) continue;
        const n = c.normalized;
        if (n?.canonicalValue === undefined || n.canonicalUnit !== want.unit) continue;
        if (!numbersClose(n.canonicalValue, want.value)) continue;
        out.push({
          postId: c.sourceId,
          source: c.source,
          evidence: c.evidence,
          entry: {
            property: f.property,
            semantic,
            value: want.value,
            unit: want.unit,
            amount: f.amount,
            statedUnit: f.unit,
            referenced: f.referenced,
          },
        });
      }
    }
  }
  return out;
}

/**
 * The known answers one matched item gives: per post (at most `limit`, lowest ids first, posts in
 * `skip` left out), the figures whose quote is in the post's text, and a name both sides answer to
 * that the post writes. A post with neither is left out. `texts` maps post id to its text (absent:
 * not archived).
 */
export function planFixtures(
  item: WikidataItem,
  drone: Drone,
  keys: readonly string[],
  texts: ReadonlyMap<string, string>,
  opts: { skip?: ReadonlySet<string>; limit?: number } = {},
): ExternalFixture[] {
  const limit = opts.limit ?? POSTS_PER_ITEM;
  const byPost = new Map<string, PostPointer[]>();
  for (const p of pointers(drone, item)) {
    const list = byPost.get(p.postId) ?? [];
    list.push(p);
    byPost.set(p.postId, list);
  }
  const keySet = new Set(keys);
  const names = entryNames(drone).filter((n) => keySet.has(phoneticKey(n)));
  const out: ExternalFixture[] = [];
  for (const postId of [...byPost.keys()].sort()) {
    if (out.length >= limit) break;
    if (opts.skip?.has(postId)) continue;
    const text = texts.get(postId);
    if (!text) continue;
    const name = names.find((n) => mentionsName(text, n));
    if (!name) continue;
    const hay = fold(text);
    // One figure per property, however many claims of the post give it.
    const entries = new Map<string, ExternalEntry>();
    let source = "";
    for (const p of byPost.get(postId)!) {
      if (!hay.includes(fold(p.evidence))) continue;
      if (!entries.has(p.entry.property)) entries.set(p.entry.property, p.entry);
      source ||= p.source;
    }
    if (!entries.size) continue;
    const list = [...entries.values()].sort((a, b) => a.semantic.localeCompare(b.semantic));
    out.push({
      id: externalFixtureId(item.id, postId, list),
      source,
      text,
      expect: list.map((e) => ({ semantic: e.semantic, value: e.value, unit: e.unit })),
      expectNames: [name],
      status: "approved",
      external: {
        source: "wikidata",
        item: item.id,
        itemLabel: item.label,
        droneId: drone.id,
        droneName: drone.name,
        postId,
        entries: list,
      },
    });
  }
  return out;
}

/**
 * Whether a stored answer still holds against the item as read now: every figure still stated with
 * the same value. `undefined` item: missing or redirected on Wikidata. The match itself is checked
 * by the caller (matchItem).
 */
export function stillStated(
  fx: ExternalFixture,
  item: WikidataItem | undefined,
): { holds: true } | { holds: false; why: string } {
  if (!item)
    return { holds: false, why: `${fx.external.item} is missing or redirected on Wikidata` };
  for (const e of fx.external.entries) {
    const f = item.figures.find((x) => x.property === e.property);
    if (!f) {
      const skip = item.skipped.find((s) => s.property === e.property);
      return {
        holds: false,
        why: `Wikidata no longer gives a single ${propertyLabel(e.property)}${skip ? ` (${skip.why})` : ""}`,
      };
    }
    const now = canonicalFigure(f, e.semantic);
    if (!now || !numbersClose(now.value, e.value))
      return {
        holds: false,
        why: `Wikidata's ${propertyLabel(e.property)} is now ${f.amount} ${f.unit}, not ${e.amount} ${e.statedUnit}`,
      };
  }
  return { holds: true };
}

/**
 * Whether an analyst rejected a claim from the answer's post that gives one of its figures: the
 * analyst outranks the automated reading, so the post stops being a known answer.
 */
export function analystRejected(drone: Drone | undefined, fx: ExternalFixture): boolean {
  if (!drone) return false;
  const semantics = new Set(fx.external.entries.map((e) => e.semantic));
  return drone.specs.some(
    (s) =>
      semantics.has(s.semantic ?? s.key) &&
      s.claims.some((c) => c.sourceId === fx.external.postId && c.review?.verdict === "rejected"),
  );
}

/** "range.max = 150 km (Wikidata P2073: 150 km)" */
export const describeEntry = (e: ExternalEntry) =>
  `${e.semantic} = ${e.value} ${e.unit} (${propertyLabel(e.property)} ${e.property}: ${e.amount} ${e.statedUnit}${e.referenced ? ", referenced" : ""})`;

export function isExternalFixture(x: unknown): x is ExternalFixture {
  const e = obj(obj(x)["external"]);
  return (
    e["source"] === "wikidata" &&
    typeof e["item"] === "string" &&
    typeof e["postId"] === "string" &&
    Array.isArray(e["entries"])
  );
}
