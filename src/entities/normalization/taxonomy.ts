export interface StoredTaxonomyTerm extends TaxonomyTerm {
  /** `${taxonomy}/${canonicalId}` */
  id: string;
  updatedAt?: string;
  updatedBy?: string;
  /**
   * Aliases the taxonomy loop added (entities/drone/taxonomy-healing.ts), so its recheck and an
   * analyst's undo can take exactly those back. An alias an analyst added is never listed here.
   */
  autoAliases?: string[];
}

/** What an automatic mapping of a candidate rested on, kept on the candidate (taxonomy-healing.ts). */
export interface TaxonomyAuto {
  at: string;
  /** The canonical id the raw term was mapped onto. */
  target: string;
  /** Independent sources whose sentences with the raw term name the target and nothing else. */
  sources: number;
  /** How much of the string's use named a term next to it (TermUse.share); absent before 2026-12-23. */
  share?: number;
  quotes: Array<{ postId: string; passage: string }>;
  /** When the loop last found the mapping still holding. */
  checkedAt?: string;
  /** Set when it was taken back, by the loop's recheck or an analyst's undo. */
  revokedAt?: string;
  revokedReason?: string;
  revokedBy?: "loop" | "analyst";
  /**
   * An analyst's undo is made on the page, which cannot write the ledger; the loop writes its
   * withdrawal event on its next run, clears the ids the mapping filled, and sets this.
   */
  recorded?: boolean;
}

/** Why the drain set a candidate aside (taxonomy-healing.ts). */
export type TaxonomySetAsideReason = "not_stated" | "generic" | "single_source";

export interface TaxonomyCandidate {
  id: string;
  taxonomy: string;
  rawTerm: string;
  status: "candidate" | "mapped" | "promoted" | "rejected";
  resolvedCanonicalId?: string;
  occurrences: number;
  firstSeen: string;
  lastSeen: string;
  sources: Array<{ sourceId?: string; source: string; droneId?: string; seenAt: string }>;
  /** Mapped by the taxonomy loop: what it rested on, and whether it was taken back. */
  auto?: TaxonomyAuto;
  /**
   * Set aside by the drain. Not a rejection: the candidate resolves nothing while it is set aside,
   * comes back when a report from another outlet uses the string ("single_source"), and an analyst
   * can return it at any time.
   */
  setAside?: { at: string; reason: TaxonomySetAsideReason };
  /** Terms an analyst took an automatic mapping of this string away from: never mapped there again. */
  vetoed?: string[];
  /** When the loop last read the archive for it and found nothing settled. */
  checkedAt?: string;
}

export function termId(taxonomy: string, canonicalId: string) {
  return `${taxonomy}/${canonicalId}`;
}

export function storedTerm(
  t: TaxonomyTerm,
  extra?: { updatedAt?: string; updatedBy?: string },
): StoredTaxonomyTerm {
  return { ...t, id: termId(t.taxonomy, t.canonicalId), ...extra };
}

export interface TaxonomyTerm {
  taxonomy: string;
  canonicalId: string;
  label: string;
  parentId?: string;
  aliases: string[];
  status: "active" | "rejected" | "candidate";
  origin: "seed" | "db";
}

export interface TermResolution {
  canonicalId?: string;
  confidence: number;
  ambiguous?: boolean;
}

const term = (
  taxonomy: string,
  canonicalId: string,
  label: string,
  aliases: string[],
  parentId?: string,
): TaxonomyTerm => ({
  taxonomy,
  canonicalId,
  label,
  aliases,
  status: "active",
  origin: "seed",
  ...(parentId ? { parentId } : {}),
});

/**
 * The propulsion lexicon: what a report calls a power plant, in English, Ukrainian and Russian,
 * folded to the entry it names. Case, hyphens and punctuation do not matter (aliasAppears), and an
 * alias ending in `*` is a stem for an inflected word ("твердопаливн*"). A string that names no
 * power plant ("Unknown", a manufacturer, a chassis) matches nothing and stays as written.
 */
