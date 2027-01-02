import {
  lexiconOf,
  SEEDED_TERMS,
  storedTerm,
  type StoredTaxonomyTerm,
} from "@/entities/normalization/taxonomy";
import type { TaxonomyRepository } from "@/shared/contracts/taxonomy";
import type { VersionedDoc } from "@/shared/contracts/store";
import { CachedRepository } from "./cached-repository";

export class LocalTaxonomyRepository
  extends CachedRepository<"taxonomies">
  implements TaxonomyRepository
{
  constructor() {
    super(
      "taxonomies",
      SEEDED_TERMS.map((t) => storedTerm(t)),
    );
  }

  /**
   * The stored terms merged with the built-in ones (lexiconOf), on attach and on every reload. A
   * term only the code has gets no revision: it is not in the store yet, so its first write must be
   * an insert.
   */
  protected override adopt(loaded: VersionedDoc<StoredTaxonomyTerm>[]) {
    super.adopt(loaded);
    this.items = lexiconOf(this.items);
  }

  /** The one term a conflict read again gets its built-in names back too. */
  protected override rebase(id: string, fresh: VersionedDoc<StoredTaxonomyTerm> | undefined) {
    super.rebase(id, fresh);
    this.items = lexiconOf(this.items);
    this.emit();
  }

  terms(taxonomy?: string) {
    return taxonomy ? this.items.filter((t) => t.taxonomy === taxonomy) : this.items;
  }

  change(id: string, change: (fresh: StoredTaxonomyTerm) => StoredTaxonomyTerm) {
    const current = this.items.find((t) => t.id === id);
    if (!current) return;
    const next = change(current);
    if (next === current) return;
    this.items = this.items.map((t) => (t.id === id ? next : t));
    this.save(next, change);
  }

  upsertTerm(term: StoredTaxonomyTerm) {
    const i = this.items.findIndex((t) => t.id === term.id);
    this.items =
      i >= 0 ? this.items.map((t) => (t.id === term.id ? term : t)) : [...this.items, term];
    this.save(term);
  }
}
