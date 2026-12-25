import { foldName, kindOf, type KindEntry } from "./kind-lexicon";
import { readingsOf, reportsOf } from "./observation-sources";
import type { PayloadObservation } from "./types";

/**
 * What kind of payload a report names, from its words in English, Ukrainian and Russian, so
 * "warhead", "бойова частина" and "50 kg warhead" are one row in the dossier. Derived for display,
 * never stored: the observation keeps what the report said.
 */
export type PayloadKind =
  | "warhead"
  | "missile"
  | "bomb"
  | "ammunition"
  | "torpedo"
  | "mine"
  | "drones"
  | "decoy"
  | "electronic-warfare"
  | "relay"
  | "sensor"
  | "medical"
  | "cargo"
  | "leaflets"
  /** The report says "payload", "mission module", "configurable", and no more. */
  | "unstated"
  /** The name carries no kind a lexicon can read. */
  | "other";

export const PAYLOAD_KIND_LABEL: Record<PayloadKind, string> = {
  warhead: "Warhead / explosive charge",
  missile: "Missile / rocket",
  bomb: "Bomb / grenade / submunition",
  ammunition: "Gun / ammunition",
  torpedo: "Torpedo",
  mine: "Mine",
  drones: "Drones / launched effects",
  decoy: "Decoy / countermeasure",
  "electronic-warfare": "Electronic warfare",
  relay: "Communications relay",
  sensor: "Sensor / camera",
  medical: "Medical / evacuation",
  cargo: "Cargo / resupply",
  leaflets: "Leaflets",
  unstated: "Payload, kind not stated",
  other: "Other",
};

/** Most specific first. "Mine countermeasures" is a task, not a mine, so it is read as other. */
const PAYLOAD_LEXICON: readonly KindEntry<PayloadKind>[] = [
  { kind: "leaflets", words: ["leaflet", "propaganda", "листівк", "листовк"] },
  {
    kind: "other",
    words: ["mine countermeasure", "mine clearing", "minesweeping", "mine sweeping", "line charge"],
  },
  {
    kind: "warhead",
    words: [
      "warhead",
      "бойова част",
      "бойової част",
      "боевая част",
      "бойову част",
      "бойов част",
      "explosive",
      "charge",
      "incendiary",
      "=c4",
      "вибухов",
      "взрывчат",
      "nuclear",
    ],
  },
  { kind: "torpedo", words: ["torpedo", "торпед"] },
  { kind: "decoy", words: ["decoy", "countermeasure", "flare", "chaff", "приманк"] },
  { kind: "mine", words: ["=mine", "=mines", "minelaying", "landmine", "=мін", "=міни"] },
  {
    kind: "electronic-warfare",
    words: [
      "electronic warfare",
      "=ew",
      "=ecm",
      "jammer",
      "jamming",
      "радіоелектрон",
      "радиоэлектрон",
    ],
  },
  { kind: "relay", words: ["relay", "ретранслятор", "network extension", "communications"] },
  {
    kind: "medical",
    words: [
      "medical",
      "medevac",
      "blood",
      "cornea",
      "ecmo",
      "casualty",
      "evacuation",
      "caseevak",
      "медичн",
      "медицин",
    ],
  },
  {
    kind: "cargo",
    words: [
      "cargo",
      "supply",
      "supplies",
      "resupply",
      "logistic",
      "логіст",
      "логист",
      "=fuel",
      "=food",
      "=water",
      "parcel",
    ],
  },
  {
    kind: "missile",
    words: [
      "missile",
      "rocket",
      "ракет",
      "=aim",
      "=agm",
      "apkws",
      "hellfire",
      "stinger",
      "javelin",
      "iris t",
      "kinzhal",
      "piorun",
      "sidewinder",
      "amraam",
      "протиракет",
      "ракета",
    ],
  },
  {
    kind: "bomb",
    words: [
      "bomb",
      "авіабомб",
      "бомб",
      "glide",
      "submunition",
      "=gbu",
      "grenade",
      "гранат",
      "mortar",
      "мінометн",
    ],
  },
  {
    kind: "ammunition",
    words: [
      "ammunition",
      "munition",
      "боєприпас",
      "боеприпас",
      "round",
      "cartridge",
      "cannon",
      "autocannon",
      "gun",
      "shotgun",
      "гармат",
      "rifle",
      "weapon",
      "armament",
      "airburst",
      "ак 74",
      "=ar 15",
    ],
  },
  {
    kind: "sensor",
    words: [
      "camera",
      "sensor",
      "turret",
      "=isr",
      "reconnaissance",
      "magnetometer",
      "sonobuoy",
      "flir",
      "lidar",
      "radar",
      "seeker",
    ],
  },
  {
    kind: "drones",
    words: [
      "drone",
      "=uav",
      "=uas",
      "=uuv",
      "=auv",
      "=fpv",
      "unmanned",
      "quadcopter",
      "launched effect",
      "air launched effect",
      "loitering",
      "дрон",
      "безпілот",
      "беспилот",
    ],
  },
  {
    kind: "unstated",
    words: [
      "payload",
      "mission",
      "modular",
      "configurable",
      "unspecified",
      "unconfirmed",
      "alternative",
      "effector",
      "capability",
      "module",
    ],
  },
];

