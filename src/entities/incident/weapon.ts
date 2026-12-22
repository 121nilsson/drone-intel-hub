import type { IncidentWeapon } from "./types";

/** What a report's own words say was used. Words only: a system's class is not a statement. */
const WORDS: readonly [IncidentWeapon, RegExp][] = [
  [
    "drone",
    /\b(?:drones?|uavs?|usvs?|uncrewed|unmanned|loitering|fpv|shaheds?|gerans?|gerberas?|lancets?|molniyas?)\b|дрон|бпла|безпілот|беспилот|шахед|герань|герані|герани|гербер|ланцет|барражиру|баражу|молни[яюи]|безекіпаж|безэкипаж/iu,
  ],
  [
    "missile",
    /\b(?:missiles?|rockets?|himars|gmlrs|atacms|iskanders?|storm shadow|scalp|flamingos?|neptunes?|kinzhals?|zircons?|kalibrs?)\b|ракет|хаймарс|искандер|іскандер|кинжал|калибр|фламинго|нептун/iu,
  ],
  [
    "artillery",
    /\b(?:artillery|howitzers?|shelling|shelled|mortars?|mlrs)\b|артилл?ер|гаубиц|миномет|міномет|обстріл|обстрел|рсзо|рсзв/iu,
  ],
  [
    "other",
    /\b(?:guided (?:aerial )?bombs?|glide bombs?|aerial bombs?|torpedo\w*)\b|(?:^|\P{L})(?:каб|фаб|уаб)(?:\P{L}|$)|авиабомб|авіабомб/iu,
  ],
];

export function weaponsIn(text: string): IncidentWeapon[] {
  const found = WORDS.filter(([, words]) => words.test(text)).map(([w]) => w);
  return found.length ? found : ["not_stated"];
}
