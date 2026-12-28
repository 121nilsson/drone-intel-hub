import { readTime } from "@/entities/dispatch/post-time";
import { catalogNames } from "./catalog-names";
import { sourceCount, type SupportPost } from "./alias-support";
import { reapplyCheck, withdrawal, carriedHistory } from "./reapply";
import type { IndependenceContext } from "./verification-sources";
import type { Drone, DroneScope, ScopeAuto } from "./types";

/**
 * Whether an entry is an unmanned system, a counter-UAS system, or something else (a fighter, a
 * tank, a ballistic missile), decided without an analyst. Pure: the reports are read by the caller
 * (shared/infra/identity/scope-promotion.server.ts), which passes the posts.
 *
 * The class answers "what is this thing in relation to the catalogue's subject", which
 * `systemClass` (structure: platform, family, ...) does not. It is read from the reports only, and
 * only from a descriptor that is bound to the name: "Shahed-136 drone", "ЗРК Patriot",
 * "Patriot, an air defense system". A descriptor that merely sits near the name ("Patriot shot
 * down 12 drones") says nothing about it.
 *
 * unmanned and counter_uas together are "in scope" against other. A scope passes when it has at
 * least two independent sources and its rivals have at most a quarter as many; between the two
 * in-scope classes, unmanned wins when it has two sources of its own. When that does not hold
 * nothing is set: no class is better than a wrong one. An analyst's word (`scopeReview`) is final.
 */

export const SCOPE_MIN_SOURCES = 2;
/** A rival scope may have at most 1 source for every this many of the winner's. */
export const SCOPE_RIVAL_RATIO = 4;
export const SCOPE_AUTO_CATEGORY = "scope:auto";
export const SCOPES: readonly DroneScope[] = ["unmanned", "counter_uas", "other"];
export const SCOPE_LABEL: Record<DroneScope, string> = {
  unmanned: "Unmanned",
  counter_uas: "Counter-UAS",
  other: "Other",
};

/** What the reports show about what an entry is, per scope. */
export interface ScopeUse {
  /** Independent sources behind a bound descriptor, per scope. */
  sources: Record<DroneScope, number>;
  /** Independent sources behind unmanned and counter_uas together (a post may carry both). */
  inScope: number;
  quotes: { postId: string; scope: DroneScope; passage: string }[];
}

// -- the descriptors ----------------------------------------------------------------------------

/**
 * The missile kinds, apart, for the flight profile (flight-profile-class.ts), which reads a
 * ballistic missile against the other kinds. "Hypersonic missile" alone names neither: both a
 * ballistic and a cruise missile are called that. The scope does not read these lists: its own
 * `other` phrases below are what they were before the profile had a loop, so the profile's wider
 * wording ("tactical ballistic missile", "sea-launched cruise missile") settles no scope.
 */
const BALLISTIC_LATIN = [
  "(?:short-range |medium-range |intermediate-range |intercontinental |tactical |theater |theatre |anti-ship |antiship |air-launched |hypersonic )?ballistic missile",
  "icbm",
  "srbm",
  "mrbm",
  "irbm",
];
const OTHER_MISSILE_LATIN = [
  "(?:air-launched |sea-launched |ground-launched |land-attack |hypersonic |subsonic |supersonic |long-range |stealth )?cruise missile",
  "(?:anti-ship|antiship|anti-tank|antitank|air-to-ground|air-to-surface|air-to-air) missile",
];
const BALLISTIC_CYRILLIC = ["(?:\\p{L}*балістичн\\p{L}*|\\p{L}*баллистическ\\p{L}*) ракет\\p{L}*"];
const OTHER_MISSILE_CYRILLIC = [
  "(?:крилат\\p{L}*|крылат\\p{L}*|протикорабельн\\p{L}*|противокорабельн\\p{L}*) ракет\\p{L}*",
];