/** A word that names a kind only when nothing stronger is found in the name or the category. */
const WEAK_LEXICON: readonly KindEntry<PayloadKind>[] = [
  { kind: "missile", words: ["interceptor", "перехоплювач", "перехватчик"] },
];

export function payloadKind(p: Pick<PayloadObservation, "name" | "category">): PayloadKind {
  return (
    kindOf(p.name, PAYLOAD_LEXICON) ??
    (p.category ? kindOf(p.category, PAYLOAD_LEXICON) : undefined) ??
    kindOf(`${p.name} ${p.category ?? ""}`, WEAK_LEXICON) ??
    "other"
  );
}

/** More than this many of one weapon is a stock or a count of weapons used, not what a system carries. */
export const MAX_CARRIED_QUANTITY = 10;

const BARE_WEAPON_NOUN = /^ (missiles?|bombs?|rockets?|munitions?|interceptors?) $/;
const COUNT_OF =
  /^\s*[\d.,\s]+\s*[\p{L}-]{0,20}\s*(missiles?|bombs?|rockets?|munitions?|interceptors?)\W*$/iu;
const USED = /\b(fired|launched|expended|shot down|delivered|supplied|ordered|purchased|sold)\b/i;
const CARRIED =
  /\b(carr(y|ies|ied)|holds?|loaded|load|capacity|equipped|fitted|mounted|up to|each)\b/i;

/**
 * An observation that counts weapons used or held in stock and not what a system carries: "600
 * missiles" on a headline, filed under a system by a post that only names it. Two readings, both
 * needing a quantity above what one system holds:
 *  - the name is a bare weapon noun and the quote is nothing but that count ("600 Missiles");
 *  - the quote says the weapons were fired, launched or delivered, and nothing says carried.
 * A named weapon ("Stinger missiles") with a count in its own sentence is a payload, however many.
 * An observation an analyst put back (`kept`) is never one: the analyst's reading stands.
 */
export function isWeaponCount(p: PayloadObservation): boolean {
  if (p.kept) return false;
  if ((p.quantity ?? 0) <= MAX_CARRIED_QUANTITY) return false;
  const evidence = p.evidence?.trim() ?? "";
  if (!evidence) return false;
  if (BARE_WEAPON_NOUN.test(foldName(p.name)) && COUNT_OF.test(evidence)) return true;
  return USED.test(evidence) && !CARRIED.test(evidence);
}

export interface PayloadGroup {
  kind: PayloadKind;
  label: string;
  reports: number;
  observations: PayloadObservation[];
}

const reportKey = (p: PayloadObservation, i: number) =>
  p.sourceId ? `s:${p.sourceId}` : p.evidence ? `e:${p.evidence}` : `i:${i}`;

/** The payloads of one entry, one group per kind, the most reported first; nothing is merged in storage. */
export function groupPayloads(payloads: readonly PayloadObservation[]): PayloadGroup[] {
  const by = new Map<PayloadKind, { obs: PayloadObservation[]; reports: Set<string> }>();
  payloads.forEach((p, i) => {
    const kind = payloadKind(p);
    const g = by.get(kind) ?? { obs: [], reports: new Set<string>() };
    g.obs.push(p);
    for (const r of reportsOf(readingsOf(p))) g.reports.add(reportKey(r, i));
    by.set(kind, g);
  });
  const rank = (k: PayloadKind) => (k === "other" ? 2 : k === "unstated" ? 1 : 0);
  return [...by.entries()]
    .map(([kind, g]) => ({
      kind,
      label: PAYLOAD_KIND_LABEL[kind],
      reports: g.reports.size,
      observations: g.obs,
    }))
    .sort((a, b) => rank(a.kind) - rank(b.kind) || b.reports - a.reports);
}
