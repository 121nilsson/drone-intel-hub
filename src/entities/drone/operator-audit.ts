import { countryCode, isKnownCountry } from "@/entities/normalization/country";
import {
  MENTIONABLE_COUNTRIES,
  mentionedCountry,
} from "@/entities/normalization/mentioned-country";
import { keysOf, operatorsAreModels } from "./extraction-gates";
import { SEED_DRONES } from "./seed";
import type { Drone, Extraction } from "./types";

/**
 * Who uses a system, as the reports state it. Until 2026-12-29 the local reader gave every post the
 * operator its words mentioned first: "Russia" anywhere made the post's system one Russia operates,
 * and the merge of the readings kept it beside, or against, what the model had read. HACM, an
 * American missile, became Russian by a post that ends "Россия... read on", and F-35A by one on a
 * strike in Cuba. An earlier form of the rule also found "рос" inside "простір" and "вопрос".
 *
 * Pure: `operatorsFor` is what a report gives an entry, and `guessedOperators` which stored ones
 * rest on that rule alone. The catalogue repair takes those out (shared/infra/ingest/repair-catalog.ts).
 */

type SystemRef = { id?: string; name: string; aliases?: readonly string[] };

/**
 * The operators the model's own part on a system lists; undefined when the reading holds no answer
 * of the model's on it. The local reader writes a part for every catalogue match too, and those have
 * no `operators` field.
 */
function statedInPart(e: Extraction, system: SystemRef): string[] | undefined {
  const names = new Set([...keysOf(system), ...(e.name ? keysOf({ name: e.name }) : [])]);
  const ids = new Set([system.id, e.matchId].filter(Boolean));
  const own = (e.systemExtractions ?? []).filter(
    (s) =>
      s.operators && ((s.matchId && ids.has(s.matchId)) || keysOf(s).some((k) => names.has(k))),
  );
  return own.length ? [...new Set(own.flatMap((s) => s.operators ?? []))] : undefined;
}

/**
 * The operators a reading gives the system it is filed under: those the model's own part on it
 * lists. A reading without parts is one system's part taken out of its post already. One with
 * parts, none of them the model's on this system, has its answer only at the top. A model gave that
 * list (`operatorsAreModels`) or the local reader's guess may be in it, and then the countries the
 * guess could name are left out.
 */
export function operatorsFor(e: Extraction, system: SystemRef): string[] {
  if (!e.systemExtractions?.length) return e.operators;
  const stated = statedInPart(e, system);
  if (stated) return stated;
  return operatorsAreModels(e)
    ? e.operators
    : e.operators.filter((o) => !MENTIONABLE_COUNTRIES.has(o));
}

/** One report filed under an entry: how it was read, and its text. */
export interface OperatorReport {
  extraction: Extraction;
  raw: string;
}

const SEED_OPERATORS = new Map(SEED_DRONES.map((d) => [d.id, d.operators]));

/** Who the other side of the war is: a report on one side's system nearly always names the other. */
const OPPONENT: Readonly<Record<string, string>> = { RU: "UA", UA: "RU" };

/**
 * The entry's operators that no reading on record can be seen to state and that trace back to the
 * guess:
 * - a report lists it at the top, where the guess went, and the model's own part on the system does
 *   not; or
 * - the system's origin is known, a report filed here mentions the country, and no reading that can
 *   be told from the guess gives it: the one that did has been read again since, or holds no part of
 *   the model's.
 *
 * Never the country the system comes from, whose forces are its likeliest user, one an analyst put
 * back (`operatorsKept`) or one the starting data states. An entry with a reference article may
 * have it from there, and the import fills an empty list again: there only the first case counts,
 * and only for one side of the war on a system the other side makes and uses. One nothing explains
 * is left as it is. `reports` are those of the entry and of every entry merged with it, since
 * readers see them as one.
 */
export function guessedOperators(drone: Drone, reports: readonly OperatorReport[]): string[] {
  const origin = countryCode(drone.origin);
  const inDoubt = drone.operators.filter(
    (o) =>
      o !== origin &&
      MENTIONABLE_COUNTRIES.has(o) &&
      !drone.operatorsKept?.some((k) => k.code === o) &&
      !SEED_OPERATORS.get(drone.id)?.includes(o),
  );
  if (!inDoubt.length || !reports.length) return [];
  const stated = new Set(
    reports.flatMap((r) => operatorsFor(r.extraction, drone).map((o) => countryCode(o))),
  );
  return inDoubt.filter((o) => {
    if (stated.has(o)) return false;
    const contradicted = reports.some(
      (r) => r.extraction.operators.includes(o) && statedInPart(r.extraction, drone),
    );
    if (drone.reference)
      return contradicted && origin === OPPONENT[o] && drone.operators.includes(origin);
    return (
      contradicted || (isKnownCountry(origin) && reports.some((r) => mentionedCountry(r.raw) === o))
    );
  });
}