/** Words that, in this order, make up one descriptor, per scope and script. Singular forms. */
const LATIN: Record<DroneScope, string[]> = {
  unmanned: [
    "drone",
    "uav",
    "uas",
    "usv",
    "ugv",
    "uuv",
    "rpv",
    "fpv",
    "fpv drone",
    "sUAS",
    "unmanned (?:aerial |air |ground |surface |underwater |naval |combat )?(?:vehicle|system|aircraft|boat|vessel|craft)",
    "uncrewed (?:aerial |air |ground |surface |underwater |naval )?(?:vehicle|system|aircraft|boat|vessel|craft)",
    "remotely[- ]piloted (?:aircraft|vehicle)",
    "loitering munition",
    "loitering missile",
    "kamikaze (?:drone|uav|boat|vessel)",
    "one-way attack (?:drone|uav)",
    "(?:attack|strike|combat|fighter|wingman|reconnaissance|recon|surveillance|naval|sea|surface|ground|aerial|fixed-wing|interceptor|cargo|delivery|swarm|bomber|suicide|fiber-optic|fibre-optic|long-range|decoy|mothership|multirotor|quadcopter|hexacopter) drone",
    "(?:kamikaze|explosive|unmanned) (?:drone )?boat",
    "collaborative combat aircraft",
    "loyal wingman",
    "cca",
    "unmanned (?:\\p{L}+ )?(?:helicopter|rotorcraft)",
    "quadcopter",
    "multicopter",
    "hexacopter",
    "octocopter",
    "unmanned (?:\\p{L}+ ){1,2}(?:aircraft|vehicle|boat|vessel)",
    "robot(?:ic)? (?:vehicle|platform|system)",
    "interceptor drone",
  ],
  counter_uas: [
    "air[- ]defen[cs]e(?: system| missile system| complex| battery| platform| radar| gun)?",
    "(?:sam|surface-to-air|surface to air|ground-to-air)(?: missile)?(?: system| complex| battery)?",
    "anti-?aircraft(?: missile| gun| artillery| cannon| system| complex)?",
    "(?:air|aerial) defen[cs]e",
    "(?:interceptor|intercept) missile",
    "(?:anti-air|air-defen[cs]e|air defen[cs]e|anti-missile|antimissile|missile defen[cs]e) (?:missile|system|interceptor)",
    "missile defen[cs]e system",
    "self-propelled (?:anti-aircraft|air defen[cs]e)(?: gun| system)?",
    "(?:counter|anti)-?(?:drone|uas|uav|c-uas)(?: system| gun| rifle| jammer| laser| radar| weapon| device| gun| platform)?",
    "c-?uas(?: system)?",
    "(?:drone|uav|uas) (?:jammer|defen[cs]e system|detection system|interceptor system|killer)",
    "jammer",
    "jamming (?:system|station|device|complex)",
    "electronic[- ](?:warfare|countermeasures?)(?: system| station| complex| device)?",
    "ew (?:system|station|complex|suite|pod|device)",
    "radar",
    "(?:early[- ]warning|air-search|surveillance|counter-battery|fire-control) radar",
    "laser(?: weapon| system| defen[cs]e)?",
    "directed[- ]energy(?: weapon| system)?",
    "high[- ]power microwave(?: weapon| system)?",
    "spoofer",
    "gnss (?:jammer|spoofer)",
    "(?:drone|uav|rf) detector",
    "acoustic (?:sensor|detection)(?: system)?",
  ],
  other: [
    "fighter(?: jet| aircraft| plane| bomber)?",
    "(?:multirole|multi-role|stealth|strike|attack|combat|jet|supersonic|military|transport|cargo|tanker|patrol|reconnaissance|surveillance|bomber|trainer|ground attack) (?:aircraft|plane|jet)",
    "(?:strategic |heavy |long-range |stealth |supersonic )?bomber",
    "(?:attack |transport |utility |combat |naval |heavy-lift |multirole )?helicopter",
    "gunship",
    "(?:main )?battle tank",
    "tank",
    "howitzer",
    "(?:self-propelled|towed) (?:howitzer|gun|artillery|mortar)",
    "mortar",
    "artillery (?:system|piece|gun|shell|rocket)",
    "mlrs",
    "himars",
    "(?:multiple|multi)[- ]?(?:launch|launcher) rocket (?:system|launcher)",
    "rocket (?:launcher|artillery|system)",
    "(?:ballistic|cruise|hypersonic|anti-ship|antiship|anti-tank|antitank|air-to-ground|air-to-surface|air-to-air|short-range ballistic|medium-range ballistic|intercontinental ballistic) missile",
    "icbm",
    "(?:glide|guided|aerial|gravity) bomb",
    "frigate",
    "destroyer",
    "corvette",
    "cruiser",
    "warship",
    "submarine",
    "aircraft carrier",
    "landing ship",
    "patrol (?:boat|vessel|ship)",
    "(?:armou?red|infantry|tracked|wheeled) (?:personnel carrier|fighting vehicle|vehicle|carrier)",
    "(?:assault|sniper|service|anti-materiel|battle) rifle",
    "rifle",
    "pistol",
    "machine gun",
    "grenade launcher",
    "anti-tank (?:guided )?(?:missile|weapon|system)",
  ],
};

