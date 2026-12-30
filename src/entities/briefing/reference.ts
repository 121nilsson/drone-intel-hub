import type { Drone, EvolutionEvent, SpecClaim } from "@/entities/drone/types";

/** What came from the reference import (Wikipedia, Wikidata) and is not the week's reporting. */

const REFERENCE_SOURCE = /wikipedia\.org|wikidata\.org/i;

/** History written by the reference import ("Imported from Wikipedia (...)"). */
function isImportEvent(e: EvolutionEvent): boolean {
  return (
    /^Imported from (?:Wikipedia|Wikidata)/.test(e.description) || REFERENCE_SOURCE.test(e.source)
  );
}

/** An entry the reference import created, rather than one promoted from reporting. */
export function isImported(d: Drone): boolean {
  return !!d.evolution[0] && isImportEvent(d.evolution[0]);
}

export function isReferenceClaim(c: SpecClaim): boolean {
  return c.extractionEngine === "reference" || REFERENCE_SOURCE.test(c.source);
}
