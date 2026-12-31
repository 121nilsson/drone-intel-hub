import { candidateReach } from "@/entities/drone/taxonomy-candidates";
import type { Drone } from "@/entities/drone/types";
import { groupVoices } from "@/entities/drone/verification-sources";
import {
  lexiconOf,
  resolveTerm,
  type StoredTaxonomyTerm,
  type TaxonomyCandidate,
} from "@/entities/normalization/taxonomy";
import { outletKey } from "@/entities/source/outlet-record";
import { DAY_MS, utcDay } from "./weeks";

/**
 * Words for a technique that reports used for the first time in the last four weeks and that no term of
 * the taxonomy covers: what the page shows until it can say that something spreads. A count and no
 * trend. Two outlets, because one outlet's wording is most of them. Pure.
 */

/** Days back from the scan. Not the calendar month: that list would be empty on its first day. */
export const TERM_DAYS = 28;
export const MIN_OUTLETS_TERM = 2;
export const MAX_TERMS = 15;

export interface TermRow {
  id: string;
  term: string;
  /** "propulsion" or "installation". */
  taxonomy: string;
  /** Systems whose entry uses it. */
  systems: number;
  outlets: number;
  /** The day we first read it. */
  firstSeen: string;
}

export interface NewTerms {
  since: string;
  rows: TermRow[];
  over: number;
  /** Terms left out because one outlet alone has used them. */
  single: number;
}

export interface NewTermsInput {
  now: number;
  view: readonly Drone[];
  candidates: readonly TaxonomyCandidate[];
  taxonomies: readonly StoredTaxonomyTerm[];
  networks?: ReadonlyMap<string, string> | undefined;
}

export function newTerms(input: NewTermsInput): NewTerms {
  const { now, networks } = input;
  const from = now - TERM_DAYS * DAY_MS;
  const terms = lexiconOf([...input.taxonomies]);
  const open = input.candidates.filter((c) => {
    if (c.status !== "candidate" || c.setAside || !(Date.parse(c.firstSeen) >= from)) return false;
    const { canonicalId, ambiguous } = resolveTerm(c.rawTerm, c.taxonomy, terms);
    return !canonicalId && !ambiguous;
  });
  // A term is stored with its outlet and address and not with its post, so shared text is not compared.
  const outlets = new Map(
    open.map((c) => [
      c.id,
      groupVoices(
        c.sources.map((s) => ({ outlet: outletKey(s.source), contentHash: undefined })),
        { networks },
      ).length,
    ]),
  );
  const over = open.filter((c) => outlets.get(c.id)! >= MIN_OUTLETS_TERM);
  const reach = candidateReach(over, input.view);
  const rows = over
    .map((c): TermRow => ({
      id: c.id,
      term: c.rawTerm,
      taxonomy: c.taxonomy,
      systems: reach.get(c.id)?.systems.length ?? 0,
      outlets: outlets.get(c.id)!,
      firstSeen: utcDay(Date.parse(c.firstSeen)),
    }))
    .sort((a, b) => b.outlets - a.outlets || b.systems - a.systems || a.term.localeCompare(b.term));
  return {
    since: utcDay(from),
    rows: rows.slice(0, MAX_TERMS),
    over: rows.length,
    single: open.length - over.length,
  };
}
