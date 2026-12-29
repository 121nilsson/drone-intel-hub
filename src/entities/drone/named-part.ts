import { ENGINE_RULE_PART, foldSupplyName } from "./component-key";
import { phoneticKey } from "./name-key";
import { catalogNames } from "./catalog-names";
import type { Drone, SupplyComponent } from "./types";

/**
 * Whether a component names a part someone could look up, or only says that the system has one.
 * "Engine / motor (Saab 340-based)" and "Engine / motor (Shahed)" are the airframe's name read as
 * the engine's, and "Antennas" is a word. The supply-chain page lists by it; what takes a part off an
 * entry is `isEngineMisread`, which needs a reason of its own.
 */

/** Makers that are a description of not knowing the maker, or of several. */
const NO_MAKER = /^unknown|unnamed|unidentified|suppliers?$|^domestic\b|\(cn\)$/i;
/** A designation: letters and digits in one word ("R500", "MD-550", "STM32"). */
export const DESIGNATION = /(?<![\p{L}\p{N}])\p{L}{1,8}-?\d{1,4}\p{L}{0,3}(?![\p{L}\p{N}])/gu;

/** "F110 turbofan", "DLE60": the part is named by its designation. */
export const hasDesignation = (part: string): boolean => part.search(DESIGNATION) >= 0;

export const isNamedMaker = (name: string | undefined): boolean =>
  !!name?.trim() && !NO_MAKER.test(name.trim());

/** Whether two readings of a part can be of one maker: they name the same, or one names none. */
export const sameMaker = (a: string | undefined, b: string | undefined): boolean =>
  !isNamedMaker(a) || !isNamedMaker(b) || foldSupplyName(a) === foldSupplyName(b);

/** Makers of engines our posts name, as a pattern; a name here is never a misread engine. */
export const ENGINE_MAKERS = String.raw`Rotax|Limbach|DLE ?\d+|T-Motor|Telefly|MD-?550|L550\p{L}?|Mado|Hirth|Lycoming|JetCat|PBS|Motor Sich|Мотор С[иі]ч|Williams International|Pratt|Honeywell|Safran|Rolls-Royce|General Electric|GE Aerospace`;
const ENGINE_MAKER = new RegExp(`(?<![\\p{L}\\p{N}])(?:${ENGINE_MAKERS})(?![\\p{L}\\p{N}])`, "iu");

/**
 * Structure of the airframe that reports describe beside its parts: a radome or a weapons bay is no
 * part another system shares or a maker supplies. Kept on the entry, and listed apart.
 */
const AIRFRAME_FEATURE = [
  // English ends with the thing named: "Tail intake", and not "Radome-mounted antenna".
  /(?<!\p{L})(?:radomes?|weapons? bays?|intakes?|inlets?|inlet doors?|nozzles?|refuell?ing probes?|airframe|fuselage)(?:\s*\([^)]*\))?\s*$/iu,
  // Ukrainian and Russian name it first, in the nominative: "обтічник антени".
  /(?<!\p{L})(?:обт[іи]чники?|обт[іи]кач[іи]?|обтекател[ьи]|пов[іи]трозаб[іи]рники?|воздухозаборники?|сопл[оа])(?!\p{L})/iu,
];
export const isAirframeFeature = (c: Pick<SupplyComponent, "part" | "manufacturer">): boolean =>
  AIRFRAME_FEATURE.some((re) => re.test(c.part)) && !isNamedMaker(c.manufacturer);

/** Of two readings of one part, the one that names its maker says most, then the one with a country. */
export const partSays = (c: Pick<SupplyComponent, "manufacturer" | "origin">): number =>
  (isNamedMaker(c.manufacturer) ? 2 : 0) + (c.origin && c.origin !== "??" ? 1 : 0);

/** Every name the catalogue knows a system by, as the keys `isNamedPart` compares with. */
export const systemNameKeys = (catalog: readonly Drone[]): Set<string> =>
  new Set(catalog.flatMap((d) => catalogNames(d).map(phoneticKey)));

/** `systemKeys`: phoneticKey of every name in the catalogue, which a designation must not be. */
export function isNamedPart(
  c: Pick<SupplyComponent, "part" | "model" | "category"> & { manufacturer?: string | undefined },
  systemKeys: ReadonlySet<string>,
): boolean {
  if (isNamedMaker(c.manufacturer)) return true;
  // A model that is not an engine's is a name of its own ("Комета"). An engine's is often the
  // airframe, so it has to look like a designation.
  if (c.model?.trim() && c.category !== "propulsion") return true;
  const designations = (c.model?.trim() || c.part).match(DESIGNATION) ?? [];
  return designations.some((d) => !systemKeys.has(phoneticKey(d)));
}

/** Words of a class or a layout: a phrase with one describes the aircraft. */
const CLASS_WORD =
  /(?<!\p{L})(?:uavs?|uas|ucavs?|drones?|aircraft|aerial|unmanned|endurance|large|single|twin|based)(?!\p{L})/iu;

/** Whether a phrase, or a run of words in it, is a name the catalogue has. */
function namesSystem(phrase: string, systemKeys: ReadonlySet<string>): boolean {
  const words = phrase.split(/\s+/).filter(Boolean);
  return words.some((_, from) =>
    words
      .slice(from)
      .some((__, n) => systemKeys.has(phoneticKey(words.slice(from, from + n + 1).join(" ")))),
  );
}

/**
 * The engine rule reads the capitalised words after "engine" or "powered by" as the engine's name.
 * True where they are not: a name the catalogue has ("Molniya-13"), a class ("Large Long Endurance",
 * "UAV"), or words after "engine" itself with no designation, where English names the aircraft or its
 * builder ("twin-engine Cessna 408 SkyCourier"). Such a part is dropped when it is read, and by the
 * catalogue repair where it is stored. A designation, a known maker ("Rolls-Royce") and a name after
 * "powered by" ("SPARTAN") or a colon ("engine: Zongshen") stand. A maker the list lacks, written
 * straight after "engine" ("engine Desert Aircraft"), is dropped with them. Only the rule's own parts are judged, and never one an analyst put
 * back.
 */
export function isEngineMisread(c: SupplyComponent, systemKeys: ReadonlySet<string>): boolean {
  if (c.part !== ENGINE_RULE_PART || c.kept || isNamedPart(c, systemKeys)) return false;
  const name = c.model?.trim() ?? "";
  if (!name) return true;
  if (ENGINE_MAKER.test(name)) return false;
  if (namesSystem(name, systemKeys) || CLASS_WORD.test(name)) return true;
  const evidence = c.evidence ?? "";
  const at = evidence.indexOf(name);
  return at > 0 && /(?:engine|motor)s?\s+(?:(?:an?|the)\s+)?$/i.test(evidence.slice(0, at));
}