const CYRILLIC: Record<DroneScope, string[]> = {
  unmanned: [
    "дрон(?:и|ів|ов|а|ы)?",
    "бпла",
    "бла",
    "безпілотник(?:и|ів)?",
    "беспилотник(?:и|ов|а)?",
    "безпілотн(?:ий|ого|а|ий) (?:літак|апарат|катер|корабель|літальний апарат|вертоліт|гелікоптер)",
    "беспилотн(?:ый|ого|ая) (?:самол[её]т|аппарат|катер|корабль|летательный аппарат|вертол[её]т)",
    "дрон-?камікадзе",
    "дрон-?камикадзе",
    "(?:ударний|ударный|розвідувальний|разведывательный|морський|морской|наземний|наземный|камікадзе|камикадзе|FPV|фпв)[- ](?:дрон|безпілотник|беспилотник|БпЛА|БПЛА)",
    "(?:блукаючий|барражирующий|барражирующий) (?:боєприпас|боеприпас)",
    "(?:безекіпажний|безэкипажный) катер",
    "(?:бек|бэк)",
    "(?:нрк|НРК)",
    "наземний робот",
    "наземный робот",
    "FPV",
  ],
  counter_uas: [
    "(?:зрк|зрс|пзрк|зрпк|зур|зак)",
    "(?:зенітний|зенитный|зенітно-ракетний|зенитно-ракетный) (?:ракетний |ракетный )?(?:комплекс|комплекс|система|установка|гармата|пушка)",
    "(?:система|комплекс|засіб|средство|комплекс) (?:ппо|пво)",
    "(?:ппо|пво)",
    "(?:реб|рэб)",
    "(?:станція|станция|комплекс|система|засіб|средство) (?:реб|рэб)",
    "(?:рлс|рлк)",
    "(?:радіолокаційна|радиолокационная) (?:станція|станция)",
    "радар",
    "(?:антидрон|антидроновий|антидроновый)(?: комплекс| система| рушниця| ружьё)?",
    "лазер(?:ний|ная)? (?:комплекс|система|установка)",
    "глушилка",
    "(?:ракета-перехоплювач|ракета-перехватчик)",
  ],
  other: [
    "(?:винищувач|истребитель|истребител[яь])",
    "(?:бомбардувальник|бомбардировщик)",
    "штурмовик",
    "(?:гелікоптер|вертоліт|вертол[её]т)",
    "(?:транспортний|транспортный|військово-транспортний|военно-транспортный) (?:літак|самол[её]т)",
    "(?:танк)",
    "(?:гаубиця|гаубица)",
    "(?:самохідна|самоходная) (?:гаубиця|гаубица|гармата|пушка|артилерійська установка)",
    "(?:сау)",
    "(?:рсзв|рсзо)",
    "(?:реактивна|реактивная) (?:система залпового вогню|система залпового огня)",
    "(?:система залпового вогню|система залпового огня)",
    "(?:\\p{L}*балістичн\\p{L}*|\\p{L}*баллистическ\\p{L}*|крилат\\p{L}*|крылат\\p{L}*|гіперзвуков\\p{L}*|гиперзвуков\\p{L}*|протикорабельн\\p{L}*|противокорабельн\\p{L}*) ракет\\p{L}*",
    "(?:фрегат|ескадрений міноносець|эсминец|корвет|крейсер|ракетний крейсер|ракетный крейсер)",
    "(?:підводний човен|подводная лодка)",
    "(?:бронетранспортер|бмп|бтр|бойова машина піхоти|боевая машина пехоты)",
    "(?:штурмова гвинтівка|штурмовая винтовка|снайперська гвинтівка|снайперская винтовка|автомат|гвинтівка|винтовка)",
    "(?:літак|самол[её]т)(?:-винищувач|-истребитель)?",
  ],
};

