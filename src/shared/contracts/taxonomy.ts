import type { StoredTaxonomyTerm, TaxonomyCandidate } from "@/entities/normalization/taxonomy";

export interface TaxonomySourceRef {
  source: string;
  sourceId?: string;
  droneId?: string;
}

export interface TaxonomyRepository {
  terms(taxonomy?: string): StoredTaxonomyTerm[];
  upsertTerm(term: StoredTaxonomyTerm): void;
  /** Change one term; `change` is replayed on the stored copy when another writer got there first. */
  change(id: string, change: (fresh: StoredTaxonomyTerm) => StoredTaxonomyTerm): void;
}

export interface TaxonomyCandidateRepository {
  list(): TaxonomyCandidate[];
  record(rawTerm: string, taxonomy: string, source: TaxonomySourceRef): TaxonomyCandidate;
  resolve(id: string, to: "mapped" | "promoted" | "rejected", target?: string): void;
  /** Change one candidate; `change` is replayed on the stored copy when another writer got there first. */
  change(id: string, change: (fresh: TaxonomyCandidate) => TaxonomyCandidate): void;
}
