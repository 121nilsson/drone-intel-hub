/**
 * What the system decided on its own in the briefing's window. Pure: the page hands it the ledger's
 * count per event kind. A kind the ledger writes that is not listed here is left out, not guessed at.
 */

/** Kinds that change the catalogue. */
export const APPLIED_KINDS: readonly string[] = [
  "candidate_auto_promoted",
  "alias_auto_applied",
  "alias_auto_demoted",
  "merge_auto_applied",
  "split_auto_applied",
  "family_class_auto_applied",
  "scope_auto_applied",
  "flight_profile_auto_applied",
  "relation_auto_applied",
  "relation_auto_demoted",
  "correction_applied",
  "origin_auto_applied",
  "spec_key_mapped",
  "taxonomy_alias_applied",
  "catalog_repaired",
  "entry_auto_retired",
];

/** Kinds that take such a change back. */
export const TAKEN_BACK_KINDS: readonly string[] = [
  "alias_auto_unapplied",
  "alias_demotion_withdrawn",
  "merge_auto_unapplied",
  "split_auto_unapplied",
  "family_class_auto_unapplied",
  "scope_auto_unapplied",
  "flight_profile_auto_unapplied",
  "relation_auto_unapplied",
  "relation_demotion_withdrawn",
  "correction_unapplied",
  "origin_auto_unapplied",
  "origin_fill_recounted",
  "spec_key_unmapped",
  "taxonomy_alias_withdrawn",
  "entry_auto_restored",
];

export function summarizeAutonomy(counts: Readonly<Record<string, number>>): {
  applied: number;
  takenBack: number;
} {
  const sum = (kinds: readonly string[]) => kinds.reduce((n, k) => n + (counts[k] ?? 0), 0);
  return { applied: sum(APPLIED_KINDS), takenBack: sum(TAKEN_BACK_KINDS) };
}
