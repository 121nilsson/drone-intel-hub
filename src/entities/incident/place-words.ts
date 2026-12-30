import type { IncidentPlace } from "@/entities/incident/types";

/** Names that already say what kind of area they are. */
const SELF_EXPLAINING =
  /\b(?:region|oblast|krai|republic|okrug|province|governorate|district|raion|county|state|city|emirate|crimea|sevastopol|strip|west bank)\b/i;

/** "Kharkiv region", "Krasnodar Krai", "Crimea". */
export const regionWords = (name: string): string =>
  SELF_EXPLAINING.test(name) ? name : `${name} region`;

/** A place with its precision in words: "Bakhmut", "near Robotyne", "Kharkiv region". */
export function placeWords(p: Pick<IncidentPlace, "name" | "precision" | "country">): string {
  if (p.precision === "near") return /\bsector\b/i.test(p.name) ? p.name : `near ${p.name}`;
  if (p.precision === "district")
    return SELF_EXPLAINING.test(p.name) ? p.name : `${p.name} district`;
  // Open water has no country and is called by its own name.
  if (p.precision === "region") return p.country ? regionWords(p.name) : p.name;
  return p.name;
}