export const PROPULSION_TERMS: TaxonomyTerm[] = [
  term("propulsion", "electric", "Electric", [
    "bldc",
    "battery",
    "batteries",
    "brushed",
    "electric motor",
    "electric*",
    "evtol",
    "електр*",
    "электр*",
    "акумулятор*",
    "аккумулятор*",
    "батаре*",
  ]),
  term("propulsion", "piston", "Piston", [
    "2-stroke",
    "4-stroke",
    "two-stroke",
    "four-stroke",
    "md-550",
    "mado",
    "ice",
    "piston engine",
    "internal combustion",
    "combustion engine",
    "petrol",
    "gasoline",
    "diesel",
    "поршнев*",
    "двс",
    "двотакт*",
    "двухтакт*",
    "бензин*",
    "дизел*",
    "внутрішнього згоряння",
    "внутреннего сгорания",
  ]),
  term("propulsion", "turbojet", "Turbojet", [
    "turbo jet",
    "jet engine",
    "micro turbojet",
    "jet",
    "jet powered",
    "reactive",
    "турбореактив*",
    "реактивн*",
    "мікротурбін*",
    "микротурбин*",
  ]),
  term("propulsion", "turbofan", "Turbofan", ["turbo fan", "турбовентилятор*"]),
  term("propulsion", "turboprop", "Turboprop", ["turbo prop", "турбогвинтов*", "турбовинтов*"]),
  term("propulsion", "turboshaft", "Turboshaft", [
    "turbo shaft",
    "microturboshaft",
    "turbine",
    "турбовал*",
  ]),
  term("propulsion", "ramjet", "Ramjet", ["scramjet", "прямоточн*"]),
  term("propulsion", "rocket", "Rocket", [
    "rocket-assist",
    "rocket assist",
    "solid fuel",
    "rocket motor",
    "rocket booster",
    "твердопаливн*",
    "твердотопливн*",
    "ракетн*",
    "прискорювач*",
    "ускорител*",
  ]),
  term("propulsion", "hybrid", "Hybrid", ["hybrid-electric", "гібридн*", "гибридн*"]),
  term("propulsion", "waterjet", "Waterjet", [
    "water jet*",
    "hydrojet*",
    "pumpjet*",
    "водомет*",
    "водометн*",
  ]),
  term("propulsion", "outboard", "Outboard", ["outboard motor"]),
  term("propulsion", "unpowered-glide", "Unpowered glide", ["glider", "unpowered"]),
];

/**
 * When a report names two power plants and one of them is the system around the other, the
 * system wins: "hybrid (electric + internal combustion)" is a hybrid, a scramjet's rocket booster
 * leaves a ramjet. Two that nothing ranks stay ambiguous ("jet and rocket").
 */
const PROPULSION_OVER: Readonly<Record<string, readonly string[]>> = {
  hybrid: ["electric", "piston", "turbojet", "turboprop", "turbofan"],
  ramjet: ["rocket", "turbojet"],
  turboshaft: ["turbojet"],
  waterjet: ["electric", "piston", "turbojet"],
};

/**
 * Strings that carry a power-plant word but do not name the vehicle's propulsion: an airframe
 * ("business jet-based"), a missile part ("thermal battery"), a structure ("hybrid structure").
 */
const NOT_PROPULSION = ["business jet", "commercial jet", "thermal battery", "hybrid structure"];

/** How the vehicle is installed. Separate from the propulsion family so "electric" and "tracked" both stay filterable. */
export const INSTALLATION_TERMS: TaxonomyTerm[] = [
  term("installation", "tracked", "Tracked", ["tracks", "electric tracked"]),
  term("installation", "wheeled", "Wheeled", ["wheels"]),
  term("installation", "multirotor", "Multirotor", ["multi-rotor", "multicopter"]),
  term("installation", "quadrotor", "Quadrotor", ["quadcopter", "quad"], "multirotor"),
  term("installation", "fixed-wing", "Fixed wing", ["fixed wing"]),
  term("installation", "delta-wing", "Delta wing", ["delta wing"], "fixed-wing"),
  term("installation", "flying-wing", "Flying wing", ["flying wing"], "fixed-wing"),
  term("installation", "pusher", "Pusher", ["pusher propeller"]),
  term("installation", "tractor", "Tractor", ["tractor propeller"]),
  term("installation", "vtol", "VTOL", ["vertical takeoff"]),
  term("installation", "tiltrotor", "Tiltrotor", ["tilt-rotor"], "vtol"),
  term("installation", "helicopter", "Helicopter", ["single-rotor"]),
  term("installation", "tracked-sam", "Tracked SAM", [
    "tracked air defence",
    "tracked air defense",
  ]),
  term("installation", "wheeled-sam", "Wheeled SAM", ["wheeled air defence", "truck-mounted sam"]),
  term("installation", "vehicle-dome", "Vehicle dome", ["jammer dome", "vehicle-mounted jammer"]),
  term("installation", "handheld-gun", "Handheld gun", ["anti-drone gun", "anti-drone rifle"]),
  term("installation", "man-portable", "Man-portable", ["manpack", "backpack", "trench"]),
  term("installation", "mast-mounted", "Mast-mounted", ["mast"]),
];

