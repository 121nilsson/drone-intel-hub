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

/** "a Buk-M3 surface-to-air missile system" is what was hit, not what hit it. */
const A_SYSTEM =
  /\b(?:(?:surface-to-air|anti-aircraft|air[- ]defen[cs]e|ballistic|operational-tactical) )?missile (?:systems?|launchers?|carriers?|complex(?:es)?)\b|(?:зенітн|зенитн)\p{L}*[- ]ракетн\p{L}* (?:комплекс|систем)\p{L}*|ракетн\p{L}* комплекс\p{L}*/giu;

export function weaponsIn(text: string): IncidentWeapon[] {
  const said = text.replace(A_SYSTEM, " ");
  const found = WORDS.filter(([, words]) => words.test(said)).map(([w]) => w);
  return found.length ? found : ["not_stated"];
}
