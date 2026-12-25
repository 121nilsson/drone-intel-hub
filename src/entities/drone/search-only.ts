import { SEARCHED_SOURCE_PREFIX } from "@/entities/dispatch/gap-collected";
import { catalogueView } from "./identity-group";
import { claimGrade, claimKey } from "./claim-review";
import type { Drone, SpecClaim } from "./types";
import { figureVoices, independentVoices, type IndependenceContext } from "./verification-sources";

/**
 * What confirms a figure from a page the system's own search found, on a site it does not follow
 * otherwise. A search result can be written to be found, so it is no witness on its own: the figure
 * is unconfirmed (`isSearchOnly` in claim-review.ts), whatever the verifier or a reader says, until
 * - the site becomes an outlet we know from ordinary collection, or
 * - an independent outlet we know that way states the same figure, in a claim that is itself
 *   confirmed. Two outlets known only from our searches do not confirm each other, and neither does an
 *   unconfirmed figure we already hold.
 *
 * With only such a witness, a figure matched to the system by nothing but the post's subject
 * (`identity.post`) stays unconfirmed: the page must name the system where it gives the figure.
 */

const bySubjectOnly = (c: SpecClaim) =>
  c.verification?.checks.some((k) => k.kind === "identity" && k.rule === "identity.post") ?? false;

const searched = (c: SpecClaim) => !!c.sourceId?.startsWith(SEARCHED_SOURCE_PREFIX);
/** The address in a searched page's id (`gap-…|web:https://…`). */
const pageOf = (c: SpecClaim) => c.sourceId!.slice(c.sourceId!.indexOf("|web:") + 5);

export type SearchWitness = NonNullable<SpecClaim["searchWitness"]>["by"];

/**
 * Who vouches for each claim from a searched page, by entry and claim key; a claim nobody vouches
 * for maps to undefined. Read over the catalogue as readers see it, so a merged entry's own report
 * counts as the keeper's.
 */
export function searchWitnesses(
  drones: readonly Drone[],
  ctx: IndependenceContext & { gapOnly: ReadonlySet<string> },
  /** Whether the page a claim was read from is on the site of an outlet we follow, by its address. */
  followed: (pageUrl: string) => boolean,
): Map<string, SearchWitness | undefined> {
  const out = new Map<string, SearchWitness | undefined>();
  for (const d of catalogueView(drones))
    for (const spec of d.specs)
      for (const claim of spec.claims) {
        if (!searched(claim)) continue;
        const key = claimKey(claim);
        // By address, never by name: anyone can register a domain that spells a followed outlet's.
        if (followed(pageOf(claim))) {
          out.set(key, "outlet_followed");
          continue;
        }
        const { voices, claims } = figureVoices(spec, claim);
        const known = voices.filter(
          (_, i) =>
            claims[i] === claim ||
            (claimGrade(claims[i]!) === "confirmed" &&
              (!searched(claims[i]!) || followed(pageOf(claims[i]!)))),
        );
        out.set(
          key,
          known.length > 1 && independentVoices(known, ctx) > 0 && !bySubjectOnly(claim)
            ? "known_outlet"
            : undefined,
        );
      }
  return out;
}

/** The entry with the marks as `witnesses` says; the same object when nothing changes. */
export function stampSearchWitnesses(
  drone: Drone,
  witnesses: ReadonlyMap<string, SearchWitness | undefined>,
  at: string,
): Drone {
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let mine = false;
    const claims = spec.claims.map((claim) => {
      const key = claimKey(claim);
      if (!witnesses.has(key) || witnesses.get(key) === claim.searchWitness?.by) return claim;
      changed = mine = true;
      const by = witnesses.get(key);
      const { searchWitness: _was, ...rest } = claim;
      return by ? { ...rest, searchWitness: { by, at } } : rest;
    });
    return mine ? { ...spec, claims } : spec;
  });
  return changed ? { ...drone, specs } : drone;
}

/** Whether the catalogue holds a claim from a searched page at all: without one nothing is read. */
export const hasSearchedClaims = (drones: readonly Drone[]): boolean =>
  drones.some((d) => d.specs.some((s) => s.claims.some(searched)));
