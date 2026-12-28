import { bound, compile, excerpt, nameForms, scopeNames, sentencesOf } from "./scope-class";
import { claimCounts } from "./claim-review";
import type { Drone } from "./types";

/**
 * What a system is used for, read from the reports' own words. Pure, and computed when read: no
 * loop sets it and nothing is stored, so a claim that goes takes its word on the role with it.
 *
 * Only a descriptor bound to the system's name counts ("Lancet loitering munition", "Sting, an
 * interceptor drone"), by the rules the scope is read with (scope-class.ts). A word that merely
 * sits near the name says nothing: "Patriot shot down a reconnaissance drone". A system can have
 * several roles, as an FPV drone that intercepts has.
 */
export const ROLES = [
  "one_way_attack",
  "strike",
  "fpv",
  "bomber",
  "interceptor",
  "reconnaissance",
  "combat",
  "logistics",
  "decoy",
  "air_defence",
  "jammer",
  "detection",
  "directed_energy",
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  one_way_attack: "One-way attack",
  strike: "Strike",
  fpv: "FPV",
  bomber: "Bomber",
  interceptor: "Interceptor",
  reconnaissance: "Reconnaissance",
  combat: "Combat aircraft",
  logistics: "Logistics",
  decoy: "Decoy",
  air_defence: "Air defence",
  jammer: "Jammer",
  detection: "Radar or detector",
  directed_energy: "Laser or microwave",
};

const UAV = "(?:drone|uav|uas|ucav|usv|ugv|unmanned (?:\\p{L}+ )?(?:vehicle|aircraft|system))";
const CYR_UAV = "(?:дрон|бпла|бла|безпілотник|беспилотник|нрк)(?:и|ів|ов|а|ы)?";

const LATIN: Record<Role, string[]> = {
  one_way_attack: [
    "(?:loitering|kamikaze) (?:munition|missile|" + UAV + ")",
    "(?:one-way|one way)(?: attack)? (?:munition|" + UAV + ")",
    "(?:kamikaze|suicide|explosive) (?:drone |unmanned )?(?:boat|vessel|" + UAV + ")",
  ],
  strike: [
    "(?:deep[- ]strike|(?:long-range |heavy |fpv )?(?:strike|attack)) " + UAV,
    "(?:reconnaissance[- ](?:and[- ])?strike|strike[- ]reconnaissance) " + UAV,
  ],
  fpv: ["fpv(?: (?:drone|uav|quadcopter|interceptor|kamikaze|strike drone|attack drone))?"],
  bomber: ["(?:heavy |night )?bomber(?: " + UAV + ")", "bomb-dropping " + UAV],
  interceptor: [
    "(?:anti-drone |counter-drone |fpv |anti-shahed )?interceptor(?: " + UAV + ")?",
    "(?:drone|uav|shahed)[- ](?:interceptor|hunter|killer)",
  ],
  reconnaissance: [
    "(?:reconnaissance|recon|surveillance|isr|spy|observation|scout|intelligence)(?: and (?:strike|surveillance|reconnaissance))? (?:quadcopter|" +
      UAV +
      ")",
  ],
  combat: [
    "(?:combat|fighter|wingman|jet-powered combat|stealth) " + UAV,
    "ucav",
    "cca",
    "collaborative combat aircraft",
    "loyal wingman",
    "unmanned (?:combat aerial vehicle|combat aircraft|fighter)",
  ],
  logistics: [
    "(?:cargo|logistics?|delivery|supply|resupply|transport|evacuation|medevac|heavy-lift) (?:quadcopter|robot|" +
      UAV +
      ")",
  ],
  decoy: ["decoy(?: (?:missile|" + UAV + "))?"],
  air_defence: [
    "(?:short-range |long-range |medium-range |mobile |ground-based )?air[- ]defen[cs]e(?: missile)?(?: system| complex| battery| gun| platform)?",
    "(?:sam|surface-to-air|ground-to-air)(?: missile)?(?: system| complex| battery)?",
    "(?:self-propelled )?anti-?aircraft(?: missile| gun| cannon| system| complex)?(?: system| complex)?",
    "manpads?",
    "missile defen[cs]e system",
  ],
  jammer: [
    "(?:drone |uav |gnss |gps |trench |vehicle )?jammer",
    "jamming (?:system|station|device|complex)",
    "electronic[- ](?:warfare|countermeasures?)(?: system| station| complex| device| suite)",
    "ew (?:system|station|complex|suite|pod|device)",
    "(?:gnss )?spoofer",
    "anti-?drone rifle",
  ],
  detection: [
    "(?:early[- ]warning |air-search |air surveillance |surveillance |counter-battery |fire-control |3d |aesa )?radar(?: system| station)?",
    "(?:drone|uav|rf|acoustic) (?:detector|detection system|sensor)",
  ],
  directed_energy: [
    "(?:high-energy |anti-drone )?laser(?: weapon| defen[cs]e)?(?: system)?(?![- ](?:guided|homing|designator|rangefinder|seeker))",
    "directed[- ]energy(?: weapon| system)?(?: system)?",
    "(?:high[- ]power(?:ed)? )?microwave(?: weapon| system)",
  ],
};

