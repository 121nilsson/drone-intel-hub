import type { IncidentKind, SystemRole } from "./types";

/**
 * Whether a report's sentence says that a system was what was hit or shot down, from the sentence
 * and the system's names alone. The extraction files an event under every system it names, so "a
 * strike on a Buk-M3" and "a strike with a Lancet" look the same without this. Only the two clear
 * wordings are told; anything else says nothing, and is shown without a role.
 */

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const QUOTES = /[«»"“”„‘’']/g;
const START = "(?<![\\p{L}\\d])";
const END = "(?![\\p{L}\\d])";

/** A name as reports write it: any hyphen, a plural or a case ending. */
function nameIn(names: readonly string[]): string | undefined {
  const forms = names
    .map((n) => n.replace(QUOTES, "").trim())
    .filter((n) => n.length >= 3)
    .sort((a, b) => b.length - a.length)
    .map((n) => escaped(n).replace(/\\?-|\s+/g, "[-‑–\\s]?"));
  return forms.length ? `${START}(?:${forms.join("|")})(?:\\p{L}{1,3})?${END}` : undefined;
}

const HIT =
  "(?:hit|hits|struck|strikes?|strike on|destroy(?:ed|s|ing)?|destruction|damaged?|attacked|targeted|taken out|took out|knocked out|loss|eliminated|(?:враз|ураз|уражен|знищ|знищен|пораз|поражен|уничтож)\\p{L}*|удар\\p{L}* по)";
const DOWN =
  "(?:shot down|shoots? down|shooting down|downed|downing|downs|intercepted|interception|brought down|bringing down|(?:збив|збил|збит|сбил|сбив|сбит|перехоп|перехват|уничтож|знищ)\\p{L}*)";
/** Between the verb and the name, these make the name what did it, or only part of a longer name. */
const NOT_OBJECT =
  "(?:with|using|used|by|via|from|launched|fired|firing|for|which|that|in|engines?|plants?|maker|missiles?|за допомогою|из|з|із|(?:применив|використа|использ|застосув|ракет|дрон|безпілотник|беспилотник)\\p{L}*)";
/** After the name, what makes it a thing of the system and not the system: "Shahed plant". */
const THING_OF =
  "(?!\\s+(?:plants?|factor(?:y|ies)|depots?|missiles? hit|drones? (?:hit|struck)|hit|struck))";

const some = (n: number) => `(?:[^\\s.;,]+\\s+){0,${n}}?`;

export function systemRole(
  kind: IncidentKind,
  quote: string,
  names: readonly string[],
): SystemRole | undefined {
  if (kind !== "strike" && kind !== "shootdown") return undefined;
  const name = nameIn(names);
  if (!name) return undefined;
  const q = quote.replace(QUOTES, "").replace(/\s+/g, " ");
  if (!new RegExp(name, "iu").test(q)) return undefined;
  const verb = kind === "strike" ? HIT : DOWN;
  const role: SystemRole = kind === "strike" ? "hit" : "shot_down";
  const passive = new RegExp(
    `${name}\\s+${some(7)}(?:was|were|been)\\s+(?:\\p{L}+\\s+){0,3}(?:hit|struck|destroyed|damaged|taken out|shot down|downed|intercepted)${END}`,
    "iu",
  );
  if (passive.test(q)) return role;
  const object = new RegExp(`${START}${verb}\\s+(${some(9)})${name}${THING_OF}`, "iu").exec(q);
  return object && !new RegExp(`${START}${NOT_OBJECT}${END}`, "iu").test(object[1]!)
    ? role
    : undefined;
}