/** After a descriptor the noun phrase must be over, or a compound ("drone killer") is not it. */
const PHRASE_END =
  "(?![\\p{L}\\p{N}_-])(?!['’]s?\\b)(?!\\s+(?:killer|hunter|defen[cs]e|defender|interceptor|catcher|shield|detection|detector|countermeasures?|operators?|pilots?|crews?|hunting|production|factory|plant|drones?|uavs?|uas|unmanned|aircraft|jets?|planes?|helicopters?|exercises?|drills?|base|bases|units?|brigades?|centers?|centres?|schools?)\\b)";

/** Words that cannot sit between "a/the" and the descriptor of an apposition: it would not be one noun phrase. */
const NOT_A_MODIFIER = new Set(
  (
    "that which who whose where when while of for against to from with without by in on at and or as is was are were be been has have had shot downed destroyed hit struck " +
    "intercepting intercepted intercepts downing hunting killing targeting used using uses called named known not also more most other another one its their his her this these those " +
    "що який яка яке які де коли для проти з із від на в у та і або як є був була були має мають збив збила знищив уражає використовується використовують " +
    "что который которая которое которые где когда для против с от на в и или как является был была были имеет имеют сбил сбила уничтожил поражает используется используют"
  ).split(" "),
);

const alt = (parts: string[]) => parts.map((p) => `(?:${p})`).join("|");
const B = "(?<![\\p{L}\\p{N}])";
const E = "(?![\\p{L}\\p{N}]|-\\d)";

/** The plural endings a Latin descriptor may take ("drones", "howitzers", "batteries"). */
const PLURAL = "(?:e?s)?";

/**
 * The descriptor patterns, compiled once and independent of any name: each is tried against the
 * text just before or just after an occurrence of the name, so cost follows the occurrences, not
 * the catalogue.
 */
export interface Descriptors<K extends string = DroneScope> {
  scope: K;
  /** Ends with the descriptor: "drone Sting", "ЗРК Patriot". */
  before: RegExp;
  /** Starts with the descriptor: "Shahed-136 drone", "Patriot air defense system". */
  after: RegExp;
  /** Starts with an apposition or a copula: ", an air defense system", "is a ... drone". */
  appositionLatin: RegExp;
  appositionCyr: RegExp;
}

/** A crewed-aircraft word after "unmanned", "collaborative", "безпілотний": not a crewed one. */
const NOT_UNMANNED =
  "(?<!(?:unmanned|uncrewed|autonomous|collaborative|remotely[- ]piloted|безпілотн\\p{L}*|беспилотн\\p{L}*)\\s)";
const OPEN = "[\\s\"'“”«»(]+";
/** One kind's descriptors. `crewed`: the words may follow "unmanned" and then mean the opposite. */
export function compile<K extends string>(
  scope: K,
  latinParts: string[],
  cyrParts: string[],
  crewed = false,
): Descriptors<K> {
  const latin = alt(latinParts);
  const cyr = alt(cyrParts);
  const both = `${latin}|${cyr}`;
  return {
    scope,
    // A Latin descriptor before a name is a singular label ("drone Sting"); a plural there is a
    // count ("drones Patriot"). A Cyrillic one takes the case endings its list gives.
    before: new RegExp(
      `${B}${crewed ? NOT_UNMANNED : ""}(?:${both})${E}(?:\\s+(?:named|called|type|class|model|system))?${OPEN}(?:the |a )?$`,
      "iu",
    ),
    after: new RegExp(
      `^(?:['’]s)?[\\s"'”»)]*[-–—]?[\\s"'”»)]*(?:${latin})${PLURAL}${PHRASE_END}|^[\\s"'”»)]*(?:[-–—]\\s*|\\s+)?(?:${cyr})${PHRASE_END}`,
      "iu",
    ),
    appositionLatin: new RegExp(
      `^[\\s"'”»)]*(?:,|\\(|[–—-]|\\s(?:is|was|are|were|remains)\\b|,\\s*which (?:is|was)\\b)\\s*(?:the|a|an)\\s+((?:[\\p{L}\\p{N}-]+\\s+){0,3}?)(?:${latin})${PHRASE_END}`,
      "iu",
    ),
    appositionCyr: new RegExp(
      `^[\\s"'”»)]*(?:,|\\(|[–—-]|\\s(?:є|это|це|был|була|является)\\b)\\s*((?:[\\p{L}\\p{N}-]+\\s+){0,3}?)(?:${cyr})${PHRASE_END}`,
      "iu",
    ),
  };
}