export const PROTOCOL_TERMS: TaxonomyTerm[] = [
  term("protocol", "expresslrs", "ExpressLRS", ["ELRS", "Express LRS"]),
  term("protocol", "crossfire", "Crossfire", ["TBS Crossfire"]),
  term("protocol", "tbs", "TBS", []),
  term("protocol", "ocusync", "OcuSync", []),
  term("protocol", "gps-l1", "GPS L1", ["GPS L1"]),
  term("protocol", "gps-l2", "GPS L2", ["GPS L2"]),
  term("protocol", "gps-l5", "GPS L5", ["GPS L5"]),
  term("protocol", "gps", "GPS", []),
  term("protocol", "glonass", "GLONASS", ["ГЛОНАСС"]),
  term("protocol", "galileo", "Galileo", []),
  term("protocol", "starlink", "Starlink", []),
  term("protocol", "crpa", "CRPA", ["Kometa", "Kometa-M"]),
];

export const SEEDED_TERMS: TaxonomyTerm[] = [
  ...PROPULSION_TERMS,
  ...INSTALLATION_TERMS,
  ...PROTOCOL_TERMS,
];

/** A name without case, spaces and punctuation, which matching ignores too (aliasAppears). */
const nameKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The lexicon in force: the stored terms and the built-in ones, merged by term id. Everything a
 * stored term says wins (its label, its status, so a rejected term stays rejected), and it also gets
 * the built-in names it lacks: the store holds the names as they were when it was seeded, and one
 * added in code since would otherwise never be read.
 *
 * A built-in name filed on another stored term leaves its built-in one, also when the store holds it
 * there: a name on two terms names neither. A name the taxonomy loop added that has since become
 * built in is no longer the loop's to take back, so it leaves `autoAliases`.
 */
