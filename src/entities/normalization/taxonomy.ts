export interface StoredTaxonomyTerm extends TaxonomyTerm {
  /** `${taxonomy}/${canonicalId}` */
  id: string;
  updatedAt?: string;
  updatedBy?: string;
}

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

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Match an alias even when spaces or hyphens differ ("Express LRS" / "ExpressLRS"). */
function aliasAppears(raw: string, alias: string): boolean {
  // A trailing "*" makes the last word a stem: "\u0442\u0432\u0435\u0440\u0434\u043e\u043f\u0430\u043b\u0438\u0432\u043d*" reads "\u0442\u0432\u0435\u0440\u0434\u043e\u043f\u0430\u043b\u0438\u0432\u043d\u0438\u0439".
  const stem = alias.trim().endsWith("*");
  const parts = alias
    .trim()
    .split(/[^a-z0-9\u0400-\u04ff]+/i)
    .filter((p) => p.length > 0);
  if (!parts.length) return false;
  const body = parts.map(escapeRegExp).join("[^a-z0-9\\u0400-\\u04ff]*");
  const end = stem ? "" : "(?![\\p{L}\\p{N}])";
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}${end}`, "iu").test(raw);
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
  const ids =
    taxonomy === "propulsion" ? propulsionMatches(text, terms) : matchTerms(text, taxonomy, terms);
  if (ids.length === 1) {
    const only = ids[0]!;
    const exact = active(terms, taxonomy).some((t) => {
      if (t.canonicalId !== only) return false;
      return [t.canonicalId, t.label, ...t.aliases].some(
        (alias) => alias.trim().toLowerCase() === text.toLowerCase(),
      );
    });
    return { canonicalId: only, confidence: exact ? 1 : 0.8 };
  }
  if (ids.length > 1) return { confidence: 0.5, ambiguous: true };
  return { confidence: 0 };
}