const compiled: Descriptors[] = SCOPES.map((scope) =>
  compile(scope, LATIN[scope], CYRILLIC[scope], scope === "other"),
);

/** What kind of missile a name is called, for the flight profile. */
type MissileKind = "ballistic" | "other_missile";
const missiles: Descriptors<MissileKind>[] = [
  compile("ballistic", BALLISTIC_LATIN, BALLISTIC_CYRILLIC),
  compile("other_missile", OTHER_MISSILE_LATIN, OTHER_MISSILE_CYRILLIC),
];
const unmannedOnly = compiled.filter((c) => c.scope === "unmanned");

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

export interface NameForm {
  /** Lower-cased. */
  form: string;
  /** A name that starts with a capital is not a plain word: "grant" is not "GrANT". */
  capital: boolean;
}

/** The spellings of a name a report may use: spaces and hyphens are one. */
export function nameForms(name: string): NameForm[] {
  const n = name.trim().toLowerCase();
  const capital = /^\p{Lu}/u.test(name.trim());
  return [...new Set([n, n.replace(/[\s-]+/g, "-"), n.replace(/[\s-]+/g, " ")])].map((form) => ({
    form,
    capital,
  }));
}

/**
 * The kinds a sentence binds to the name (any of `forms`), out of `set`; one entry per kind.
 * `exact`: a name followed by a hyphen or dash and a letter, or by a space and one capital letter,
 * is another name too ("Iskander-K" and "Iskander M" are not "Iskander"), as one followed by a
 * hyphen and a digit always is.
 */
export function bound<K extends string>(
  sentence: string,
  forms: readonly NameForm[],
  set: readonly Descriptors<K>[],
  exact = false,
): Set<K> {
  const found = new Set<K>();
  const lower = sentence.toLowerCase();
  for (const { form, capital } of forms) {
    for (let at = lower.indexOf(form); at >= 0; at = lower.indexOf(form, at + 1)) {
      const end = at + form.length;
      if (
        isWordChar(lower[at - 1]) ||
        isWordChar(lower[end]) ||
        /^-\d/.test(lower.slice(end, end + 2)) ||
        (exact &&
          (/^[-\u2010\u2011\u2012\u2013\u2014]\p{L}/u.test(lower.slice(end, end + 2)) ||
            /^ \p{Lu}(?![\p{L}\p{N}])/u.test(sentence.slice(end, end + 3))))
      )
        continue;
      if (capital && !/\p{Lu}/u.test(sentence[at] ?? "")) continue;
      const before = lower.slice(Math.max(0, at - 48), at);
      const after = lower.slice(end, end + 170);
      for (const c of set) {
        if (found.has(c.scope)) continue;
        if (c.before.test(before) || c.after.test(after)) {
          found.add(c.scope);
          continue;
        }
        for (const re of [c.appositionLatin, c.appositionCyr]) {
          const m = re.exec(after);
          if (!m) continue;
          const middle = (m[1] ?? "").split(/\s+/).filter(Boolean);
          if (!middle.some((w) => NOT_A_MODIFIER.has(w))) found.add(c.scope);
        }
      }
    }
  }
  return found;
}