const CYRILLIC: Record<Role, string[]> = {
  one_way_attack: [
    "(?:баражуюч\\p{L}*|барражирующ\\p{L}*) (?:боєприпас|боеприпас)\\p{L}*",
    CYR_UAV + "-?(?:камікадзе|камикадзе)",
  ],
  strike: [
    "(?:розвідувально-|разведывательно-)?(?:ударн\\p{L}*|далекобійн\\p{L}*|дальнобойн\\p{L}*) " +
      CYR_UAV,
  ],
  fpv: ["(?:fpv|фпв)(?:[- ]" + CYR_UAV + ")?"],
  bomber: ["(?:дрон-?бомбер|бомбер|(?:дрон|бпла)-?бомбардувальник|дрон-?бомбардировщик)\\p{L}*"],
  interceptor: [
    "(?:дрон\\p{L}*|бпла|зеніт\\p{L}* дрон\\p{L}*)?[- –]?(?:перехоплювач|перехватчик)\\p{L}*",
  ],
  reconnaissance: [
    "(?:розвідувальн\\p{L}*|разведывательн\\p{L}*|дрон-?розвідник|дрон-?разведчик)(?: " +
      CYR_UAV +
      ")?",
  ],
  combat: [],
  logistics: [
    "(?:логістичн\\p{L}*|логистическ\\p{L}*|вантажн\\p{L}*|грузов\\p{L}*|евакуаційн\\p{L}*|эвакуационн\\p{L}*|транспортн\\p{L}*) " +
      CYR_UAV,
  ],
  decoy: [
    "(?:дрон-?приманк\\p{L}*|хибн\\p{L}* ціл\\p{L}*|ложн\\p{L}* цел\\p{L}*|(?:дрон|бпла)-?імітатор\\p{L}*|(?:дрон|бпла)-?имитатор\\p{L}*)",
  ],
  air_defence: [
    "(?:зрк|зрс|пзрк|зрпк|зсу|зак)",
    "(?:зенітн\\p{L}*|зенитн\\p{L}*)(?:[- ]ракетн\\p{L}*)?(?:[- ]гарматн\\p{L}*|[- ]пушечн\\p{L}*)? (?:комплекс|систем|установк)\\p{L}*",
    "(?:систем\\p{L}*|комплекс\\p{L}*) (?:ппо|пво)",
  ],
  jammer: [
    "(?:станці\\p{L}*|станци\\p{L}*|комплекс\\p{L}*|систем\\p{L}*|засіб|средство) (?:реб|рэб)",
    "(?:реб|рэб)",
    "глушилк\\p{L}*",
    "антидронов\\p{L}* (?:рушниц|ружь)\\p{L}*",
  ],
  detection: [
    "(?:рлс|рлк)",
    "(?:радіолокаційн\\p{L}*|радиолокационн\\p{L}*) станц\\p{L}*",
    "радар(?:и|ы|ів|ов|а|у)?",
    "(?:детектор\\p{L}*) (?:дронів|дронов|бпла)",
  ],
  directed_energy: [
    "(?:бойов\\p{L}* |боев\\p{L}* )?лазер(?:н\\p{L}*)?(?: (?:комплекс|систем|установк)\\p{L}*)?",
  ],
};

/** Matches nothing: an empty list would match everywhere. */
const NEVER = "(?!)";
const compiled = ROLES.map((role) => {
  const all = compile(role, LATIN[role], CYRILLIC[role].length ? CYRILLIC[role] : [NEVER]);
  // A Cyrillic descriptor stands before the name or after a dash. Right after the name it is
  // another party: "збили «Герань-5» дроном-перехоплювачем" was shot down with an interceptor.
  return { ...all, after: compile(role, LATIN[role], [NEVER]).after };
});

/** Roles of what is used against drones, and roles of the drones themselves. */
const COUNTER = new Set<Role>([
  "interceptor",
  "air_defence",
  "jammer",
  "detection",
  "directed_energy",
]);
const FLOWN = new Set<Role>([
  "one_way_attack",
  "strike",
  "bomber",
  "reconnaissance",
  "combat",
  "logistics",
  "decoy",
]);
/** Roles that a crewed aircraft or a ship only has a part for: "the F-35 radar". */
const PARTS = new Set<Role>(["jammer", "detection", "directed_energy"]);