export function lexiconOf(stored: readonly StoredTaxonomyTerm[]): StoredTaxonomyTerm[] {
  // A stem ("електр*") is another name than the word without its star.
  const key = (name: string) => nameKey(name) + (name.trim().endsWith("*") ? "*" : "");
  const namesOf = (t: TaxonomyTerm) => [t.canonicalId, t.label, ...t.aliases].map(key);
  const seeds = SEEDED_TERMS.map((t) => storedTerm(t));
  const builtIn = new Map(seeds.map((t) => [t.id, new Set(namesOf(t))]));
  /** Names filed on a stored term that the code does not give it, as `taxonomy/name`. */
  const filed = new Set(
    stored
      .filter((t) => t.status === "active")
      .flatMap((t) =>
        namesOf(t)
          .filter((n) => !builtIn.get(t.id)?.has(n))
          .map((n) => termId(t.taxonomy, n)),
      ),
  );
  const byId = new Map(stored.map((t) => [t.id, t]));
  for (const seed of seeds) {
    const own = byId.get(seed.id);
    const has = new Set((own?.aliases ?? []).map(key));
    const mine = (name: string) => builtIn.get(seed.id)!.has(key(name));
    const elsewhere = (name: string) => filed.has(termId(seed.taxonomy, key(name)));
    const autoAliases = own?.autoAliases?.filter((a) => !mine(a));
    byId.set(seed.id, {
      ...(own ?? seed),
      aliases: [
        ...(own?.aliases ?? []).filter((a) => !(mine(a) && elsewhere(a))),
        ...seed.aliases.filter((a) => !has.has(key(a)) && !elsewhere(a)),
      ],
      ...(autoAliases ? { autoAliases } : {}),
    });
  }
  return [...byId.values()];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * What a report writes when it gives no power plant at all. Not a term, so it is never a candidate
 * (apply.ts) and the drain sets stored ones aside.
 */
const NOT_STATED =
  /^(?:unknown\b.*|n\/?a|none|-+|\?+|not (?:specified|stated|mentioned|given|disclosed|known|reported)|unspecified|undisclosed|не указан\S*|не уточн\S*|не вказан\S*|невідом\S*|неизвест\S*)$/iu;

export const notStated = (raw: string): boolean =>
  NOT_STATED.test(raw.trim().replace(/[.()]/g, ""));

/** Whether `alias` appears in `raw` the way a lexicon alias does (aliasAppears). */
export const termAppears = (raw: string, alias: string): boolean => aliasAppears(raw, alias);

/** Where `alias` appears in `raw`, as [start, end) ranges, matched the way aliasAppears matches. */
export function termRanges(raw: string, alias: string): Array<[number, number]> {
  const pattern = aliasPattern(alias, "giu");
  if (!pattern) return [];
  return [...raw.matchAll(pattern)].map((m) => [m.index, m.index + m[0].length]);
}

function aliasPattern(alias: string, flags: string): RegExp | null {
  // A trailing "*" makes the last word a stem: "\u0442\u0432\u0435\u0440\u0434\u043e\u043f\u0430\u043b\u0438\u0432\u043d*" reads "\u0442\u0432\u0435\u0440\u0434\u043e\u043f\u0430\u043b\u0438\u0432\u043d\u0438\u0439".
  const stem = alias.trim().endsWith("*");
  const parts = alias
    .trim()
    .split(/[^a-z0-9\u0400-\u04ff]+/i)
    .filter((p) => p.length > 0);
  if (!parts.length) return null;
  const body = parts.map(escapeRegExp).join("[^a-z0-9\\u0400-\\u04ff]*");
  const end = stem ? "" : "(?![\\p{L}\\p{N}])";
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}${end}`, flags);
}

/** Match an alias even when spaces or hyphens differ ("Express LRS" / "ExpressLRS"). */
function aliasAppears(raw: string, alias: string): boolean {
  return aliasPattern(alias, "iu")?.test(raw) ?? false;
}

function active(terms: readonly TaxonomyTerm[], taxonomy: string): TaxonomyTerm[] {
  return terms.filter((t) => t.taxonomy === taxonomy && t.status === "active");
}

/** Every canonical id whose alias appears in the text. A broader id is dropped when a more specific one also matched. */
export function matchTerms(
  raw: string,
  taxonomy: string,
  terms: readonly TaxonomyTerm[],
): string[] {
  const ids: string[] = [];
  for (const t of active(terms, taxonomy)) {
    const names = [t.canonicalId, t.label, ...t.aliases];
    if (names.some((alias) => aliasAppears(raw, alias)) && !ids.includes(t.canonicalId))
      ids.push(t.canonicalId);
  }
  return ids.filter((id) => !ids.some((other) => other !== id && other.startsWith(`${id}-`)));
}

function propulsionMatches(text: string, terms: readonly TaxonomyTerm[]): string[] {
  const low = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
  if (NOT_PROPULSION.some((p) => low.includes(p))) return [];
  const ids = matchTerms(text, "propulsion", terms);
  return ids.filter((id) => !ids.some((o) => PROPULSION_OVER[o]?.includes(id)));
}

/**
 * Resolve one raw label to a single canonical id.
 * Two different ids → no winner. No match → no canonical id (the caller records a candidate).
 */
export function effectivePropulsionId(
  d: { propulsion: string; propulsionId?: string },
  terms: readonly TaxonomyTerm[] = SEEDED_TERMS,
): string | undefined {
  return d.propulsionId ?? resolveTerm(d.propulsion, "propulsion", terms).canonicalId;
}

/** The propulsion entry a raw string names, or nothing: "Unknown" and a manufacturer's name name none. */
export function propulsionIdFor(
  raw: string | undefined,
  terms: readonly TaxonomyTerm[] = SEEDED_TERMS,
): string | undefined {
  return raw ? resolveTerm(raw, "propulsion", terms).canonicalId : undefined;
}

export function effectiveInstallationId(
  d: { installation?: string; installationId?: string },
  terms: readonly TaxonomyTerm[] = SEEDED_TERMS,
): string | undefined {
  if (d.installationId) return d.installationId;
  const raw = d.installation?.trim();
  if (!raw) return undefined;
  return resolveTerm(raw, "installation", terms).canonicalId;
}

export function resolveTerm(
  raw: string,
  taxonomy: string,
  terms: readonly TaxonomyTerm[],
): TermResolution {
  const text = raw.trim();
  if (!text) return { confidence: 0 };
  // A string that is itself a term's name is that term, whatever words of other terms are in it:
  // "jet-powered" filed under Rocket stays there although "jet" is a name of Turbojet.
  const whole = active(terms, taxonomy).filter((t) =>
    [t.canonicalId, t.label, ...t.aliases].some((name) => nameKey(name) === nameKey(text)),
  );
  if (whole.length === 1) return { canonicalId: whole[0]!.canonicalId, confidence: 1 };
  const ids =
    taxonomy === "propulsion" ? propulsionMatches(text, terms) : matchTerms(text, taxonomy, terms);
  if (ids.length === 1) return { canonicalId: ids[0]!, confidence: 0.8 };
  if (ids.length > 1) return { confidence: 0.5, ambiguous: true };
  return { confidence: 0 };
}
