import type { Drone, RFLink } from "@/entities/drone/types";
import { parseFrequencies } from "./rf";

/**
 * What a system does with the radio bands stored on it. The extraction keeps a band and often no
 * role, so a jammer's "2 to 6 GHz" and a drone's video link look the same as rows; read by the row
 * alone, every jammer whose band did not say "jam" stood as a drone's link. The system says it: by
 * its name ("Next Generation Jammer"), by how its own summary introduces it ("детектор дронів
 * «Чуйка 3 plus»"), or by a sensor it carries. Pure, read when shown, never stored.
 */
export type EmitterRole = "jammer" | "radar" | "detector";

// \b knows no Cyrillic letters, so a word starts and ends where no letter stands beside it.
const word = (alternatives: string) => `(?<!\\p{L})(?:${alternatives})(?!\\p{L})`;

const NOUN: Record<EmitterRole, string> = {
  jammer: word(
    "jammers?|jamming (?:system|station|pod|complex)|EW (?:system|station|complex)|electronic warfare (?:system|station|complex)|REB|РЕБ|РЭБ|глушил\\p{L}*|глушител\\p{L}*|(?:радіоелектронної боротьби|радиоэлектронной борьбы)",
  ),
  detector: word(
    "(?:drone |RF |radio )?detectors?|direction finders?|Remote ID receivers?|(?:spectrum|frequency) analy[sz]ers?|детектор\\p{L}*(?: дрон\\p{L}*)?|аналізатор\\p{L}*(?: радіочастот)?|анализатор\\p{L}*(?: радиочастот)?",
  ),
  radar: word("radars?|РЛС|радар\\p{L}*|радіолокатор\\p{L}*|радиолокатор\\p{L}*"),
};
/** In this order: a "drone detector radar" is rare, a "jammer detector" detects. */
const ROLES: readonly EmitterRole[] = ["detector", "jammer", "radar"];

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const OPEN = `[«“”"'(]*`;
const CLOSE = `[»“”"')]*`;
/** Up to n words that stay inside the sentence and the clause. */
const words = (n: number) => `(?:[^\\s,.;:!?]+\\s+){0,${n}}`;

/** What reports call an entry: also the name in its quotes ("РБ-531Б «Инфауна»"), and without its model number. */
function calledNames(d: Pick<Drone, "name" | "cyrillic" | "aliases">): string[] {
  const names = [d.name, d.cyrillic ?? "", ...(d.aliases ?? [])];
  const quoted = names.flatMap((n) => [...n.matchAll(/«([^»]{4,})»/g)].map((m) => m[1]!));
  const unnumbered = names.map((n) => /^(\p{L}{5,}) \d+$/u.exec(n)?.[1] ?? "");
  return [...new Set([...names, ...quoted, ...unnumbered])].filter((n) => n.trim().length > 2);
}

/** The names as one pattern, not matched inside a longer word. */
const namePattern = (names: readonly string[]) =>
  `(?<![\\p{L}\\d])(?:${names.map(escaped).join("|")})(?![\\p{L}\\d])`;

/** The kind of thing a text introduces one of the names as, the way most of its wordings do. */
function introducedAs(text: string, names: readonly string[]): EmitterRole | undefined {
  if (!names.length || !text) return undefined;
  const name = namePattern(names);
  const count = (role: EmitterRole) =>
    [
      `${NOUN[role]}\\s+${OPEN}${words(1)}${OPEN}${name}`,
      `${name}${CLOSE}\\s+(?:${words(1)})${NOUN[role]}`,
      `${name}${CLOSE}(?:,|\\s+(?:is|are|це|это|—|–|-))\\s+${words(4)}${NOUN[role]}`,
    ].filter((p) => new RegExp(p, "iu").test(text)).length;
  const found = ROLES.map((role) => ({ role, n: count(role) })).filter((x) => x.n > 0);
  const most = Math.max(0, ...found.map((x) => x.n));
  const best = found.filter((x) => x.n === most);
  // Introduced equally as two things, it is not told which its bands belong to.
  return best.length === 1 ? best[0]!.role : undefined;
}

const LISTENS =
  /direction finding|RF sensing|passive radar|spectrum analy[sz]er|детектор|сканер радіо|сканер радио/iu;

type Described = Pick<
  Drone,
  "name" | "cyrillic" | "aliases" | "summary" | "summaryEnglish" | "sensors" | "scope" | "scopeAuto"
>;

// Pairing compares every system with many; an edit replaces the entry, so the answer is its own.
const known = new WeakMap<Described, EmitterRole | "none">();

/** What the system itself is, or undefined when nothing on the entry says. */
export function emitterRole(d: Described): EmitterRole | undefined {
  let role = known.get(d);
  if (!role) known.set(d, (role = readRole(d) ?? "none"));
  return role === "none" ? undefined : role;
}

function readRole(d: Described): EmitterRole | undefined {
  const names = calledNames(d);
  const inName = ROLES.find((role) => names.some((n) => new RegExp(NOUN[role], "iu").test(n)));
  if (inName) return inName;
  const introduced =
    introducedAs(d.summaryEnglish ?? "", names) ?? introducedAs(d.summary ?? "", names);
  if (introduced) return introduced;
  // A drone may carry a detector and still have links of its own.
  if (d.scope === "unmanned") return undefined;
  // The sentences its scope was read from introduce it too: "the TRML-4D radar".
  const quoted = introducedAs((d.scopeAuto?.quotes ?? []).map((q) => q.passage).join("\n"), names);
  if (quoted) return quoted;
  return (d.sensors ?? []).some((s) => LISTENS.test(s.name)) ? "detector" : undefined;
}

/** Roles only a system's own radio link has. */
const OWN_LINK = new Set<RFLink["role"]>(["uplink", "downlink", "telemetry"]);
/** Networks a system talks over, whatever it is. */
const NETWORK = /\b(?:LTE|[345]G|Starlink|satcom|Iridium|LoRa|mesh|Wi-?Fi)\b/i;

const COUNTER = word("C-UAS|counter-(?:UAS|UAV|drone)|anti-drone");

/** Whether an entry works against drones: its scope, or, where that is unset, its summary says so. */
function isCounterSystem(d: Drone): boolean {
  if (d.scope) return d.scope === "counter_uas";
  const said = new RegExp(`${namePattern(calledNames(d))}${CLOSE}\\s+${words(3)}${COUNTER}`, "iu");
  return [d.summaryEnglish ?? "", d.summary ?? ""].some((t) => said.test(t));
}

/**
 * Whether a stored band is a link of the system itself: its role or the network it names says so.
 * A bare band on a drone is not taken for one. The entry "Wingman" (a drone) holds the 200 MHz to
 * 6 GHz of a drone detector with the same name.
 */
export const isOwnLink = (r: RFLink, d: Drone): boolean =>
  OWN_LINK.has(r.role) ||
  NETWORK.test(r.band) ||
  ((r.role === "video" || r.role === "gnss") && !isCounterSystem(d));

/**
 * The range of a stored band: the stored one, else the one its label plainly writes. The labels of
 * Ukrainian and Russian reports ("900–2200 МГц") were stored without one.
 */
export function bandRange(r: RFLink): [number, number] | undefined {
  if (r.freqMHz) return r.freqMHz;
  const label = r.band
    .replace(/_/g, " ")
    .replace(/МГц/giu, "MHz")
    .replace(/ГГц/giu, "GHz")
    .replace(/кГц/giu, "kHz");
  const ranges = parseFrequencies(label);
  return ranges.length === 1 ? ranges[0] : undefined;
}