export interface RoleText {
  text: string;
  /** "Outlet · URL" as stored on the claim; absent for the entry's own summary. */
  source?: string | undefined;
}

export interface RoleReading {
  role: Role;
  /** Distinct outlets that call it so; 0 when only the entry's summary does. */
  outlets: number;
  /** The first sentence that does, and where it stands. */
  quote: string;
  source?: string;
}

const outlet = (source: string) => source.split(" · ")[0]!.trim().toLowerCase();

/**
 * "A radar (Lancet strike)" and "the F-35's radar" name two things, not one. For matching only: what
 * is shown is the sentence as the report wrote it.
 */
const namesApart = (sentence: string) =>
  sentence.replace(/ \((?=\p{Lu})/gu, ", ").replace(/['’]s(?= )/gu, " has");

/** The roles `texts` bind to any of `names`, most outlets first. */
export function rolesIn(names: readonly string[], texts: readonly RoleText[]): RoleReading[] {
  const forms = names.filter((n) => n.trim().length >= 3).flatMap(nameForms);
  const by = new Map<Role, { outlets: Set<string>; quote: string; source?: string }>();
  for (const { text, source } of texts) {
    // Most quotes do not name the system: they cost one search each and no sentence split.
    const lower = text.toLowerCase();
    if (!forms.some((f) => lower.includes(f.form))) continue;
    for (const sentence of sentencesOf(text)) {
      const low = sentence.toLowerCase();
      // "Anti-Shahed interceptor" is what is used against the system.
      if (forms.some((f) => low.includes(`anti-${f.form}`) || low.includes(`counter-${f.form}`)))
        continue;
      for (const role of bound(namesApart(sentence), forms, compiled, true)) {
        let r = by.get(role);
        if (!r) {
          r = { outlets: new Set(), quote: excerpt(sentence), ...(source ? { source } : {}) };
          by.set(role, r);
        }
        if (source) r.outlets.add(outlet(source));
      }
    }
  }
  const most = Math.max(0, ...[...by].map(([r, x]) => (FLOWN.has(r) ? x.outlets.size || 1 : 0)));
  return (
    [...by]
      // "Shahed interceptor" is said of the Shahed's hunter as often as of an interceptor so named: on
      // a drone the reports call something else, a role against drones needs more outlets than that.
      .filter(([role, x]) => !COUNTER.has(role) || (x.outlets.size || 1) >= most + (most ? 1 : 0))
      .map(([role, { outlets, ...r }]) => ({ role, outlets: outlets.size, ...r }))
      .sort((a, b) => b.outlets - a.outlets || ROLES.indexOf(a.role) - ROLES.indexOf(b.role))
  );
}

/**
 * Every sentence of a report the entry keeps, with its source; what was ruled out is left out. The
 * history notes (`evolution`) are not read: they hold the model's own reasoning, which also names
 * what a system is not.
 */
function keptQuotes(d: Drone): RoleText[] {
  const out: RoleText[] = [];
  const add = (text: string | undefined, source?: string) => {
    if (text) out.push({ text, source });
  };
  for (const s of d.specs)
    for (const c of s.claims) {
      if (!claimCounts(c)) continue;
      add(c.evidence, c.source);
      add(c.contextAnchor, c.source);
    }
  for (const e of d.reportedEvents ?? []) for (const x of e.sources) add(x.evidence, x.source);
  for (const r of d.relations ?? []) if (r.status !== "rejected") add(r.evidence, r.source);
  for (const a of d.aliasClaims ?? []) if (a.status !== "rejected") add(a.evidence, a.source);
  // Last, so a quote with a source is the one shown.
  add(d.summary);
  return out;
}

// The catalogue asks for every system on every filter change; an edit makes a new entry object.
const known = new WeakMap<Drone, RoleReading[]>();

/** What the entry's own quotes call it. Empty when none does, which says nothing about the system. */
export function rolesOf(d: Drone): RoleReading[] {
  let r = known.get(d);
  if (!r) {
    r = rolesIn(scopeNames(d), keptQuotes(d));
    if (d.scope === "other") r = r.filter((x) => !PARTS.has(x.role));
    known.set(d, r);
  }
  return r;
}

/** The facet values an entry falls under on the Catalog page. */
export const roleFacetsOf = (d: Drone): (Role | "none")[] => {
  const roles = rolesOf(d).map((r) => r.role);
  return roles.length ? roles : ["none"];
};