/** Sentences with their case kept: a name that is a capitalised word is not the same word in lower case. */
export const sentencesOf = (text: string) =>
  text
    .split(/(?<=[.!?…])\s+(?=[\p{Lu}«"“])|\n+/u)
    .map((x) => x.replace(/\s+/g, " ").trim())
    .filter(Boolean);

/** A passage short enough to quote: the part of the sentence round the name. */
export function excerpt(sentence: string): string {
  return sentence.length > 240 ? `${sentence.slice(0, 237)}...` : sentence;
}

/** The names an entry is looked for under. */
export const scopeNames = (drone: Drone): string[] =>
  [...new Set([drone.name, drone.cyrillic ?? "", ...catalogNames(drone)])]
    .map((n) => n.trim())
    .filter((n) => n.length >= 3);

/**
 * What the posts say each of `names` is, counted per independent source. A source whose posts
 * give two scopes counts for both: the rival rule decides.
 */
export function scopeUse(
  names: readonly string[],
  posts: readonly SupportPost[],
  ctx?: IndependenceContext,
): ScopeUse {
  const forms = names.filter((n) => n.trim().length >= 3).flatMap(nameForms);
  const perScope: Record<DroneScope, SupportPost[]> = { unmanned: [], counter_uas: [], other: [] };
  const quotes: ScopeUse["quotes"] = [];
  for (const p of posts) {
    const seen = new Set<DroneScope>();
    for (const sentence of sentencesOf(p.text)) {
      for (const scope of bound(sentence, forms, compiled)) {
        if (seen.has(scope)) continue;
        seen.add(scope);
        perScope[scope].push(p);
        if (quotes.length < 12) quotes.push({ postId: p.id, scope, passage: excerpt(sentence) });
      }
    }
  }
  const inScopePosts = [
    ...new Map([...perScope.unmanned, ...perScope.counter_uas].map((p) => [p.id, p])).values(),
  ];
  return {
    sources: {
      unmanned: sourceCount(perScope.unmanned, ctx),
      counter_uas: sourceCount(perScope.counter_uas, ctx),
      other: sourceCount(perScope.other, ctx),
    },
    inScope: sourceCount(inScopePosts, ctx),
    quotes,
  };
}

/** What the reports call an entry among missiles, per independent source (flight-profile-class.ts). */
export interface MissileUse {
  /** Independent sources that bind a ballistic-missile descriptor to the name: witnesses. */
  ballistic: number;
  /** Sources that bind another kind of missile to it, and that bind an unmanned descriptor: any one blocks. */
  otherMissile: number;
  unmanned: number;
  /** Up to five passages that call it a ballistic missile, with the post they are in. */
  quotes: { postId: string; passage: string }[];
}

/**
 * What the posts call each of `names` among missiles. A ballistic descriptor is counted as a
 * witness is (a source on probation is none); the other two are counted as blockers, so such a
 * source still stands against the profile.
 */
export function missileUse(
  names: readonly string[],
  posts: readonly SupportPost[],
  ctx?: IndependenceContext,
): MissileUse {
  const forms = names.filter((n) => n.trim().length >= 3).flatMap(nameForms);
  const ballistic: SupportPost[] = [];
  const other: SupportPost[] = [];
  const unmanned: SupportPost[] = [];
  const quotes: MissileUse["quotes"] = [];
  for (const p of posts) {
    const kinds = new Set<MissileKind | "unmanned">();
    for (const sentence of sentencesOf(p.text)) {
      for (const kind of bound(sentence, forms, missiles, true)) {
        if (kind === "ballistic" && !kinds.has(kind) && quotes.length < 5)
          quotes.push({ postId: p.id, passage: excerpt(sentence) });
        kinds.add(kind);
      }
      if (bound(sentence, forms, unmannedOnly, true).size) kinds.add("unmanned");
    }
    if (kinds.has("ballistic")) ballistic.push(p);
    if (kinds.has("other_missile")) other.push(p);
    if (kinds.has("unmanned")) unmanned.push(p);
  }
  return {
    ballistic: sourceCount(ballistic, ctx),
    otherMissile: sourceCount(other, ctx, "blocker"),
    unmanned: sourceCount(unmanned, ctx, "blocker"),
    quotes,
  };
}

// -- the decision -------------------------------------------------------------------------------

/** The scope the counts settle, or undefined. */
export function settledScope(use: ScopeUse): DroneScope | undefined {
  const { unmanned, counter_uas, other } = use.sources;
  const inScope = use.inScope;
  const passes = (own: number, rival: number) =>
    own >= SCOPE_MIN_SOURCES && rival * SCOPE_RIVAL_RATIO <= own;
  if (passes(inScope, other)) {
    if (unmanned >= SCOPE_MIN_SOURCES) return "unmanned";
    if (counter_uas >= SCOPE_MIN_SOURCES) return "counter_uas";
    return undefined;
  }
  if (passes(other, inScope)) return "other";
  return undefined;
}

/** A scope the system set that is still in force. */
export const scopeAutoInForce = (d: Drone): boolean =>
  !!d.scope && !!d.scopeAuto && !d.scopeAuto.revokedAt && !d.scopeReview;

export interface ScopeGate {
  pass: boolean;
  scope?: DroneScope;
  reasons: string[];
  blocks: string[];
}

const countsLine = (u: ScopeUse) =>
  `${u.sources.unmanned} unmanned, ${u.sources.counter_uas} counter-UAS, ${u.sources.other} other`;

/**
 * The decision for one entry, without the reports when `use` is undefined (then it says only
 * whether the entry may be looked at). `drone` is the entry as readers see it.
 */
export function scopeGate(
  drone: Drone,
  use: ScopeUse | undefined,
  now: number = Date.now(),
): ScopeGate {
  const blocks: string[] = [];
  const reasons: string[] = [];
  if (drone.mergedInto) blocks.push("merged into another entry");
  if (drone.scopeReview) blocks.push("an analyst has set the scope");
  if (drone.scope && !scopeAutoInForce(drone)) blocks.push(`already scoped as ${drone.scope}`);
  let scope: DroneScope | undefined;
  if (use) {
    scope = settledScope(use);
    if (!scope) blocks.push(`the reports do not settle it (${countsLine(use)})`);
    else {
      reasons.push(`${SCOPE_LABEL[scope]}: ${countsLine(use)} independent sources`);
      const past = drone.scopeAuto;
      if (past?.revokedAt && past.scope === scope) {
        const again = reapplyCheck(past, {
          evidence: use.sources[scope],
          stoodOn: past.sources,
          at: now,
        });
        if (!again.ok) blocks.push(`an earlier ${scope} scope was ${again.reason}`);
      }
    }
  }
  return {
    pass: !!use && !!scope && blocks.length === 0,
    ...(scope ? { scope } : {}),
    reasons,
    blocks,
  };
}

/** The entry scoped by the system, with what it rested on. */
export function withScope(drone: Drone, gate: ScopeGate, use: ScopeUse, at: string): Drone {
  const scope = gate.scope!;
  const sources = use.sources[scope];
  const auto: ScopeAuto = {
    at,
    scope,
    sources,
    counts: use.sources,
    quotes: use.quotes
      .filter((q) => q.scope === scope || (scope !== "other" && q.scope !== "other"))
      .slice(0, 5)
      .map(({ postId, passage }) => ({ postId, passage })),
    checkedAt: at,
    ...carriedHistory(drone.scopeAuto, sources),
  };
  // The note of an unsettled look is spent: the gap collection must not read it after this.
  const { scopeSeen: _seen, ...rest } = drone;
  void _seen;
  return { ...rest, scope, scopeAuto: auto };
}

/**
 * Take back a scope the system set: the scope goes, the marker stays with `revokedAt`. Undefined
 * when there is nothing of the system's to take back. A scope files nothing, so this is the whole
 * reversal.
 */
export function withdrawScope(
  drone: Drone,
  reason: string,
  at: string,
  evidenceNow?: number,
): Drone | undefined {
  if (!scopeAutoInForce(drone)) return undefined;
  const auto = drone.scopeAuto!;
  const { scope: _scope, ...rest } = drone;
  void _scope;
  return {
    ...rest,
    scopeAuto: {
      ...auto,
      ...withdrawal(auto, auto.sources, at, evidenceNow),
      revokedReason: reason.slice(0, 300),
    },
  };
}

/**
 * When the newest report that fed this entry was published, in epoch ms: what "recent" means for
 * the loop. A claim whose post has no readable date counts by when it was read.
 */
export function lastReportedAt(drone: Drone): number {
  let latest = 0;
  for (const s of drone.specs)
    for (const c of s.claims) {
      const at = readTime(c.publishedAt) ?? readTime(c.date) ?? 0;
      if (at > latest) latest = at;
    }
  return latest || (readTime(drone.updatedAt) ?? 0);
}

/** The facet value an entry falls under on the Catalog page. */
export type ScopeFacet = DroneScope | "none";
export const scopeFacetOf = (d: Drone): ScopeFacet => d.scope ?? "none";
